<?php

namespace Kampilo\Notes;

use Carbon\CarbonImmutable;
use Illuminate\Database\Query\Builder;
use Illuminate\Database\QueryException;
use Illuminate\Pagination\Cursor;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Validator;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;
use Kampilo\Contracts\Authorization;
use Kampilo\Contracts\ExecutionContext;
use Kampilo\Contracts\MutationRecorder;
use stdClass;

final class NotesRecords
{
    public const APP = 'kampilo.notes';

    public function __construct(private readonly Authorization $authorization, private readonly MutationRecorder $recorder) {}

    /** @param array<string, mixed> $filters
     * @return array{data: list<array<string, mixed>>, links: array{next: ?string, previous: ?string}, meta: array{per_page: int, has_more: bool}}
     */
    public function listing(ExecutionContext $context, array $filters = []): array
    {
        $this->authorization->require($context, self::APP, 'notes.records.read');
        $this->only($filters, ['search', 'status', 'per_page', 'cursor', 'includeRichText']);
        $input = Validator::make($filters, [
            'search' => ['sometimes', 'nullable', 'string', 'max:120'],
            'status' => ['sometimes', 'string', 'in:active,archived'],
            'per_page' => ['sometimes', 'integer', 'min:1', 'max:100'],
            'cursor' => ['sometimes', 'nullable', 'string', 'max:512'],
            'includeRichText' => ['sometimes', 'boolean'],
        ])->validate();
        $cursor = null;
        if (isset($input['cursor'])) {
            try {
                $cursor = Cursor::fromEncoded($input['cursor']);
                if ($cursor === null || ! is_string($cursor->parameter('created_at')) || ! is_string($cursor->parameter('public_id'))) {
                    throw ValidationException::withMessages(['cursor' => 'De paginaverwijzing is ongeldig.']);
                }
            } catch (\Throwable) {
                throw ValidationException::withMessages(['cursor' => 'De paginaverwijzing is ongeldig.']);
            }
        }
        $query = $this->query($context)->where('status', $input['status'] ?? 'active');
        if (isset($input['search']) && $input['search'] !== '') {
            // Escape SQL wildcards; search never examines a protected note.
            $search = str_replace(['!', '%', '_'], ['!!', '!%', '!_'], $input['search']);
            $query->whereRaw("title LIKE ? ESCAPE '!'", ['%'.$search.'%']);
        }
        $page = $query->orderByDesc('created_at')->orderByDesc('public_id')
            ->cursorPaginate((int) ($input['per_page'] ?? 25), $this->columns($context, (bool) ($input['includeRichText'] ?? false)), 'cursor', $cursor);
        $data = [];
        foreach ($page->items() as $row) {
            $data[] = $this->project($row);
        }

        return [
            'data' => $data,
            'links' => ['next' => $page->nextCursor()?->encode(), 'previous' => $page->previousCursor()?->encode()],
            'meta' => ['per_page' => $page->perPage(), 'has_more' => $page->hasMorePages()],
        ];
    }

    /** @return array<string, mixed> */
    public function detail(ExecutionContext $context, string $publicId, bool $includeRichText = false): array
    {
        $this->authorization->require($context, self::APP, 'notes.records.read');

        return $this->project($this->find($context, $publicId, false, $includeRichText));
    }

    /** @param array<string, mixed> $input
     * @return array<string, mixed>
     */
    public function create(ExecutionContext $context, array $input, string $idempotencyKey): array
    {
        $this->authorization->require($context, self::APP, 'notes.records.create');
        $this->authorization->require($context, self::APP, 'notes.records.read');
        $values = $this->validateWrite($context, $input, true);
        if (! preg_match('/\A[A-Za-z0-9._:-]{16,128}\z/D', $idempotencyKey)) {
            throw new NotesProblem(428, 'idempotency_required', 'Een geldige Idempotency-Key van 16 tot 128 tekens is vereist.');
        }
        ksort($values);
        $payloadHash = hash('sha256', json_encode($values, JSON_THROW_ON_ERROR));
        $keyHash = hash('sha256', $idempotencyKey);

        try {
            return DB::transaction(function () use ($context, $values, $payloadHash, $keyHash): array {
                // A package-owned tenant lock fences concurrent create retries.
                DB::table('notes_write_locks')->insertOrIgnore(['organisation_id' => $context->organisationId, 'created_at' => now(), 'updated_at' => now()]);
                $tenant = DB::table('notes_write_locks')->where('organisation_id', $context->organisationId)->lockForUpdate()->first(['organisation_id']);
                if ($tenant === null) {
                    throw new NotesProblem(404, 'not_found', 'De gevraagde resource is niet beschikbaar.');
                }
                $this->authorization->require($context, self::APP, 'notes.records.create');
                $this->authorization->require($context, self::APP, 'notes.records.read');
                if (array_key_exists('internal_note', $values)) {
                    $this->authorization->require($context, self::APP, 'notes.records.note.write');
                }
                $known = DB::table('notes_idempotency_keys')
                    ->where('organisation_id', $context->organisationId)->where('actor_id', $context->actorId)
                    ->where('operation', 'notes.records.create')->where('key_hash', $keyHash)->first();
                if ($known !== null) {
                    if (! hash_equals((string) $known->payload_hash, $payloadHash)) {
                        throw new NotesProblem(409, 'idempotency_conflict', 'Deze idempotentiesleutel hoort bij een andere aanvraag.');
                    }

                    return $this->detail($context, (string) $known->result_public_id);
                }
                $id = (string) Str::uuid7();
                $now = now()->utc()->format('Y-m-d H:i:s');
                DB::table('notes_records')->insert([
                    'public_id' => $id, 'organisation_id' => $context->organisationId,
                    'status' => 'active', 'version' => 1, 'internal_note' => null,
                    ...$values, 'created_at' => $now, 'updated_at' => $now,
                ]);
                DB::table('notes_idempotency_keys')->insert([
                    'organisation_id' => $context->organisationId, 'actor_id' => $context->actorId,
                    'operation' => 'notes.records.create', 'key_hash' => $keyHash, 'payload_hash' => $payloadHash,
                    'result_public_id' => $id, 'created_at' => $now, 'updated_at' => $now,
                ]);
                $this->recorder->record($context, 'notes.records.create', $id, 1, array_keys($values), 'notes.record.created');

                return $this->detail($context, $id);
            }, 3);
        } catch (QueryException $error) {
            if (! array_key_exists('internal_note', $values)) {
                throw $error;
            }
            NotesRichText::storageFailure('notes.records.create');
        }
    }

    /** @param array<string, mixed> $input
     * @return array<string, mixed>
     */
    public function update(ExecutionContext $context, string $publicId, array $input, int $expectedVersion): array
    {
        $this->authorization->require($context, self::APP, 'notes.records.update');
        $this->authorization->require($context, self::APP, 'notes.records.read');
        $values = $this->validateWrite($context, $input, false);

        return $this->mutate($context, $publicId, $expectedVersion, 'notes.records.update', $values);
    }

    /** @return array<string, mixed> */
    public function archive(ExecutionContext $context, string $publicId, int $expectedVersion): array
    {
        $this->authorization->require($context, self::APP, 'notes.records.archive');
        $this->authorization->require($context, self::APP, 'notes.records.read');

        return $this->mutate($context, $publicId, $expectedVersion, 'notes.records.archive', ['status' => 'archived']);
    }

    /** @return array<string, bool> */
    public function permissions(ExecutionContext $context): array
    {
        $permissions = [];
        foreach (['create', 'update', 'archive', 'note.read', 'note.write'] as $suffix) {
            $permissions[str_replace('.', '_', $suffix)] = $this->authorization->allows($context, self::APP, 'notes.records.'.$suffix);
        }

        return $permissions;
    }

    /** @param array<string, mixed> $values
     * @return array<string, mixed>
     */
    private function mutate(ExecutionContext $context, string $id, int $expectedVersion, string $operation, array $values): array
    {
        if ($expectedVersion < 1) {
            throw new NotesProblem(428, 'version_required', 'Een positieve resourceversie is vereist.');
        }

        try {
            return DB::transaction(function () use ($context, $id, $expectedVersion, $operation, $values): array {
                $this->authorization->require($context, self::APP, $operation);
                $this->authorization->require($context, self::APP, 'notes.records.read');
                if (array_key_exists('internal_note', $values)) {
                    $this->authorization->require($context, self::APP, 'notes.records.note.write');
                }
                $row = $this->find($context, $id, true);
                if ((int) $row->version !== $expectedVersion) {
                    throw new NotesProblem(412, 'version_conflict', 'Dit record is intussen gewijzigd. Herlaad het record.');
                }
                if ($row->status !== 'active') {
                    throw new NotesProblem(409, 'record_archived', 'Een gearchiveerd record kan niet worden gewijzigd.');
                }
                $next = $expectedVersion + 1;
                $changes = [...$values, 'version' => $next, 'updated_at' => now()->utc()->format('Y-m-d H:i:s')];
                if (($values['status'] ?? null) === 'archived') {
                    $changes['archived_at'] = now()->utc()->format('Y-m-d H:i:s');
                }
                $affected = $this->query($context)->where('public_id', $id)->where('version', $expectedVersion)->update($changes);
                if ($affected !== 1) {
                    throw new NotesProblem(412, 'version_conflict', 'Dit record is intussen gewijzigd. Herlaad het record.');
                }
                $this->recorder->record($context, $operation, $id, $next, array_keys($values));

                return $this->detail($context, $id);
            }, 3);
        } catch (QueryException $error) {
            if (! array_key_exists('internal_note', $values)) {
                throw $error;
            }
            NotesRichText::storageFailure($operation);
        }
    }

    private function query(ExecutionContext $context): Builder
    {
        return DB::table('notes_records')->where('organisation_id', $context->organisationId);
    }

    private function find(ExecutionContext $context, string $id, bool $lock = false, bool $includeRichText = false): stdClass
    {
        if (! Str::isUuid($id)) {
            throw new NotesProblem(404, 'not_found', 'De gevraagde resource is niet beschikbaar.');
        }
        $query = $this->query($context)->where('public_id', $id);
        if ($lock) {
            $query->lockForUpdate();
        }
        $row = $query->first($this->columns($context, $includeRichText));
        if ($row === null) {
            throw new NotesProblem(404, 'not_found', 'De gevraagde resource is niet beschikbaar.');
        }

        return $row;
    }

    /** @return list<string> */
    private function columns(ExecutionContext $context, bool $includeRichText = false): array
    {
        $columns = ['public_id', 'organisation_id', 'title', 'status', 'version', 'created_at', 'updated_at'];
        if ($this->authorization->allows($context, self::APP, 'notes.records.note.read')) {
            $columns[] = 'internal_note';
            if ($includeRichText) {
                $columns[] = 'internal_note_rich_text';
                $columns[] = 'internal_note_rich_text_schema_version';
            }
        }

        return $columns;
    }

    /** @return array<string, mixed> */
    private function project(stdClass $row): array
    {
        $result = [
            'public_id' => (string) $row->public_id, 'organisation_id' => (string) $row->organisation_id,
            'title' => (string) $row->title, 'status' => (string) $row->status, 'version' => (int) $row->version,
            'created_at' => CarbonImmutable::parse((string) $row->created_at, 'UTC')->toIso8601String(),
            'updated_at' => CarbonImmutable::parse((string) $row->updated_at, 'UTC')->toIso8601String(),
        ];
        if (property_exists($row, 'internal_note')) {
            $result['internal_note'] = $row->internal_note;
        }
        if (property_exists($row, 'internal_note_rich_text')) {
            $result = [...$result, ...NotesRichText::project($row)];
        }

        return $result;
    }

    /** @param array<string, mixed> $input
     * @return array<string, mixed>
     */
    private function validateWrite(ExecutionContext $context, array $input, bool $create): array
    {
        $this->only($input, ['title', 'internal_note', 'internal_note_rich_text']);
        if (isset($input['title']) && is_string($input['title'])) {
            $input['title'] = trim($input['title']);
        }
        if (array_key_exists('internal_note', $input) || array_key_exists('internal_note_rich_text', $input)) {
            $this->authorization->require($context, self::APP, 'notes.records.note.write');
        }
        if (array_key_exists('internal_note', $input) && array_key_exists('internal_note_rich_text', $input)) {
            throw ValidationException::withMessages(['internal_note_rich_text' => 'Geef de interne notitie als platte tekst of als opgemaakte tekst op, niet beide.']);
        }
        if ($input === []) {
            throw ValidationException::withMessages(['title' => 'Geef minstens één wijziging op.']);
        }

        $values = Validator::make($input, [
            'title' => [$create ? 'required' : 'sometimes', 'string', 'min:1', 'max:160'],
            'internal_note' => ['sometimes', 'nullable', 'string', 'max:4000'],
            'internal_note_rich_text' => ['sometimes', 'nullable', 'array'],
        ])->validate();
        if (array_key_exists('internal_note_rich_text', $values)) {
            $richValues = NotesRichText::values($values['internal_note_rich_text']);
            unset($values['internal_note_rich_text']);
            $values = [...$values, ...$richValues];
        } elseif (array_key_exists('internal_note', $values)) {
            $values += ['internal_note_rich_text' => null, 'internal_note_rich_text_schema_version' => null];
        }

        return $values;
    }

    /** @param array<string, mixed> $input
     * @param  list<string>  $allowed
     */
    private function only(array $input, array $allowed): void
    {
        foreach (array_keys($input) as $key) {
            if (! in_array($key, $allowed, true)) {
                throw ValidationException::withMessages(['input' => 'De aanvraag bevat een onbekend of niet toegestaan veld.']);
            }
        }
    }
}

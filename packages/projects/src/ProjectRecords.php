<?php

namespace Kampilo\Projects;

use Closure;
use Illuminate\Database\Query\Builder;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Validator;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;
use Kampilo\Contracts\Authorization;
use Kampilo\Contracts\ExecutionContext;
use Kampilo\Contracts\MutationRecorder;
use Kampilo\Contracts\ProjectDatesChanged;
use Kampilo\Contracts\ProjectDirectory;
use Kampilo\Contracts\ProjectLinkOptions;
use Kampilo\Contracts\ProjectRef;
use stdClass;

final class ProjectRecords implements ProjectDirectory, ProjectLinkOptions
{
    public const APP = 'kampilo.projects';

    public const READ = 'projects.records.read';

    public const MANAGE = 'projects.records.manage';

    public const MANAGE_TYPES = 'projects.types.manage';

    public const STATUSES = ['concept', 'planned', 'active', 'finished', 'cancelled'];

    private const PAGE_SIZE = 25;

    public function __construct(private Authorization $authorization, private MutationRecorder $audit, private ProjectApps $appOptions, private CrewPeriods $periods) {}

    /** @return array{items:list<array<string,mixed>>,has_more:bool} */
    public function listing(ExecutionContext $context, int $page, bool $archived): array
    {
        $this->authorize($context);
        $query = $this->projects($context);
        $archived ? $query->whereNotNull('p.archived_at') : $query->whereNull('p.archived_at');
        $rows = $query->orderByDesc('p.starts_on')->orderBy('p.public_id')
            ->offset(($page - 1) * self::PAGE_SIZE)->limit(self::PAGE_SIZE + 1)->get();

        return [
            'items' => array_values($rows->take(self::PAGE_SIZE)->map(fn (stdClass $row): array => $this->projectData($row))->all()),
            'has_more' => $rows->count() > self::PAGE_SIZE,
        ];
    }

    /** @return array<string,mixed> */
    public function detail(ExecutionContext $context, string $id): array
    {
        $this->authorize($context);
        $row = $this->project($context, $id);

        return $this->projectData($row) + ['app_ids' => $this->apps($context, $id)];
    }

    public function find(ExecutionContext $context, string $id): ProjectRef
    {
        $this->authorize($context);
        $row = $this->project($context, $id);

        return new ProjectRef($row->public_id, $context->organisationId, $row->name, $row->archived_at !== null, $row->starts_on, $row->ends_on);
    }

    /** @return list<array{id:string,name:string,active:bool,archived:bool}> */
    public function forLinks(ExecutionContext $context): array
    {
        $this->authorize($context);

        return array_values($this->projects($context)
            ->select(['p.public_id', 'p.name', 'p.status', 'p.archived_at'])
            ->orderBy('p.name')->orderBy('p.public_id')->get()
            ->map(static fn (stdClass $row): array => [
                'id' => $row->public_id,
                'name' => $row->name,
                'active' => $row->status === 'active' && $row->archived_at === null,
                'archived' => $row->archived_at !== null,
            ])->all());
    }

    /** @return list<array<string,mixed>> */
    public function types(ExecutionContext $context): array
    {
        $this->authorize($context);

        return array_values($this->typeQuery($context)->orderBy('name')->orderBy('public_id')->get()
            ->map(fn (stdClass $row): array => $this->typeData($row))->all());
    }

    /** @return array<string,mixed> */
    public function type(ExecutionContext $context, string $id): array
    {
        $this->authorize($context);

        return $this->typeData($this->typeRow($context, $id));
    }

    public function authorize(ExecutionContext $context, string $permission = self::READ): void
    {
        $this->authorization->require($context, self::APP, self::READ);
        if ($permission !== self::READ) {
            $this->authorization->require($context, self::APP, $permission);
        }
    }

    /** @return array{manage:bool,manage_types:bool} */
    public function capabilities(ExecutionContext $context): array
    {
        $this->authorize($context);

        return [
            'manage' => $this->authorization->allows($context, self::APP, self::MANAGE),
            'manage_types' => $this->authorization->allows($context, self::APP, self::MANAGE_TYPES),
        ];
    }

    /** @param array<string,mixed> $input */
    public function saveType(ExecutionContext $context, array $input, ?string $id = null, ?int $version = null): string
    {
        return $this->write($context, self::MANAGE_TYPES, function () use ($context, $input, $id, $version): string {
            $current = $id === null ? null : $this->typeRow($context, $id);
            if ($current !== null) {
                $this->checkVersion($current, $version);
            }
            $data = $this->validate($input, ['name' => ['required', 'string', 'max:120']] + $this->appOptions->rules());
            $duplicate = $this->typeQuery($context)->where('name', $data['name']);
            if ($current !== null) {
                $duplicate->where('public_id', '!=', $current->public_id);
            }
            if ($duplicate->exists()) {
                throw ValidationException::withMessages(['name' => 'Er bestaat al een projectsoort met deze naam.']);
            }
            $values = ['name' => $data['name'], 'default_app_ids' => json_encode($data['app_ids'], JSON_THROW_ON_ERROR), 'updated_at' => now()];
            $next = (int) ($current->version ?? 0) + 1;
            $values['version'] = $next;
            if ($current === null) {
                $id = (string) Str::uuid7();
                $this->typeQuery($context)->insert($values + ['public_id' => $id, 'organisation_id' => $context->organisationId, 'created_at' => now()]);
            } else {
                $id = (string) $current->public_id;
                $this->typeQuery($context)->where('public_id', $id)->update($values);
            }
            $this->audit->record($context, $current === null ? 'projects.types.create' : 'projects.types.update', $id, $next, ['name', 'default_app_ids']);

            return $id;
        });
    }

    /** @param array<string,mixed> $input */
    public function create(ExecutionContext $context, array $input): string
    {
        return $this->write($context, self::MANAGE, function () use ($context, $input): string {
            $rules = $this->projectRules() + ['submission_id' => ['required', 'uuid']];
            $data = $this->validate($input, $rules);
            $submission = (string) $data['submission_id'];
            unset($data['submission_id']);
            $values = $this->projectValues($data);
            $fingerprint = hash('sha256', json_encode($values, JSON_THROW_ON_ERROR));
            $existing = $this->projectQuery($context)->where('created_by', $context->actorId)->where('submission_id', $submission)->first();
            if ($existing !== null) {
                if ($existing->submission_fingerprint !== $fingerprint) {
                    throw ValidationException::withMessages(['submission_id' => 'Deze aanmaakpoging is al gebruikt met andere gegevens. Vernieuw het formulier.']);
                }

                return (string) $existing->public_id;
            }
            $type = $this->typeRow($context, (string) $values['type_id']);
            $id = (string) Str::uuid7();
            $this->projectQuery($context)->insert($values + [
                'public_id' => $id, 'organisation_id' => $context->organisationId, 'version' => 1,
                'created_by' => $context->actorId, 'submission_id' => $submission, 'submission_fingerprint' => $fingerprint,
                'created_at' => now(), 'updated_at' => now(),
            ]);
            $this->storeApps($context, $id, $this->typeApps($type));
            $this->audit->record($context, 'projects.records.create', $id, 1, [...array_keys($values), 'app_ids']);

            return $id;
        });
    }

    /** @param array<string,mixed> $input */
    public function checkPeriod(ExecutionContext $context, string $id, array $input): array
    {
        $this->authorize($context, self::MANAGE);
        $project = $this->project($context, $id);
        abort_if($project->archived_at !== null, 409, 'project_archive_state_conflict');
        $dates = $this->validate($input, array_intersect_key($this->projectRules(), ['starts_on' => true, 'ends_on' => true]));

        return [
            'errors' => $this->periods->conflicts($context, $id, $dates['starts_on'], $dates['ends_on']),
            'canRead' => $this->authorization->allows($context, self::APP, CrewAccess::READ),
        ];
    }

    /** @param array<string,mixed> $input */
    public function update(ExecutionContext $context, string $id, array $input, int $version): void
    {
        $this->change($context, $id, $version, 'update', function () use ($context, $input): array {
            $data = $this->projectValues($this->validate($input, $this->projectRules()));
            $this->typeRow($context, (string) $data['type_id']);

            return $data;
        });
    }

    /** @param array<string,mixed> $input */
    public function updateApps(ExecutionContext $context, string $id, array $input, int $version): void
    {
        $this->change($context, $id, $version, 'apps', function () use ($context, $id, $input): array {
            /** @var list<string> $selected */
            $selected = $this->validate($input, $this->appOptions->rules())['app_ids'];
            $this->storeApps($context, $id, $selected);

            return [];
        });
    }

    public function setArchived(ExecutionContext $context, string $id, int $version, bool $archive): void
    {
        $operation = $archive ? 'archive' : 'reactivate';
        $archivedAt = $archive ? now() : null;
        $this->change($context, $id, $version, $operation, fn (): array => ['archived_at' => $archivedAt], requireArchived: $archive === false);
    }

    /** @param Closure(stdClass):array<string,mixed> $changes */
    private function change(ExecutionContext $context, string $id, int $version, string $operation, Closure $changes, bool $requireArchived = false): void
    {
        $this->write($context, self::MANAGE, function () use ($context, $id, $version, $operation, $changes, $requireArchived): void {
            $project = $this->project($context, $id);
            $this->checkVersion($project, $version);
            abort_unless(($project->archived_at !== null) === $requireArchived, 409, 'project_archive_state_conflict');
            $values = $changes($project);
            // Repeat the read-only preview under the same organisation lock as Crew writes.
            if ($operation === 'reactivate' || ($operation === 'update'
                && ($values['starts_on'] !== $project->starts_on || $values['ends_on'] !== $project->ends_on))) {
                $errors = $this->periods->conflicts($context, $id, $values['starts_on'] ?? $project->starts_on, $values['ends_on'] ?? $project->ends_on);
                if ($errors !== []) {
                    throw ValidationException::withMessages($errors);
                }
            }
            $next = (int) $project->version + 1;
            $this->projectQuery($context)->where('public_id', $id)->update($values + ['version' => $next, 'updated_at' => now()]);
            if (isset($values['ends_on']) && $values['ends_on'] !== $project->ends_on) {
                event(new ProjectDatesChanged($context->organisationId, $id, (string) $values['ends_on']));
            }
            $this->audit->record($context, 'projects.records.'.$operation, $id, $next, $operation === 'apps' ? ['app_ids'] : array_keys($values));
        });
    }

    /**
     * @template T
     *
     * @param  Closure():T  $operation
     * @return T
     */
    private function write(ExecutionContext $context, string $permission, Closure $operation): mixed
    {
        $this->authorize($context, $permission);

        return DB::transaction(function () use ($context, $permission, $operation): mixed {
            DB::table('organisations')->where('id', $context->organisationId)->lockForUpdate()->first();
            $this->authorize($context, $permission);

            return $operation();
        });
    }

    private function checkVersion(stdClass $row, ?int $version): void
    {
        abort_unless($version === (int) $row->version, 409, 'project_version_conflict');
    }

    private function projectQuery(ExecutionContext $context): Builder
    {
        return DB::table('projects')->where('organisation_id', $context->organisationId);
    }

    private function projects(ExecutionContext $context): Builder
    {
        return DB::table('projects as p')->join('project_types as t', fn ($join) => $join
            ->on('t.organisation_id', '=', 'p.organisation_id')->on('t.public_id', '=', 'p.type_id'))
            ->where('p.organisation_id', $context->organisationId)
            ->select(['p.public_id', 'p.type_id', 't.name as type_name', 'p.name', 'p.starts_on', 'p.ends_on', 'p.status', 'p.location', 'p.age_group', 'p.notes', 'p.version', 'p.archived_at']);
    }

    private function project(ExecutionContext $context, string $id): stdClass
    {
        $row = $this->projects($context)->where('p.public_id', $id)->first();
        abort_if($row === null, 404);

        return $row;
    }

    private function typeQuery(ExecutionContext $context): Builder
    {
        return DB::table('project_types')->where('organisation_id', $context->organisationId);
    }

    private function typeRow(ExecutionContext $context, string $id): stdClass
    {
        $row = $this->typeQuery($context)->where('public_id', $id)->first();
        abort_if($row === null, 404);

        return $row;
    }

    /** @return array<string,mixed> */
    private function typeData(stdClass $row): array
    {
        return ['public_id' => $row->public_id, 'name' => $row->name, 'app_ids' => $this->typeApps($row), 'version' => (int) $row->version];
    }

    /** @return list<string> */
    private function typeApps(stdClass $row): array
    {
        /** @var list<string> $items */
        $items = json_decode((string) $row->default_app_ids, true, 16, JSON_THROW_ON_ERROR);

        return $items;
    }

    /** @return array<string,mixed> */
    private function projectData(stdClass $row): array
    {
        return [
            'public_id' => $row->public_id, 'type_id' => $row->type_id, 'type_name' => $row->type_name,
            'name' => $row->name, 'starts_on' => $row->starts_on, 'ends_on' => $row->ends_on, 'status' => $row->status,
            'location' => $row->location, 'age_group' => $row->age_group, 'notes' => $row->notes,
            'version' => (int) $row->version, 'archived' => $row->archived_at !== null,
        ];
    }

    /** @return list<string> */
    private function apps(ExecutionContext $context, string $id): array
    {
        /** @var list<string> $items */
        $items = DB::table('project_apps')->where('organisation_id', $context->organisationId)
            ->where('project_id', $id)->where('enabled', true)->orderBy('app_id')->pluck('app_id')->all();

        return $items;
    }

    /** @param list<string> $selected */
    private function storeApps(ExecutionContext $context, string $id, array $selected): void
    {
        $rows = [];
        foreach (array_keys($this->appOptions->options()) as $app) {
            $rows[] = [
                'organisation_id' => $context->organisationId, 'project_id' => $id, 'app_id' => $app,
                'enabled' => in_array($app, $selected, true), 'created_at' => now(), 'updated_at' => now(),
            ];
        }
        DB::table('project_apps')->upsert($rows, ['organisation_id', 'project_id', 'app_id'], ['enabled', 'updated_at']);
    }

    /** @return array<string, list<mixed>> */
    private function projectRules(): array
    {
        return [
            'name' => ['required', 'string', 'max:160'],
            'type_id' => ['required', 'uuid'],
            'starts_on' => ['required', 'date_format:Y-m-d', 'after_or_equal:1000-01-01'],
            'ends_on' => ['required', 'date_format:Y-m-d', 'after_or_equal:starts_on'],
            'status' => ['required', 'string', Rule::in(self::STATUSES)],
            'location' => ['nullable', 'string', 'max:160'],
            'age_group' => ['nullable', 'string', 'max:100'],
            'notes' => ['nullable', 'string', 'max:4000'],
        ];
    }

    /** @param array<string,mixed> $data
     * @return array<string,mixed>
     */
    private function projectValues(array $data): array
    {
        return [
            'name' => $data['name'], 'type_id' => $data['type_id'], 'starts_on' => $data['starts_on'],
            'ends_on' => $data['ends_on'], 'status' => $data['status'], 'location' => $data['location'] ?? null,
            'age_group' => $data['age_group'] ?? null, 'notes' => $data['notes'] ?? null,
        ];
    }

    /** @param array<string,mixed> $input
     * @param  array<string,list<mixed>>  $rules
     * @return array<string,mixed>
     */
    private function validate(array $input, array $rules): array
    {
        if (array_diff(array_keys($input), array_keys($rules)) !== []) {
            throw ValidationException::withMessages(['input' => 'Het formulier bevat onbekende velden.']);
        }

        return Validator::make($input, $rules)->validate();
    }
}

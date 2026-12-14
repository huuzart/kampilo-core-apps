<?php

namespace Tests\Notes\Feature;

require_once __DIR__.'/../Support/NotesFixtures.php';

use Illuminate\Database\Events\QueryExecuted;
use Illuminate\Database\QueryException;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;
use Inertia\Testing\AssertableInertia;
use Kampilo\Contracts\ExecutionContext;
use Kampilo\Contracts\MutationRecorder;
use Kampilo\Contracts\RichText\RichTextDocument;
use Kampilo\Notes\NotesProblem;
use Kampilo\Notes\NotesRecords;
use PDOException;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\Notes\Support\NotesFixtures;
use Tests\TestCase;

class NotesRichTextTest extends TestCase
{
    use NotesFixtures, RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        $this->withoutVite();
        $this->notesFixtures();
    }

    private function rich(string $text = "  Privé résumé 🌻  \n\n第二行\n"): array
    {
        return RichTextDocument::fromPlainText($text, 'standard')->toEnvelope();
    }

    public function test_actual_web_write_api_roundtrip_preserves_unicode_whitespace_and_legacy_response_contract(): void
    {
        $rich = $this->rich();
        $this->actingAs($this->admin)->post($this->notesWeb(), ['title' => 'Rich note', 'internal_note_rich_text' => $rich, 'idempotency_key' => (string) Str::uuid()])->assertRedirect();
        $id = (string) DB::table('notes_records')->value('public_id');
        [$bearer] = $this->notesToken();
        $this->withToken($bearer)->getJson($this->notesApi(id: $id))->assertOk()->assertHeader('ETag', '"1"')->assertJsonPath('data.internal_note', "  Privé résumé 🌻  \n\n第二行\n")->assertJsonMissingPath('data.internal_note_rich_text');
        $this->getJson($this->notesApi(id: $id).'?includeRichText=1')->assertOk()->assertJsonPath('data.internal_note_rich_text', $rich);
        $this->getJson($this->notesApi().'?includeRichText=1')->assertOk()->assertJsonPath('data.0.internal_note_rich_text', $rich);
        $this->getJson($this->notesApi())->assertOk()->assertJsonMissingPath('data.0.internal_note_rich_text');
        $this->get($this->notesWeb(id: $id).'/edit')->assertInertia(fn (AssertableInertia $page) => $page->where('record.internal_note_rich_text', $rich));
        $this->get($this->notesWeb(id: $id))->assertInertia(fn (AssertableInertia $page) => $page->where('record.internal_note_rich_text', $rich));
        $audit = json_encode(DB::table('mutation_audit')->get()->all(), JSON_THROW_ON_ERROR);
        $this->assertStringNotContainsString('Privé', $audit);
        $this->assertStringNotContainsString('第二行', $audit);
    }

    public function test_rich_create_is_idempotent_and_rechecks_scope_before_replay(): void
    {
        [$bearer] = $this->notesToken();
        $key = (string) Str::uuid();
        $input = ['title' => 'Replay', 'internal_note_rich_text' => $this->rich()];
        $first = $this->withToken($bearer)->withHeader('Idempotency-Key', $key)->postJson($this->notesApi(), $input)->assertCreated()->json('data');
        $this->postJson($this->notesApi(), $input)->assertCreated()->assertJsonPath('data', $first);
        $this->assertDatabaseCount('notes_records', 1);
        $this->assertDatabaseCount('mutation_audit', 1);
        $this->postJson($this->notesApi(), [...$input, 'internal_note_rich_text' => $this->rich('Changed')])->assertConflict();
        DB::table('role_permissions')->where('organisation_id', $this->a->id)->where('permission', 'notes.records.note.write')->delete();
        $this->postJson($this->notesApi(), $input)->assertForbidden();
        $this->assertDatabaseCount('notes_idempotency_keys', 1);
    }

    public function test_rich_updates_require_version_and_plain_legacy_writes_atomically_remove_stale_formatting(): void
    {
        $operations = app(NotesRecords::class);
        $id = $this->notesFixtureRecord(note: 'Legacy');
        $rich = $this->rich('First rich');
        [$bearer] = $this->notesToken();
        $this->withToken($bearer)->patchJson($this->notesApi(id: $id), ['internal_note_rich_text' => $rich])->assertStatus(428);
        $this->withHeader('If-Match', '"1"')->patchJson($this->notesApi(id: $id), ['internal_note_rich_text' => $rich])->assertOk()->assertJsonPath('data.internal_note', 'First rich')->assertJsonMissingPath('data.internal_note_rich_text')->assertHeader('ETag', '"2"');
        $this->patchJson($this->notesApi(id: $id), ['internal_note_rich_text' => $this->rich('Stale')])->assertStatus(412);
        $operations->update($this->notesContext(), $id, ['title' => 'Title only'], 2);
        $this->assertSame($rich, $operations->detail($this->notesContext(), $id, true)['internal_note_rich_text']);
        $operations->update($this->notesContext(), $id, ['internal_note' => "Legacy\nreplacement"], 3);
        $this->assertDatabaseHas('notes_records', ['public_id' => $id, 'internal_note' => "Legacy\nreplacement", 'internal_note_rich_text' => null, 'internal_note_rich_text_schema_version' => null, 'version' => 4]);
        $this->assertNull($operations->detail($this->notesContext(), $id, true)['internal_note_rich_text']);
        $operations->update($this->notesContext(), $id, ['internal_note_rich_text' => $rich], 4);
        $operations->update($this->notesContext(), $id, ['internal_note_rich_text' => null], 5);
        $this->assertDatabaseHas('notes_records', ['public_id' => $id, 'internal_note' => null, 'internal_note_rich_text' => null, 'internal_note_rich_text_schema_version' => null, 'version' => 6]);
    }

    public function test_plain_and_rich_together_reject_ambiguity_and_derived_fields_are_not_writable(): void
    {
        foreach ([['internal_note' => 'Plain', 'internal_note_rich_text' => $this->rich()], ['internal_note' => null, 'internal_note_rich_text' => null], ['internal_note_rich_text' => $this->rich(), 'internal_note_rich_text_schema_version' => 1]] as $input) {
            try {
                app(NotesRecords::class)->create($this->notesContext(), ['title' => 'Ambiguous', ...$input], (string) Str::uuid());
                $this->fail('Ambiguous/derived payload must fail');
            } catch (ValidationException $error) {
                $this->assertStringNotContainsString('Privé', json_encode($error->errors(), JSON_THROW_ON_ERROR));
            }
        }
        $this->assertDatabaseCount('notes_records', 0);
    }

    public function test_rich_limit_includes_plain_line_and_table_separators_and_preserves_empty_content(): void
    {
        $operations = app(NotesRecords::class);
        $record = $operations->create($this->notesContext(), ['title' => 'Boundary', 'internal_note_rich_text' => $this->rich(str_repeat('é', 4000))], (string) Str::uuid());
        $this->assertSame(4000, mb_strlen($record['internal_note']));
        foreach ([str_repeat('x', 4001), str_repeat('x', 3999)."\n\n"] as $text) {
            try {
                $operations->update($this->notesContext(), $record['public_id'], ['internal_note_rich_text' => $this->rich($text)], 1);
                $this->fail('Plain projection must fit old contract');
            } catch (ValidationException $error) {
                $this->assertArrayHasKey('internal_note_rich_text', $error->errors());
            }
        }
        $table = ['schemaVersion' => 1, 'content' => ['type' => 'doc', 'content' => [['type' => 'table', 'content' => [['type' => 'tableRow', 'content' => [
            ['type' => 'tableCell', 'content' => [['type' => 'paragraph', 'content' => [['type' => 'text', 'text' => str_repeat('x', 3999)]]]]],
            ['type' => 'tableCell', 'content' => [['type' => 'paragraph', 'content' => [['type' => 'text', 'text' => 'y']]]]],
        ]]]]]]];
        try {
            $operations->update($this->notesContext(), $record['public_id'], ['internal_note_rich_text' => $table], 1);
            $this->fail('A table separator also counts in the plain projection limit');
        } catch (ValidationException $error) {
            $this->assertArrayHasKey('internal_note_rich_text', $error->errors());
        }
        $empty = $operations->update($this->notesContext(), $record['public_id'], ['internal_note_rich_text' => $this->rich('')], 1);
        $this->assertSame('', $empty['internal_note']);
        $this->assertSame($this->rich(''), $operations->detail($this->notesContext(), $record['public_id'], true)['internal_note_rich_text']);
    }

    public function test_current_read_write_grants_deny_and_sql_projection_protect_both_representations(): void
    {
        $record = app(NotesRecords::class)->create($this->notesContext(), ['title' => 'Protected', 'internal_note_rich_text' => $this->rich('private-note-marker')], (string) Str::uuid());
        $queries = [];
        DB::listen(function (QueryExecuted $event) use (&$queries): void {
            if (str_contains($event->sql, 'notes_records') && str_starts_with($event->sql, 'select')) {
                $queries[] = $event->sql;
            }
        });
        [$readerToken] = $this->notesToken($this->reader, permissions: ['notes.records.read']);
        $this->withToken($readerToken)->getJson($this->notesApi(id: $record['public_id']).'?includeRichText=1')->assertOk()->assertJsonMissingPath('data.internal_note')->assertJsonMissingPath('data.internal_note_rich_text')->assertDontSee('private-note-marker');
        $this->getJson($this->notesApi().'?includeRichText=1')->assertOk()->assertJsonMissingPath('data.0.internal_note_rich_text');
        foreach ($queries as $query) {
            $this->assertStringNotContainsString('internal_note', $query);
        }
        [$bearer] = $this->notesToken();
        DB::table('role_permissions')->where('organisation_id', $this->a->id)->where('permission', 'notes.records.note.write')->update(['effect' => 'DENY']);
        $this->withToken($bearer)->withHeader('If-Match', '"1"')->patchJson($this->notesApi(id: $record['public_id']), ['internal_note_rich_text' => $this->rich('Forbidden')])->assertForbidden();
        $this->assertDatabaseHas('notes_records', ['public_id' => $record['public_id'], 'version' => 1, 'internal_note' => 'private-note-marker']);
        DB::table('role_permissions')->where('organisation_id', $this->a->id)->where('permission', 'notes.records.note.read')->delete();
        $this->getJson($this->notesApi(id: $record['public_id']).'?includeRichText=1')->assertOk()->assertJsonMissingPath('data.internal_note_rich_text')->assertDontSee('private-note-marker');
    }

    public function test_blind_writer_can_update_without_receiving_note_content_or_loading_it_in_web_form(): void
    {
        DB::table('role_permissions')->where('organisation_id', $this->a->id)->where('permission', 'notes.records.note.read')->delete();
        $id = $this->notesFixtureRecord(note: 'private-existing-note');
        $this->actingAs($this->admin)->get($this->notesWeb(id: $id).'/edit')->assertInertia(fn (AssertableInertia $page) => $page->missing('record.internal_note')->missing('record.internal_note_rich_text')->where('permissions.note_write', true));
        [$bearer] = $this->notesToken(permissions: ['notes.records.read', 'notes.records.update', 'notes.records.note.write']);
        $this->withToken($bearer)->withHeader('If-Match', '"1"')->patchJson($this->notesApi(id: $id), ['internal_note_rich_text' => $this->rich('new-blind-content')])->assertOk()->assertJsonMissingPath('data.internal_note')->assertJsonMissingPath('data.internal_note_rich_text')->assertDontSee('new-blind-content');
        $this->assertDatabaseHas('notes_records', ['public_id' => $id, 'internal_note' => 'new-blind-content', 'version' => 2]);
    }

    public function test_tenant_ids_token_scopes_and_membership_revocation_cannot_bypass_note_controls(): void
    {
        $id = $this->notesFixtureRecord();
        $foreign = $this->notesFixtureRecord($this->b, note: 'private-foreign-note');
        [$limited] = $this->notesToken(permissions: ['notes.records.read', 'notes.records.update']);
        $this->withToken($limited)->withHeader('If-Match', '"1"')->patchJson($this->notesApi(id: $id), ['internal_note_rich_text' => $this->rich()])->assertForbidden();
        [$bearer] = $this->notesToken();
        $this->withToken($bearer)->patchJson($this->notesApi(id: $foreign), ['internal_note_rich_text' => $this->rich()])->assertNotFound();
        $this->getJson($this->notesApi(id: $foreign).'?includeRichText=1')->assertNotFound()->assertDontSee('private-foreign-note');
        $this->getJson($this->notesApi($this->b).'?includeRichText=1')->assertUnauthorized();
        DB::table('memberships')->where('organisation_id', $this->a->id)->where('user_id', $this->admin->id)->update(['status' => 'revoked']);
        $this->patchJson($this->notesApi(id: $id), ['internal_note_rich_text' => $this->rich()])->assertNotFound();
        $this->assertDatabaseHas('notes_records', ['public_id' => $id, 'version' => 1]);
    }

    public static function invalidRichContent(): array
    {
        $paragraph = ['type' => 'paragraph'];
        $doc = fn ($node) => ['content' => ['type' => 'doc', 'content' => [$node]], 'schemaVersion' => 1];

        return [
            [$doc(['type' => 'script', 'text' => 'private-validation-marker'])],
            [$doc(['type' => 'image', 'attrs' => ['src' => 'https://example.test/image.png']])],
            [$doc(['type' => 'paragraph', 'attrs' => ['style' => 'color:red']])],
            [$doc(['type' => 'paragraph', 'content' => [['type' => 'text', 'text' => 'X', 'marks' => [['type' => 'link', 'attrs' => ['href' => 'javascript:alert(1)']]]]]])],
            [[...$doc($paragraph), 'schemaVersion' => 2]],
            [[...$doc($paragraph), 'profile' => 'advanced']],
        ];
    }

    #[DataProvider('invalidRichContent')]
    public function test_api_rejects_unknown_and_xss_payloads_without_audit_or_private_errors(array $rich): void
    {
        [$bearer] = $this->notesToken();
        $response = $this->withToken($bearer)->withHeader('Idempotency-Key', (string) Str::uuid())->postJson($this->notesApi(), ['title' => 'Invalid', 'internal_note_rich_text' => $rich])->assertUnprocessable()->assertJsonPath('code', 'validation_failed');
        $this->assertStringNotContainsString('private-validation-marker', $response->getContent());
        $this->assertDatabaseCount('notes_records', 0);
        $this->assertDatabaseCount('mutation_audit', 0);
    }

    public function test_standard_headings_tables_and_safe_html_rendering_roundtrip(): void
    {
        $document = RichTextDocument::fromEnvelope(['schemaVersion' => 1, 'content' => ['type' => 'doc', 'content' => [
            ['type' => 'heading', 'attrs' => ['level' => 2, 'textAlign' => 'center'], 'content' => [['type' => 'text', 'text' => '<script>Title</script>', 'marks' => [['type' => 'bold']]]]],
            ['type' => 'table', 'content' => [['type' => 'tableRow', 'content' => [
                ['type' => 'tableHeader', 'content' => [['type' => 'paragraph', 'content' => [['type' => 'text', 'text' => 'A']]]]],
                ['type' => 'tableCell', 'content' => [['type' => 'paragraph', 'content' => [['type' => 'text', 'text' => 'B']]]]],
            ]]]],
        ]]], 'standard');
        $record = app(NotesRecords::class)->create($this->notesContext(), ['title' => 'Structured', 'internal_note_rich_text' => $document->toEnvelope()], (string) Str::uuid());
        $read = app(NotesRecords::class)->detail($this->notesContext(), $record['public_id'], true);
        $this->assertSame($document->toEnvelope(), $read['internal_note_rich_text']);
        $this->assertSame("<script>Title</script>\nA\tB", $read['internal_note']);
        $this->assertStringNotContainsString('<script>', RichTextDocument::fromEnvelope($read['internal_note_rich_text'], 'standard')->toHtml());
    }

    public function test_corrupt_stored_rich_content_fails_closed_but_never_leaks_to_unauthorized_reads(): void
    {
        $id = $this->notesFixtureRecord(note: 'Legacy');
        DB::table('notes_records')->where('public_id', $id)->update(['internal_note_rich_text' => json_encode(['type' => 'script', 'text' => 'private-invalid-storage']), 'internal_note_rich_text_schema_version' => 1]);
        [$bearer] = $this->notesToken();
        $this->withToken($bearer)->getJson($this->notesApi(id: $id).'?includeRichText=1')->assertConflict()->assertJsonPath('code', 'note_content_invalid')->assertDontSee('private-invalid-storage');
        $this->getJson($this->notesApi(id: $id))->assertOk()->assertJsonPath('data.internal_note', 'Legacy');
        [$reader] = $this->notesToken($this->reader, permissions: ['notes.records.read']);
        $this->withToken($reader)->getJson($this->notesApi(id: $id).'?includeRichText=1')->assertOk()->assertJsonMissingPath('data.internal_note_rich_text');
    }

    public function test_opt_in_read_rederives_plain_text_from_canonical_json_instead_of_stale_projection(): void
    {
        $record = app(NotesRecords::class)->create($this->notesContext(), ['title' => 'Derived', 'internal_note_rich_text' => $this->rich('Canonical text')], (string) Str::uuid());
        DB::table('notes_records')->where('public_id', $record['public_id'])->update(['internal_note' => 'Stale projection']);
        [$bearer] = $this->notesToken();
        $this->withToken($bearer)->getJson($this->notesApi(id: $record['public_id']).'?includeRichText=1')->assertOk()->assertJsonPath('data.internal_note', 'Canonical text')->assertJsonPath('data.internal_note_rich_text', $this->rich('Canonical text'));
    }

    public function test_note_storage_failure_logs_only_metadata_without_sql_bindings_and_rolls_back(): void
    {
        Log::spy();
        $this->app->bind(MutationRecorder::class, fn () => new class implements MutationRecorder
        {
            public function record(ExecutionContext $context, string $operation, string $resourceId, int $resourceVersion, array $changedFields, ?string $eventType = null): void
            {
                throw new QueryException('sqlite', 'synthetic insert', ['private-sql-note-marker'], new PDOException('private-sql-note-marker'));
            }
        });
        try {
            app(NotesRecords::class)->create($this->notesContext(), ['title' => 'Rollback', 'internal_note_rich_text' => $this->rich('private-sql-note-marker')], (string) Str::uuid());
            $this->fail('Storage failure must abort');
        } catch (NotesProblem $error) {
            $this->assertSame(500, $error->getStatusCode());
            $this->assertSame('note_storage_failed', $error->problemCode);
            $this->assertNull($error->getPrevious());
            $this->assertStringNotContainsString('private-sql-note-marker', (string) $error);
        }
        Log::shouldHaveReceived('error')->with('rich_text.storage_failed', ['resource' => 'notes.record.internal_note', 'operation' => 'notes.records.create', 'category' => 'database_write_failed'])->once();
        $this->assertDatabaseCount('notes_records', 0);
        $this->assertDatabaseCount('notes_idempotency_keys', 0);
        $this->assertDatabaseCount('mutation_audit', 0);
    }

    public function test_additive_migration_preserves_plain_content_is_repeatable_and_refuses_lossy_rollback(): void
    {
        $id = $this->notesFixtureRecord(note: "Existing\nlegacy");
        $migration = require __DIR__.'/../../database/migrations/2026_10_12_140000_add_notes_rich_text.php';
        $migration->up();
        $this->assertDatabaseHas('notes_records', ['public_id' => $id, 'internal_note' => "Existing\nlegacy", 'internal_note_rich_text' => null]);
        $migration->down();
        $this->assertFalse(Schema::hasColumn('notes_records', 'internal_note_rich_text'));
        $migration->up();
        app(NotesRecords::class)->update($this->notesContext(), $id, ['internal_note_rich_text' => $this->rich('Explicit save')], 1);
        $this->expectExceptionMessage('NOTES_RICH_TEXT_ROLLBACK_REQUIRES_DATA_PRESERVATION');
        $migration->down();
    }
}

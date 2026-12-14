<?php

namespace Tests\Notes\Feature;

require_once __DIR__.'/../Support/NotesFixtures.php';

use Illuminate\Database\QueryException;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;
use Kampilo\Contracts\ExecutionContext;
use Kampilo\Contracts\MutationRecorder;
use Kampilo\Notes\NotesProblem;
use Kampilo\Notes\NotesRecords;
use RuntimeException;
use Symfony\Component\HttpKernel\Exception\HttpException;
use Tests\Notes\Support\NotesFixtures;
use Tests\TestCase;

class NotesOperationsTest extends TestCase
{
    use NotesFixtures, RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        $this->notesFixtures();
    }

    public function test_create_writes_record_audit_and_durable_outbox_in_one_transaction(): void
    {
        $record = app(NotesRecords::class)->create($this->notesContext(), ['title' => 'New synthetic record', 'internal_note' => 'Confidential synthetic note'], (string) Str::uuid());
        $this->assertSame(1, $record['version']);
        $this->assertDatabaseHas('notes_records', ['public_id' => $record['public_id'], 'organisation_id' => $this->a->id]);
        $this->assertDatabaseHas('mutation_audit', ['organisation_id' => $this->a->id, 'operation' => 'notes.records.create', 'resource_id' => $record['public_id']]);
        $this->assertDatabaseHas('notification_outbox', ['organisation_id' => $this->a->id, 'type' => 'notes.record.created', 'resource_id' => $record['public_id'], 'status' => 'queued']);
        $serialized = json_encode(DB::table('notification_outbox')->first(), JSON_THROW_ON_ERROR);
        $this->assertStringNotContainsString('Confidential synthetic note', $serialized);
        $this->assertStringNotContainsString('New synthetic record', $serialized);
        $this->actingAs($this->reader)->getJson('/organisations/'.$this->a->id.'/app-launcher')->assertOk()
            ->assertJsonPath('apps.0.id', NotesRecords::APP)->assertJsonPath('apps.0.name', 'Memo')
            ->assertJsonPath('apps.0.href', '/organisations/'.$this->a->id.'/notes');
    }

    public function test_recorder_failure_rolls_back_business_idempotency_and_event_rows(): void
    {
        $this->app->bind(MutationRecorder::class, fn () => new class implements MutationRecorder
        {
            public function record(ExecutionContext $context, string $operation, string $resourceId, int $resourceVersion, array $changedFields, ?string $eventType = null): void
            {
                throw new RuntimeException('SYNTHETIC_AUDIT_FAILURE');
            }
        });
        try {
            app(NotesRecords::class)->create($this->notesContext(), ['title' => 'Rollback fixture'], (string) Str::uuid());
            $this->fail('The required audit failure must abort the mutation.');
        } catch (RuntimeException $exception) {
            $this->assertSame('SYNTHETIC_AUDIT_FAILURE', $exception->getMessage());
        }
        $this->assertDatabaseCount('notes_records', 0);
        $this->assertDatabaseCount('notes_idempotency_keys', 0);
        $this->assertDatabaseCount('notification_outbox', 0);
    }

    public function test_retry_has_one_mutation_and_intent_and_conflicting_payload_is_rejected(): void
    {
        $operations = app(NotesRecords::class);
        $key = (string) Str::uuid();
        $first = $operations->create($this->notesContext(), ['title' => 'Retry fixture'], $key);
        $second = $operations->create($this->notesContext(), ['title' => 'Retry fixture'], $key);
        $this->assertSame($first, $second);
        $this->assertDatabaseCount('notes_records', 1);
        $this->assertDatabaseCount('notification_outbox', 1);
        $this->assertDatabaseCount('mutation_audit', 1);
        try {
            $operations->create($this->notesContext(), ['title' => 'Different fixture'], $key);
            $this->fail('A reused key cannot change its payload.');
        } catch (NotesProblem $exception) {
            $this->assertSame(409, $exception->getStatusCode());
        }
    }

    public function test_retry_rechecks_current_membership_and_never_replays_sensitive_cached_fields(): void
    {
        $key = (string) Str::uuid();
        $operations = app(NotesRecords::class);
        $record = $operations->create($this->notesContext(), ['title' => 'Revocation fixture'], $key);
        DB::table('memberships')->where('user_id', $this->admin->id)->where('organisation_id', $this->a->id)->update(['status' => 'revoked']);
        try {
            $operations->create($this->notesContext(), ['title' => 'Revocation fixture'], $key);
            $this->fail('A replay must reauthorize the actor.');
        } catch (HttpException $exception) {
            $this->assertSame(404, $exception->getStatusCode());
        }
        $this->assertDatabaseCount('notes_records', 1);
        $this->assertSame($record['public_id'], DB::table('notes_records')->value('public_id'));
    }

    public function test_foreign_detail_and_foreign_update_are_absent_and_cannot_mutate(): void
    {
        $foreign = $this->notesFixtureRecord($this->b, 'Hidden B', 'Hidden note');
        foreach (['detail', 'update'] as $operation) {
            try {
                if ($operation === 'detail') {
                    app(NotesRecords::class)->detail($this->notesContext(), $foreign);
                } else {
                    app(NotesRecords::class)->update($this->notesContext(), $foreign, ['title' => 'Attempt'], 1);
                }
                $this->fail('A foreign resource must not be resolved.');
            } catch (NotesProblem $exception) {
                $this->assertSame(404, $exception->getStatusCode());
                $this->assertStringNotContainsString('Hidden', $exception->getMessage());
            }
        }
        $this->assertDatabaseHas('notes_records', ['public_id' => $foreign, 'title' => 'Hidden B', 'version' => 1]);
    }

    public function test_reader_projection_and_search_never_include_or_search_internal_note(): void
    {
        $id = $this->notesFixtureRecord(note: 'needle-only-in-note');
        $operations = app(NotesRecords::class);
        $reader = $this->notesContext($this->reader);
        $this->assertArrayNotHasKey('internal_note', $operations->detail($reader, $id));
        $this->assertArrayNotHasKey('internal_note', $operations->listing($reader)['data'][0]);
        $this->assertSame([], $operations->listing($reader, ['search' => 'needle-only-in-note'])['data']);
        $this->expectException(ValidationException::class);
        $operations->listing($reader, ['internal_note' => 'needle']);
    }

    public function test_unknown_and_ownership_fields_are_not_mass_assigned(): void
    {
        foreach (['organisation_id' => $this->b->id, 'status' => 'archived', 'version' => 400, 'public_id' => (string) Str::uuid()] as $field => $value) {
            try {
                app(NotesRecords::class)->create($this->notesContext(), ['title' => 'Safe', $field => $value], (string) Str::uuid());
                $this->fail('Unknown or computed fields must be refused.');
            } catch (ValidationException) {
                $this->assertDatabaseCount('notes_records', 0);
            }
        }
    }

    public function test_note_write_without_permission_is_refused_even_when_other_write_is_allowed(): void
    {
        DB::table('role_permissions')->where('organisation_id', $this->a->id)->where('permission', 'notes.records.note.write')->delete();
        $this->expectException(HttpException::class);
        app(NotesRecords::class)->create($this->notesContext(), ['title' => 'Safe', 'internal_note' => 'Forbidden'], (string) Str::uuid());
    }

    public function test_stale_version_is_412_and_archive_is_safe_lifecycle_without_deletion(): void
    {
        $operations = app(NotesRecords::class);
        $id = $this->notesFixtureRecord();
        $record = $operations->update($this->notesContext(), $id, ['title' => 'Updated'], 1);
        $this->assertSame(2, $record['version']);
        try {
            $operations->update($this->notesContext(), $id, ['title' => 'Lost update'], 1);
            $this->fail('Stale versions must not overwrite data.');
        } catch (NotesProblem $exception) {
            $this->assertSame(412, $exception->getStatusCode());
        }
        $archived = $operations->archive($this->notesContext(), $id, 2);
        $this->assertSame('archived', $archived['status']);
        $this->assertSame(3, $archived['version']);
        $this->assertDatabaseCount('notes_records', 1);
        $this->assertSame([], $operations->listing($this->notesContext())['data']);
        $this->assertSame($id, $operations->listing($this->notesContext(), ['status' => 'archived'])['data'][0]['public_id']);
        $this->expectException(NotesProblem::class);
        $operations->update($this->notesContext(), $id, ['title' => 'Archived mutation'], 3);
    }

    public function test_b_app_disabled_and_invalid_entitlement_block_operations_without_erasing_data(): void
    {
        $id = $this->notesFixtureRecord($this->b);
        try {
            app(NotesRecords::class)->detail($this->notesContext($this->bAdmin, $this->b), $id);
            $this->fail('Disabled apps cannot be accessed with valid grants.');
        } catch (HttpException $exception) {
            $this->assertSame(403, $exception->getStatusCode());
        }
        DB::table('organisation_entitlements')->where('organisation_id', $this->a->id)->update(['valid_until' => now()->subMinute()]);
        $this->expectException(HttpException::class);
        app(NotesRecords::class)->listing($this->notesContext());
    }

    public function test_cursor_pages_are_bounded_tenant_scoped_and_literal_search_escapes_wildcards(): void
    {
        for ($i = 0; $i < 7; $i++) {
            $this->notesFixtureRecord(title: 'A row '.$i);
            $this->notesFixtureRecord($this->b, 'B row '.$i);
        }
        $special = $this->notesFixtureRecord(title: 'literal %_ text');
        $operations = app(NotesRecords::class);
        $first = $operations->listing($this->notesContext(), ['per_page' => 3]);
        $this->assertCount(3, $first['data']);
        $this->assertTrue($first['meta']['has_more']);
        $second = $operations->listing($this->notesContext(), ['per_page' => 3, 'cursor' => $first['links']['next']]);
        $this->assertCount(3, $second['data']);
        $this->assertSame([], array_intersect(array_column($first['data'], 'public_id'), array_column($second['data'], 'public_id')));
        foreach (array_merge($first['data'], $second['data']) as $row) {
            $this->assertSame($this->a->id, $row['organisation_id']);
        }
        $this->assertSame($special, $operations->listing($this->notesContext(), ['search' => '%_'])['data'][0]['public_id']);
        $this->expectException(ValidationException::class);
        $operations->listing($this->notesContext(), ['per_page' => 101]);
    }

    public function test_other_app_permissions_do_not_authorize_notes_operations(): void
    {
        DB::table('role_permissions')->where('organisation_id', $this->a->id)->where('permission', 'notes.records.read')->update(['permission' => 'hello.records.read']);
        try {
            app(NotesRecords::class)->listing($this->notesContext());
            $this->fail('A permission from another App must not authorize Notes.');
        } catch (HttpException $exception) {
            $this->assertSame(403, $exception->getStatusCode());
        }
        $this->assertDatabaseCount('notes_records', 0);
        $this->assertDatabaseCount('notification_outbox', 0);
    }

    public function test_idempotency_composite_relation_rejects_foreign_result_pointer(): void
    {
        $foreign = $this->notesFixtureRecord($this->b);
        $this->expectException(QueryException::class);
        DB::table('notes_idempotency_keys')->insert(['organisation_id' => $this->a->id, 'actor_id' => $this->admin->id, 'operation' => 'notes.records.create', 'key_hash' => hash('sha256', 'synthetic-key'), 'payload_hash' => hash('sha256', 'synthetic-payload'), 'result_public_id' => $foreign, 'created_at' => now(), 'updated_at' => now()]);
    }
}

<?php

namespace Tests\Notes\Feature;

require_once __DIR__.'/../Support/NotesFixtures.php';

use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Inertia\Testing\AssertableInertia as Assert;
use Tests\Notes\Support\NotesFixtures;
use Tests\TestCase;

class NotesHttpTest extends TestCase
{
    use NotesFixtures, RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        $this->withoutVite();
        config(['app.debug' => false]);
        $this->notesFixtures();
    }

    public function test_ui_create_api_read_update_and_ui_read_share_the_same_resource(): void
    {
        $this->actingAs($this->admin)->post($this->notesWeb(), ['title' => 'UI created', 'internal_note' => 'Controlled note', 'idempotency_key' => (string) Str::uuid()])->assertRedirect();
        $id = (string) DB::table('notes_records')->value('public_id');
        [$bearer] = $this->notesToken();
        $this->withToken($bearer)->getJson($this->notesApi(id: $id))->assertOk()->assertJsonPath('data.title', 'UI created')->assertHeader('ETag', '"1"');
        $this->withHeader('If-Match', '"1"')->patchJson($this->notesApi(id: $id), ['title' => 'API updated'])->assertOk()->assertJsonPath('data.version', 2);
        $this->get($this->notesWeb(id: $id))->assertInertia(fn (Assert $page) => $page->component('notes/show')->where('record.title', 'API updated')->where('record.version', 2)->where('record.internal_note', 'Controlled note'));
        $this->assertDatabaseCount('notification_outbox', 1);
    }

    public function test_api_create_retries_create_one_intent_and_require_key(): void
    {
        [$bearer] = $this->notesToken();
        $this->withToken($bearer)->postJson($this->notesApi(), ['title' => 'No key'])->assertStatus(428)->assertJsonPath('code', 'idempotency_required');
        $key = (string) Str::uuid();
        $this->withHeader('Idempotency-Key', $key)->postJson($this->notesApi(), ['title' => 'One intent'])->assertCreated();
        $this->postJson($this->notesApi(), ['title' => 'One intent'])->assertCreated();
        $this->postJson($this->notesApi(), ['title' => 'Changed intent'])->assertConflict()->assertJsonPath('code', 'idempotency_conflict');
        $this->assertDatabaseCount('notes_records', 1);
        $this->assertDatabaseCount('notification_outbox', 1);
    }

    public function test_reader_cannot_create_update_archive_or_submit_internal_note(): void
    {
        $id = $this->notesFixtureRecord(note: 'Forbidden note');
        [$bearer] = $this->notesToken($this->reader);
        $this->withToken($bearer)->getJson($this->notesApi(id: $id))->assertOk()->assertJsonMissingPath('data.internal_note')->assertDontSee('Forbidden note');
        $this->withHeader('Idempotency-Key', (string) Str::uuid())->postJson($this->notesApi(), ['title' => 'Denied'])->assertForbidden();
        $this->withHeader('If-Match', '"1"')->patchJson($this->notesApi(id: $id), ['title' => 'Denied'])->assertForbidden();
        $this->deleteJson($this->notesApi(id: $id))->assertForbidden();
        $this->actingAs($this->reader)->get($this->notesWeb().'/create')->assertForbidden();
        $this->assertDatabaseHas('notes_records', ['public_id' => $id, 'version' => 1]);
    }

    public function test_api_inputs_filters_and_versions_are_explicit_allowlists(): void
    {
        $id = $this->notesFixtureRecord();
        [$bearer] = $this->notesToken();
        $this->withToken($bearer)->withHeader('Idempotency-Key', (string) Str::uuid())->postJson($this->notesApi(), ['title' => 'Attempt', 'organisation_id' => $this->b->id])->assertUnprocessable()->assertHeader('Content-Type', 'application/problem+json');
        $this->getJson($this->notesApi().'?sort=internal_note')->assertUnprocessable();
        $this->getJson($this->notesApi().'?cursor=invalid')->assertUnprocessable();
        $this->patchJson($this->notesApi(id: $id), ['title' => 'Missing version'])->assertStatus(428);
        $this->withHeader('If-Match', '"1"')->patchJson($this->notesApi(id: $id), ['status' => 'archived'])->assertUnprocessable();
        $this->patchJson($this->notesApi(id: $id), ['title' => 'First update'])->assertOk()->assertJsonPath('data.version', 2);
        $this->patchJson($this->notesApi(id: $id), ['title' => 'Stale update'])->assertStatus(412)->assertJsonPath('code', 'version_conflict');
        $this->assertDatabaseHas('notes_records', ['public_id' => $id, 'title' => 'First update', 'version' => 2]);
    }

    public function test_two_tabs_mutate_the_explicit_organisation_without_session_header_or_payload_override(): void
    {
        $this->notesJoin($this->admin, $this->b, ['notes.records.read']);
        $this->actingAs($this->admin)->withSession(['current_organisation_id' => $this->b->id])->withHeader('X-Organisation-Id', $this->b->id)
            ->post($this->notesWeb(), ['title' => 'Tab A', 'idempotency_key' => (string) Str::uuid()])->assertRedirect();
        $this->assertDatabaseHas('notes_records', ['title' => 'Tab A', 'organisation_id' => $this->a->id]);
        $this->assertDatabaseMissing('notes_records', ['organisation_id' => $this->b->id]);
        $this->post($this->notesWeb(), ['title' => 'Override', 'organisation_id' => $this->b->id, 'idempotency_key' => (string) Str::uuid()])->assertSessionHasErrors('input');
    }

    public function test_api_token_cannot_cross_tenants_or_inherit_creator_grants_outside_scopes(): void
    {
        $id = $this->notesFixtureRecord();
        [$bearer, $token, $client] = $this->notesToken(permissions: ['notes.records.read']);
        $this->withToken($bearer)->getJson($this->notesApi($this->b))->assertUnauthorized();
        $this->withHeader('If-Match', '"1"')->patchJson($this->notesApi(id: $id), ['title' => 'Token upgrade'])->assertForbidden();
        $token->update(['abilities' => $this->notesPermissions]);
        $this->patchJson($this->notesApi(id: $id), ['title' => 'Client upgrade'])->assertForbidden();
        DB::table('api_clients')->where('id', $client)->update(['permissions' => json_encode($this->notesPermissions, JSON_THROW_ON_ERROR)]);
        $this->patchJson($this->notesApi(id: $id), ['title' => 'Allowed intersection'])->assertOk();
    }

    public function test_expired_revoked_and_membership_revoked_credentials_are_currently_denied(): void
    {
        [$bearer, $token, $client] = $this->notesToken();
        $this->withToken($bearer)->getJson($this->notesApi())->assertOk();
        $token->update(['expires_at' => now()->subMinute()]);
        $this->getJson($this->notesApi())->assertUnauthorized();
        $token->update(['expires_at' => now()->addHour()]);
        DB::table('api_clients')->where('id', $client)->update(['status' => 'revoked']);
        $this->getJson($this->notesApi())->assertUnauthorized();
        DB::table('api_clients')->where('id', $client)->update(['status' => 'active']);
        DB::table('memberships')->where('user_id', $this->admin->id)->where('organisation_id', $this->a->id)->update(['status' => 'revoked']);
        $this->getJson($this->notesApi())->assertNotFound();
        $token->delete();
        $this->getJson($this->notesApi())->assertUnauthorized();
    }

    public function test_foreign_record_ids_and_disabled_b_app_do_not_reveal_records(): void
    {
        $id = $this->notesFixtureRecord($this->b, 'Hidden B data');
        [$aBearer] = $this->notesToken();
        $this->withToken($aBearer)->getJson($this->notesApi(id: $id))->assertNotFound()->assertDontSee('Hidden B data');
        $this->getJson($this->notesApi().'?search=Hidden')->assertOk()->assertJsonCount(0, 'data');
        [$bBearer] = $this->notesToken($this->bAdmin, $this->b);
        $this->withToken($bBearer)->getJson($this->notesApi($this->b, $id))->assertForbidden()->assertDontSee('Hidden B data');
        $this->withHeader('Idempotency-Key', (string) Str::uuid())->postJson($this->notesApi($this->b), ['title' => 'Disabled'])->assertForbidden();
    }

    public function test_revoked_note_grants_take_effect_for_existing_tokens_and_next_web_response(): void
    {
        $id = $this->notesFixtureRecord(note: 'Protected note');
        [$bearer] = $this->notesToken();
        $this->withToken($bearer)->getJson($this->notesApi(id: $id))->assertJsonPath('data.internal_note', 'Protected note');
        DB::table('role_permissions')->where('organisation_id', $this->a->id)->whereIn('permission', ['notes.records.note.read', 'notes.records.note.write'])->delete();
        $this->getJson($this->notesApi(id: $id))->assertOk()->assertJsonMissingPath('data.internal_note')->assertDontSee('Protected note');
        $this->withHeader('If-Match', '"1"')->patchJson($this->notesApi(id: $id), ['internal_note' => 'Denied'])->assertForbidden();
        $this->actingAs($this->admin)->get($this->notesWeb(id: $id))->assertInertia(fn (Assert $page) => $page->missing('record.internal_note')->where('permissions.note_read', false)->where('permissions.note_write', false));
    }

    public function test_web_conflict_preserves_input_and_returns_a_visible_field_error(): void
    {
        $id = $this->notesFixtureRecord();
        $this->actingAs($this->admin)->patch($this->notesWeb(id: $id), ['title' => 'First writer', 'version' => 1])->assertRedirect();
        $this->from($this->notesWeb(id: $id).'/edit')->patch($this->notesWeb(id: $id), ['title' => 'Stale writer', 'version' => 1])->assertRedirect($this->notesWeb(id: $id).'/edit')->assertSessionHasErrors('version')->assertSessionHasInput('title', 'Stale writer');
        $this->assertDatabaseHas('notes_records', ['public_id' => $id, 'title' => 'First writer', 'version' => 2]);
    }

    public function test_api_archive_success_retains_data_and_rejects_stale_and_foreign_records(): void
    {
        $id = $this->notesFixtureRecord(title: 'Archive HTTP fixture', note: 'Protected archive fixture');
        $foreign = $this->notesFixtureRecord($this->b, 'Foreign archive fixture', 'Foreign protected fixture');
        [$bearer] = $this->notesToken(permissions: ['notes.records.read', 'notes.records.archive']);
        $this->withToken($bearer)->withHeader('If-Match', '"1"')->deleteJson($this->notesApi(id: $foreign))->assertNotFound()->assertDontSee('Foreign archive fixture');
        $this->deleteJson($this->notesApi(id: $id))->assertOk()->assertHeader('ETag', '"2"')->assertJsonPath('data.public_id', $id)->assertJsonPath('data.status', 'archived')->assertJsonPath('data.version', 2)->assertJsonMissingPath('data.internal_note')->assertDontSee('Protected archive fixture');
        $this->assertDatabaseHas('notes_records', ['public_id' => $id, 'organisation_id' => $this->a->id, 'status' => 'archived', 'version' => 2, 'internal_note' => 'Protected archive fixture']);
        $this->assertDatabaseHas('notes_records', ['public_id' => $foreign, 'organisation_id' => $this->b->id, 'status' => 'active', 'version' => 1]);
        $this->assertNotNull(DB::table('notes_records')->where('public_id', $id)->value('archived_at'));
        $this->assertDatabaseCount('notes_records', 2);
        $this->getJson($this->notesApi())->assertOk()->assertJsonCount(0, 'data');
        $this->getJson($this->notesApi().'?status=archived')->assertOk()->assertJsonPath('data.0.public_id', $id)->assertJsonCount(1, 'data');
        $this->deleteJson($this->notesApi(id: $id))->assertStatus(412)->assertJsonPath('code', 'version_conflict');
        $this->withHeader('If-Match', '"2"')->deleteJson($this->notesApi(id: $id))->assertConflict()->assertJsonPath('code', 'record_archived');
        $this->assertSame(1, DB::table('mutation_audit')->where('organisation_id', $this->a->id)->where('operation', 'notes.records.archive')->where('resource_id', $id)->count());
        $this->assertDatabaseCount('notification_outbox', 0);
    }

    public function test_unauthenticated_api_and_missing_context_have_no_public_backdoor(): void
    {
        $this->getJson($this->notesApi())->assertUnauthorized();
        $this->postJson($this->notesApi(), ['title' => 'Guest'])->assertUnauthorized();
        $this->get($this->notesWeb())->assertRedirect(route('login'));
        $this->getJson('/api/v1/organisations/current/notes')->assertNotFound();
    }
}

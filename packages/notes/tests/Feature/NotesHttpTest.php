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

    public function test_memo_home_always_opens_knowledge_even_with_legacy_query_parameters(): void
    {
        $this->notesFixtureRecord(title: 'Retired title', note: 'Retired private content');
        $this->actingAs($this->admin);
        foreach (['', '?status=active&search=Retired', '?status=archived', '?cursor=invalid', '/knowledge'] as $suffix) {
            $this->get($this->notesWeb().$suffix)->assertOk()
                ->assertDontSee('Retired title')->assertDontSee('Retired private content')
                ->assertInertia(fn (Assert $page) => $page->component('notes/knowledge')
                    ->where('organisation.id', $this->a->id)
                    ->missing('record')->missing('records')->missing('filters')->missing('permissions'));
        }
    }

    public function test_old_bookmarks_drop_record_ids_and_parameters_without_disclosing_record_existence(): void
    {
        $local = $this->notesFixtureRecord(title: 'Retired title', note: 'Retired private content');
        $foreign = $this->notesFixtureRecord($this->b, 'Foreign title');
        $this->actingAs($this->admin);
        $paths = ['/create'];
        foreach ([$local, $foreign, (string) Str::uuid()] as $id) {
            $paths[] = '/'.$id;
            $paths[] = '/'.$id.'/edit';
        }
        foreach ($paths as $path) {
            $this->get($this->notesWeb().$path.'?status=active&source='.$local)
                ->assertRedirect($this->notesWeb().'/knowledge')
                ->assertDontSee('Retired title')->assertDontSee('Retired private content')->assertDontSee('Foreign title');
        }
    }

    public function test_knowledge_and_old_bookmarks_recheck_current_memo_access(): void
    {
        $id = $this->notesFixtureRecord(title: 'Inaccessible title');
        $this->actingAs($this->reader);
        $this->get($this->notesWeb().'/create')->assertRedirect($this->notesWeb().'/knowledge');
        DB::table('role_permissions')->where('organisation_id', $this->a->id)->where('permission', 'notes.records.read')->delete();
        foreach (['', '?status=active', '/knowledge', '/create', '/'.$id, '/'.$id.'/edit'] as $path) {
            $this->get($this->notesWeb().$path)->assertForbidden()->assertDontSee('Inaccessible title');
        }
    }

    public function test_api_create_read_and_update_keep_the_resource_and_its_private_text(): void
    {
        [$bearer] = $this->notesToken();
        $id = $this->withToken($bearer)->withSession(['current_organisation_id' => $this->b->id])
            ->withHeader('X-Organisation-Id', $this->b->id)->withHeader('Idempotency-Key', (string) Str::uuid())
            ->postJson($this->notesApi(), ['title' => 'API created', 'internal_note' => 'Controlled note'])
            ->assertCreated()->json('data.public_id');
        $this->assertDatabaseHas('notes_records', ['public_id' => $id, 'organisation_id' => $this->a->id]);
        $this->assertDatabaseMissing('notes_records', ['organisation_id' => $this->b->id]);
        $this->getJson($this->notesApi(id: $id))->assertOk()->assertJsonPath('data.title', 'API created')->assertHeader('ETag', '"1"');
        $this->withHeader('If-Match', '"1"')->patchJson($this->notesApi(id: $id), ['title' => 'API updated'])->assertOk()->assertJsonPath('data.version', 2);
        $this->getJson($this->notesApi(id: $id))->assertOk()->assertHeader('ETag', '"2"')
            ->assertJsonPath('data.title', 'API updated')->assertJsonPath('data.version', 2)->assertJsonPath('data.internal_note', 'Controlled note');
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
        $this->patchJson($this->notesApi(id: $id), ['internal_note' => 'Denied'])->assertForbidden();
        $this->deleteJson($this->notesApi(id: $id))->assertForbidden();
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

    public function test_knowledge_and_bookmarks_use_the_organisation_in_the_path_over_session_header_and_query(): void
    {
        $this->notesJoin($this->admin, $this->b, ['notes.records.read']);
        $this->actingAs($this->admin)->withSession(['current_organisation_id' => $this->b->id])->withHeader('X-Organisation-Id', $this->b->id)
            ->get($this->notesWeb().'?organisation_id='.$this->b->id)->assertOk()
            ->assertInertia(fn (Assert $page) => $page->component('notes/knowledge')->where('organisation.id', $this->a->id));
        $this->get($this->notesWeb().'/create?organisation_id='.$this->b->id)->assertRedirect($this->notesWeb().'/knowledge');
        $this->get($this->notesWeb($this->b).'/create')->assertForbidden();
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
        $this->actingAs($this->admin)->get($this->notesWeb(id: $id))->assertRedirect($this->notesWeb().'/knowledge')->assertDontSee('Protected note');
    }

    public function test_retired_web_forms_cannot_create_change_or_archive_records_even_as_admin(): void
    {
        $id = $this->notesFixtureRecord(title: 'Original', note: 'Protected note');
        $url = $this->notesWeb(id: $id);
        $this->actingAs($this->admin);
        $this->post($this->notesWeb(), ['title' => 'New', 'idempotency_key' => (string) Str::uuid()])->assertStatus(405);
        $this->patch($url, ['title' => 'Changed', 'version' => 1])->assertStatus(405);
        $this->delete($url, ['version' => 1])->assertStatus(405);
        $this->post($url, ['_method' => 'PATCH', 'internal_note' => 'Changed', 'version' => 1])->assertStatus(405);
        $this->post($url, ['_method' => 'DELETE', 'version' => 1])->assertStatus(405);
        $this->assertDatabaseCount('notes_records', 1);
        $this->assertDatabaseHas('notes_records', [
            'public_id' => $id, 'organisation_id' => $this->a->id, 'title' => 'Original', 'internal_note' => 'Protected note',
            'status' => 'active', 'version' => 1, 'archived_at' => null,
        ]);
        $this->assertDatabaseCount('notes_idempotency_keys', 0);
        $this->assertDatabaseCount('mutation_audit', 0);
        $this->assertDatabaseCount('notification_outbox', 0);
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
        $id = $this->notesFixtureRecord(title: 'Not public');
        foreach (['', '/knowledge', '/create', '/'.$id, '/'.$id.'/edit'] as $path) {
            $this->get($this->notesWeb().$path)->assertRedirect(route('login'))->assertDontSee('Not public');
        }
        $this->getJson('/api/v1/organisations/current/notes')->assertNotFound();
    }
}

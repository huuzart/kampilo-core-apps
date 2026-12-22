<?php

namespace Tests\Projects\Feature;

use App\Apps\InstalledApps;
use App\Models\CoreAccessToken;
use App\Models\Membership;
use App\Models\Organisation;
use App\Models\OrganisationRole;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Inertia\Testing\AssertableInertia as Assert;
use Kampilo\Contracts\ExecutionContext;
use Kampilo\Contracts\ProjectDirectory;
use Kampilo\Contracts\ProjectLinkOptions;
use Kampilo\Contracts\ProjectPanelRegistry;
use Kampilo\Contracts\ProjectRef;
use Kampilo\Contracts\RichText\RichTextDocument;
use Kampilo\Projects\ProjectRecords;
use Symfony\Component\HttpKernel\Exception\HttpException;
use Tests\TestCase;

final class ProjectWorkflowTest extends TestCase
{
    use RefreshDatabase;

    private Organisation $organisation;

    private User $manager;

    protected function setUp(): void
    {
        parent::setUp();
        $this->withoutVite();
        config(['app.debug' => false]);
        $this->organisation = $this->tenant('Synthetische vereniging');
        $this->manager = User::factory()->create();
        $this->grant($this->manager, $this->organisation, [ProjectRecords::READ, ProjectRecords::MANAGE, ProjectRecords::MANAGE_TYPES]);
    }

    public function test_new_projects_copy_current_defaults_and_can_override_them(): void
    {
        $base = $this->web();
        $this->actingAs($this->manager)->get($base.'/configuration/types')->assertInertia(fn (Assert $page) => $page->component('projects/types-list')->has('types', 0));
        $this->post($base.'/configuration/types', ['name' => 'Kamp', 'app_ids' => ['kampilo.kitchen']])->assertRedirect($base.'/configuration/types');
        $type = (string) DB::table('project_types')->where('organisation_id', $this->organisation->id)->value('public_id');
        $this->get($base.'/create')->assertInertia(fn (Assert $page) => $page->component('projects/form')->has('types', 1)->where('types.0.public_id', $type)->has('submissionId'));
        $input = $this->payload($type, 'Zomerkamp');
        $this->post($base, $input)->assertRedirect();
        $this->post($base, $input)->assertRedirect();
        $this->assertDatabaseCount('projects', 1);
        $first = (string) DB::table('projects')->where('name', 'Zomerkamp')->value('public_id');
        $this->patch($base.'/configuration/types/'.$type, ['name' => 'Kamp', 'app_ids' => ['kampilo.project-finance'], 'version' => 1])->assertRedirect($base.'/configuration/types');
        $this->post($base, $this->payload($type, 'Winterkamp'))->assertRedirect();
        $second = (string) DB::table('projects')->where('name', 'Winterkamp')->value('public_id');
        $this->get($base.'/'.$first.'/apps')->assertInertia(fn (Assert $page) => $page->component('projects/show')->where('tab', 'apps')->where('project.app_ids', ['kampilo.kitchen']));
        $this->get($base.'/'.$second.'/apps')->assertInertia(fn (Assert $page) => $page->where('project.app_ids', ['kampilo.project-finance']));
        $this->patch($base.'/'.$first.'/apps', ['version' => 1, 'app_ids' => []])->assertRedirect($base.'/'.$first.'/apps');
        $this->assertDatabaseHas('project_apps', ['project_id' => $first, 'app_id' => 'kampilo.kitchen', 'enabled' => false]);
        $this->get($base.'/'.$first.'/edit')->assertInertia(fn (Assert $page) => $page->component('projects/form')->where('project.version', 2));
        $changes = $this->payload($type, 'Zomerkamp op nieuwe locatie');
        unset($changes['submission_id']);
        $this->patch($base.'/'.$first, $changes + ['location' => 'Heuvelland', 'version' => 2])->assertRedirect($base.'/'.$first);
        $this->get($base.'/'.$first.'/apps')->assertInertia(fn (Assert $page) => $page->where('project.location', 'Heuvelland')->where('project.app_ids', []));
        $this->get($base)->assertInertia(fn (Assert $page) => $page->has('items', 2)->where('items.0.status', 'active')->where('items.1.status', 'active'));
        $this->assertDatabaseCount('organisation_apps', 1);
    }

    public function test_archive_preserves_app_links_and_forbids_edits_until_reactivated(): void
    {
        $base = $this->web();
        $context = $this->context($this->manager, $this->organisation);
        $type = app(ProjectRecords::class)->saveType($context, ['name' => 'Inleefweek', 'app_ids' => ['kampilo.project-finance']]);
        $id = app(ProjectRecords::class)->create($context, $this->payload($type, 'Inleefweek'));
        $this->actingAs($this->manager)->post($base.'/'.$id.'/archive', ['version' => 1])->assertRedirect($base.'/'.$id);
        $this->get($base.'?view=archive')->assertInertia(fn (Assert $page) => $page->where('items.0.public_id', $id)->where('items.0.archived', true));
        $this->from($base.'/'.$id.'/apps')->patch($base.'/'.$id.'/apps', ['version' => 2, 'app_ids' => []])->assertSessionHasErrors('version');
        $this->post($base.'/'.$id.'/reactivate', ['version' => 2])->assertRedirect($base.'/'.$id);
        $this->get($base.'/'.$id.'/apps')->assertInertia(fn (Assert $page) => $page->where('project.archived', false)->where('project.app_ids', ['kampilo.project-finance']));
        $reference = app(ProjectDirectory::class)->find($context, $id);
        $this->assertSame($this->organisation->id, $reference->organisationId);
        $this->assertSame($id, $reference->id);
        $this->assertFalse($reference->archived);
    }

    public function test_link_options_include_all_statuses_beyond_the_first_page_and_only_this_organisations_public_fields(): void
    {
        $records = app(ProjectRecords::class);
        $context = $this->context($this->manager, $this->organisation);
        $type = $records->saveType($context, ['name' => 'Kamp', 'app_ids' => []]);
        $expected = [];
        for ($i = 1; $i <= 27; $i++) {
            $name = sprintf('Kamp %02d', $i);
            $status = ProjectRecords::STATUSES[($i - 1) % count(ProjectRecords::STATUSES)];
            $id = $records->create($context, [
                'status' => $status, 'notes' => 'Geen onderdeel van de keuzelijst',
            ] + $this->payload($type, $name));
            $archived = $status === 'active' && $i <= count(ProjectRecords::STATUSES);
            if ($archived) {
                $records->setArchived($context, $id, 1, true);
            }
            $expected[] = ['id' => $id, 'name' => $name, 'active' => $status === 'active' && ! $archived, 'archived' => $archived];
        }
        $other = $this->tenant('Andere vereniging');
        $this->grant($this->manager, $other, [ProjectRecords::READ, ProjectRecords::MANAGE, ProjectRecords::MANAGE_TYPES]);
        $otherContext = $this->context($this->manager, $other);
        $otherType = $records->saveType($otherContext, ['name' => 'Kamp', 'app_ids' => []]);
        $records->create($otherContext, $this->payload($otherType, 'Verborgen project'));

        $reader = User::factory()->create();
        $this->grant($reader, $this->organisation, [ProjectRecords::READ]);
        $this->grant($reader, $other, [ProjectRecords::READ]);
        $options = app(ProjectLinkOptions::class);
        $this->assertSame($expected, $options->forLinks($this->context($reader, $this->organisation)));
        $this->assertSame(['Verborgen project'], array_column($options->forLinks($this->context($reader, $other)), 'name'));
    }

    public function test_project_link_options_require_current_kompas_read_access(): void
    {
        $user = User::factory()->create();
        $this->grant($user, $this->organisation, [ProjectRecords::MANAGE]);
        $this->expectException(HttpException::class);
        app(ProjectLinkOptions::class)->forLinks($this->context($user, $this->organisation));
    }

    public function test_project_detail_opens_memo_for_a_reader_of_both_apps_and_preserves_the_page_link_after_archiving(): void
    {
        $records = app(ProjectRecords::class);
        $context = $this->context($this->manager, $this->organisation);
        $type = $records->saveType($context, ['name' => 'Kamp', 'app_ids' => []]);
        $project = $records->create($context, $this->payload($type, 'Winterkamp'));
        $detail = $this->web().'/'.$project;
        $this->actingAs($this->manager)->get($detail)->assertInertia(fn (Assert $page) => $page->has('projectPanels', 0));
        if (! app(InstalledApps::class)->has('kampilo.notes')) {
            return;
        }

        $org = $this->organisation->id;
        $forMemo = ['organisation_id' => $org, 'app_id' => 'kampilo.notes', 'created_at' => now(), 'updated_at' => now()];
        DB::table('organisation_apps')->insert($forMemo + ['enabled' => true, 'version' => 1]);
        DB::table('organisation_entitlements')->insert($forMemo + ['status' => 'active', 'source' => 'test_fixture', 'valid_until' => now()->addDay()]);
        $this->get($detail)->assertInertia(fn (Assert $page) => $page->has('projectPanels', 0));

        $editor = User::factory()->create();
        $this->grant($editor, $this->organisation, [
            ProjectRecords::READ, 'notes.records.read', 'notes.records.create', 'notes.records.update',
            'notes.records.pages.edit', 'notes.records.pages.publish',
        ]);
        $reader = User::factory()->create();
        $this->grant($reader, $this->organisation, [ProjectRecords::READ, 'notes.records.read']);
        $memo = '/organisations/'.$org.'/notes';
        $pages = $memo.'/pages';
        $id = (string) Str::uuid();
        $this->actingAs($editor)->postJson($pages, [
            'action' => 'create', 'id' => $id, 'title' => 'Kampafspraken', 'projectId' => $project,
            'article' => RichTextDocument::fromPlainText('De slaapzalen zijn boven.', 'standard')->toEnvelope(),
        ])->assertOk()->assertJsonPath('version', 1);
        $this->actingAs($reader)->getJson($pages.'?id='.$id)->assertNotFound();
        $this->actingAs($editor)->postJson($pages, ['action' => 'publish', 'id' => $id], ['If-Match' => '"1"'])->assertOk();

        $panels = $this->actingAs($reader)->get($detail)->assertOk()->inertiaProps()['projectPanels'];
        $this->assertSame([['title' => 'Memo openen', 'href' => $memo.'/knowledge?project='.$project, 'items' => [], 'linkOnly' => true]], $panels);
        $this->get($panels[0]['href'])->assertInertia(fn (Assert $page) => $page->component('notes/index')->where('organisation.id', $org));
        $this->getJson($pages.'?id='.$id.'&q=Kampafspraken')->assertOk()
            ->assertJsonPath('projects.0.id', $project)->assertJsonPath('projects.0.active', true)
            ->assertJsonPath('items.0.projectId', $project)->assertJsonPath('page.projectId', $project)
            ->assertJsonPath('hits.0.projectId', $project)->assertJsonPath('page.title', 'Kampafspraken');
        $this->get($detail.'/apps')->assertInertia(fn (Assert $page) => $page->has('projectPanels', 0));

        $memoOnly = User::factory()->create();
        $this->grant($memoOnly, $this->organisation, ['notes.records.read']);
        $this->actingAs($memoOnly)->getJson($pages.'?id='.$id.'&q=Kampafspraken')->assertOk()
            ->assertJsonPath('page.title', 'Kampafspraken')->assertJsonMissingPath('projects')
            ->assertJsonMissingPath('page.projectId')->assertJsonMissingPath('items.0.projectId')
            ->assertJsonMissingPath('hits.0.projectId')->assertDontSee($project);
        $this->assertSame([], app(ProjectPanelRegistry::class)->forProject(
            $this->context($memoOnly, $this->organisation), $records->find($context, $project),
        ));
        $records->setArchived($context, $project, 1, true);
        $this->assertSame($panels, $this->actingAs($reader)->get($detail)->assertOk()->inertiaProps()['projectPanels']);
        $this->getJson($pages.'?id='.$id)->assertOk()->assertJsonPath('projects.0.archived', true)
            ->assertJsonPath('projects.0.active', false)->assertJsonPath('page.projectId', $project);
        $foreign = new ProjectRef($project, (string) Str::uuid(), 'Andere vereniging', false);
        $this->assertSame([], app(ProjectPanelRegistry::class)->forProject($this->context($reader, $this->organisation), $foreign));
        DB::table('organisation_apps')->where('organisation_id', $org)->where('app_id', 'kampilo.notes')->update(['enabled' => false]);
        $this->get($detail)->assertInertia(fn (Assert $page) => $page->has('projectPanels', 0));
    }

    public function test_api_uses_same_storage_and_rejects_stale_invalid_and_foreign_updates(): void
    {
        $records = app(ProjectRecords::class);
        $context = $this->context($this->manager, $this->organisation);
        $other = $this->tenant('Andere vereniging');
        $this->grant($this->manager, $other, [ProjectRecords::READ, ProjectRecords::MANAGE, ProjectRecords::MANAGE_TYPES]);
        $foreign = $records->saveType($this->context($this->manager, $other), ['name' => 'Andere soort', 'app_ids' => []]);
        $type = $records->saveType($context, ['name' => 'Kamp', 'app_ids' => []]);
        $base = '/api/v1'.$this->web();
        $this->withToken($this->token());
        $typeBase = $base.'/configuration/types';
        $typeResponse = $this->postJson($typeBase, ['name' => 'Proefsoort', 'app_ids' => ['kampilo.kitchen']])->assertCreated();
        $typeId = (string) $typeResponse->json('data.public_id');
        $this->getJson($typeBase)->assertOk()->assertJsonCount(2, 'types');
        $this->getJson($typeBase.'/'.$typeId)->assertOk()->assertJsonPath('data.name', 'Proefsoort');
        $this->withHeader('If-Match', '"1"')->patchJson($typeBase.'/'.$typeId, ['name' => 'Herziene proefsoort', 'app_ids' => []])->assertOk()
            ->assertJsonPath('data.version', 2);
        $this->getJson($base)->assertOk()->assertJsonCount(0, 'items');
        $this->postJson($base, $this->payload($foreign, 'Verboden'))->assertNotFound();
        $this->postJson($base, array_replace($this->payload($type, 'Datum'), ['ends_on' => '2027-07-14']))->assertUnprocessable();
        $response = $this->postJson($base, $this->payload($type, 'Eendaags'))->assertCreated()->assertHeader('ETag', '"1"');
        $id = (string) $response->json('data.public_id');
        $this->getJson($base.'/'.$id)->assertOk()->assertJsonPath('data.name', 'Eendaags');
        $this->withoutHeader('If-Match');
        $this->patchJson($base.'/'.$id.'/apps', ['app_ids' => []])->assertStatus(428);
        $this->withHeader('If-Match', '"1"')->patchJson($base.'/'.$id.'/apps', ['app_ids' => ['kampilo.hello']])->assertUnprocessable();
        $this->patchJson($base.'/'.$id.'/apps', ['app_ids' => ['kampilo.kitchen', 'kampilo.kitchen']])->assertUnprocessable();
        $this->patchJson($base.'/'.$id.'/apps', ['app_ids' => ['kampilo.accounting']])->assertOk()->assertHeader('ETag', '"2"');
        $this->patchJson($base.'/'.$id.'/apps', ['app_ids' => []])->assertConflict();
        $changes = $this->payload($type, 'Eendaags');
        unset($changes['submission_id']);
        $this->withHeader('If-Match', '"2"')->patchJson($base.'/'.$id, $changes + ['location' => 'Heuvelland'])->assertOk()->assertJsonPath('data.version', 3);
        $this->withHeader('If-Match', '"3"')->postJson($base.'/'.$id.'/archive', [])->assertOk()->assertJsonPath('data.archived', true);
        $this->withHeader('If-Match', '"4"')->postJson($base.'/'.$id.'/reactivate', [])->assertOk()->assertJsonPath('data.archived', false);
        $this->actingAs($this->manager)->get($this->web().'/'.$id.'/apps')->assertInertia(fn (Assert $page) => $page->where('project.app_ids', ['kampilo.accounting'])->where('project.starts_on', '2027-07-15')->where('project.ends_on', '2027-07-15'));
        $this->get($this->web($other).'/'.$id.'/apps')->assertNotFound();
    }

    public function test_read_only_and_revoked_memberships_cannot_change_apps(): void
    {
        $records = app(ProjectRecords::class);
        $context = $this->context($this->manager, $this->organisation);
        $type = $records->saveType($context, ['name' => 'Kamp', 'app_ids' => []]);
        $id = $records->create($context, $this->payload($type, 'Kamp'));
        $reader = User::factory()->create();
        $membership = $this->grant($reader, $this->organisation, [ProjectRecords::READ]);
        $this->actingAs($reader)->get($this->web().'/'.$id.'/apps')->assertInertia(fn (Assert $page) => $page->where('permissions.manage', false));
        $this->patch($this->web().'/'.$id.'/apps', ['app_ids' => ['kampilo.kitchen'], 'version' => 1])->assertForbidden();
        $membership->update(['status' => 'revoked']);
        $this->get($this->web().'/'.$id.'/apps')->assertNotFound();
        $this->assertDatabaseHas('projects', ['public_id' => $id, 'version' => 1]);
    }

    /** @return array{string,string,array<string,string>} */
    private function crewProject(): array
    {
        $role = DB::table('membership_roles')->where('organisation_id', $this->organisation->id)->value('role_id');
        foreach (['projects.crew.read', 'projects.crew.manage', 'core.contacts.lookup'] as $permission) {
            DB::table('role_permissions')->insert(['organisation_id' => $this->organisation->id, 'role_id' => $role, 'permission' => $permission]);
        }
        $this->actingAs($this->manager);
        $records = app(ProjectRecords::class);
        $context = $this->context($this->manager, $this->organisation);
        $type = $records->saveType($context, ['name' => 'Proef', 'app_ids' => []]);
        $input = ['name' => 'Fictieve zomerweek', 'type_id' => $type, 'status' => 'concept', 'starts_on' => '2027-07-17', 'ends_on' => '2027-07-30'];
        $id = $records->create($context, $input + ['submission_id' => (string) Str::uuid()]);

        return [$this->web().'/'.$id, $id, $input];
    }

    private function person(string $name, ?Organisation $tenant = null): string
    {
        $org = ($tenant ?? $this->organisation)->id;
        $id = (string) Str::uuid7();
        $key = DB::table('contacts')->insertGetId([
            'organisation_id' => $org, 'public_id' => $id, 'first_name' => $name, 'last_name' => 'Voorbeeld',
            'locale' => 'nl', 'version' => 1, 'created_at' => now(), 'updated_at' => now(),
        ]);
        app(\App\Contacts\CatalogProfiles::class)->initializePerson($org, $key);

        return $id;
    }

    public function test_crew_preview_requires_a_decision_on_different_names_and_hides_foreign_contacts(): void
    {
        [$url] = $this->crewProject();
        $id = $this->person('Finn');
        $this->person('Finn');
        $foreign = $this->person('Afgeschermd', $this->tenant('Andere proefvereniging'));
        $rows = [['contactId' => $id, 'name' => 'Noor Voorbeeld'], ['name' => 'Finn Voorbeeld'], ['contactId' => $foreign]];
        $this->postJson($url.'/crew/preview', ['rows' => $rows, 'apps' => []])->assertOk()
            ->assertJsonPath('rows.0.status', 'conflict')->assertJsonPath('rows.0.name', 'Finn Voorbeeld')
            ->assertJsonPath('rows.0.sourceName', 'Noor Voorbeeld')
            ->assertJsonPath('rows.1.status', 'invalid')->assertJsonCount(2, 'rows.1.matches')
            ->assertJsonPath('rows.2.contactId', null)->assertJsonPath('rows.2.status', 'invalid')
            ->assertDontSee('Afgeschermd')->assertDontSee($foreign);
        $this->assertDatabaseCount('project_crew', 0);
    }

    public function test_crew_rechecks_source_rows_at_commit_after_a_rename_and_on_retry(): void
    {
        [$url] = $this->crewProject();
        $id = $this->person('Noor');
        $rows = [['contactId' => $id, 'name' => 'Noor Voorbeeld']];
        $this->postJson($url.'/crew/preview', ['rows' => $rows, 'apps' => []])->assertOk()->assertJsonPath('rows.0.status', 'new');
        DB::table('contacts')->where('public_id', $id)->update(['first_name' => 'Nora']);
        $post = ['contacts' => [$id], 'apps' => [], 'rows' => $rows];
        $this->postJson($url.'/crew/participants', $post)->assertUnprocessable();
        $this->assertDatabaseCount('project_crew', 0);
        $this->postJson($url.'/crew/preview', ['rows' => $rows, 'apps' => []])->assertOk()->assertJsonPath('rows.0.status', 'conflict');
        $post['rows'][0]['name'] = 'Nora Voorbeeld';
        $this->postJson($url.'/crew/participants', array_replace($post, ['contacts' => [$this->person('Ander')]]))->assertUnprocessable();
        $this->postJson($url.'/crew/participants', $post)->assertOk()->assertJsonPath('added', 1);
        $this->postJson($url.'/crew/participants', $post)->assertOk()->assertJsonPath('added', 0);
        $this->assertDatabaseCount('project_crew', 1);
    }

    /** @return array{string,string,array<string,string>,string} */
    private function scheduledCrew(): array
    {
        [$url, $project, $input] = $this->crewProject();
        $ids = [$this->person('Noor'), $this->person('Amélie'), $this->person('Lotte')];
        $this->postJson($url.'/crew/participants', ['contacts' => $ids, 'apps' => []])->assertNoContent();
        $participants = DB::table('project_crew')->where('project_id', $project)->pluck('public_id', 'contact_id');
        foreach ([['2027-07-20', '2027-07-20'], [null, '2027-07-21']] as $i => [$start, $end]) {
            $this->patchJson($url.'/crew/participants/'.$participants[$ids[$i]].'/period', ['startsOn' => $start, 'endsOn' => $end, 'version' => 1])->assertNoContent();
        }

        return [$url, $project, $input, $participants[$ids[0]]];
    }

    public function test_crew_checks_both_project_boundaries_before_writing_and_keeps_fixed_dates(): void
    {
        [$url, $project, $input, $noor] = $this->scheduledCrew();
        foreach (['starts_on' => '2027-07-21', 'ends_on' => '2027-07-19'] as $field => $date) {
            $this->patchJson($url, array_replace($input, [$field => $date, 'version' => 1]))
                ->assertUnprocessable()->assertJsonValidationErrors($field)->assertSee('Noor Voorbeeld');
        }
        $this->assertDatabaseHas('projects', ['public_id' => $project, 'version' => 1, 'starts_on' => '2027-07-17', 'ends_on' => '2027-07-30']);
        $this->assertDatabaseHas('project_crew', ['public_id' => $noor, 'starts_on' => '2027-07-20', 'ends_on' => '2027-07-20']);
        $this->patchJson($url, array_replace($input, ['starts_on' => '2027-07-20', 'ends_on' => '2027-07-21', 'version' => 1]))->assertRedirect();
    }

    public function test_preview_distinguishes_archived_from_active_and_restores_the_original_participant(): void
    {
        [0 => $url, 1 => $project, 3 => $person] = $this->scheduledCrew();
        $contact = DB::table('project_crew')->where('public_id', $person)->value('contact_id');
        $input = ['rows' => [['contactId' => $contact], ['contactId' => $contact]], 'apps' => []];
        $archive = $url.'/crew/participants/'.$person.'/archive';
        $this->patchJson($archive, ['archived' => true, 'version' => 2])->assertNoContent();
        $this->postJson($url.'/crew/preview', $input)->assertOk()
            ->assertJsonPath('rows.0.status', 'archived')->assertJsonPath('rows.0.archive.id', $person)
            ->assertJsonPath('rows.0.archive.version', 3)->assertJsonPath('rows.0.archive.startsOn', '2027-07-20')
            ->assertJsonPath('rows.0.archive.endsOn', '2027-07-20')->assertJsonPath('rows.1.status', 'duplicate')
            ->assertJsonMissingPath('rows.1.archive');
        $this->patchJson($archive, ['archived' => false, 'version' => 2])->assertConflict();
        $this->patchJson($archive, ['archived' => false, 'version' => 3])->assertNoContent();
        $this->postJson($url.'/crew/preview', $input)->assertOk()
            ->assertJsonPath('rows.0.status', 'existing')->assertJsonMissingPath('rows.0.archive');
        $this->assertSame(1, DB::table('project_crew')->where('project_id', $project)->where('contact_id', $contact)
            ->whereNull('archived_at')->where('starts_on', '2027-07-20')->count());
    }

    public function test_crew_restore_cannot_revive_a_period_outside_the_changed_project(): void
    {
        [$url, $project, $input, $noor] = $this->scheduledCrew();
        $archive = $url.'/crew/participants/'.$noor.'/archive';
        $this->patchJson($archive, ['archived' => true, 'version' => 2])->assertNoContent();
        $this->patchJson($url, array_replace($input, ['starts_on' => '2027-07-21', 'version' => 1]))->assertRedirect();
        $this->patchJson($archive, ['archived' => false, 'version' => 3])->assertUnprocessable();
        $this->assertNotNull(DB::table('project_crew')->where('public_id', $noor)->value('archived_at'));
        $this->patchJson($url, $input + ['version' => 2])->assertRedirect();
        $this->patchJson($archive, ['archived' => false, 'version' => 3])->assertNoContent();
        $this->assertDatabaseHas('project_crew', ['public_id' => $noor, 'version' => 4, 'archived_at' => null, 'starts_on' => '2027-07-20']);
    }

    public function test_crew_links_available_people_in_the_current_organisation_only_with_contact_view_access(): void
    {
        [$url] = $this->scheduledCrew();
        $this->get($url.'/crew')->assertInertia(fn (Assert $page) => $page->missing('items.0.contactHref'));
        $role = DB::table('membership_roles')->where('organisation_id', $this->organisation->id)->value('role_id');
        DB::table('role_permissions')->insert(['organisation_id' => $this->organisation->id, 'role_id' => $role, 'permission' => 'core.contacts.view']);
        $this->get($url.'/crew')->assertInertia(fn (Assert $page) => $page->where('items', fn ($items) => collect($items)->count() === 3
            && collect($items)->every(fn ($person) => $person['contactHref'] === '/organisations/'.$this->organisation->id.'/contacts/'.$person['contactId'])));
    }

    public function test_crew_day_counts_follow_open_ends_and_preserve_project_total(): void
    {
        [$url] = $this->scheduledCrew();
        foreach ([19 => 2, 20 => 3, 21 => 2, 22 => 1] as $day => $count) {
            $this->get($url.'/crew?date=2027-07-'.$day)->assertInertia(fn (Assert $page) => $page
                ->where('total', 3)->has('items', $count)->where('plannedTotal', $count));
        }
    }

    public function test_period_check_is_read_only_scoped_and_hides_names_without_crew_access(): void
    {
        [$url, $project, $input] = $this->scheduledCrew();
        $check = $url.'/period-check';
        $dates = ['starts_on' => '2027-07-21', 'ends_on' => '2027-07-30'];
        $this->postJson($check, $dates)->assertOk()->assertJsonPath('canRead', true)->assertSee('Noor Voorbeeld');
        $this->postJson($check, ['starts_on' => '2027-07-20', 'ends_on' => '2027-07-21'])
            ->assertOk()->assertJsonMissingPath('errors.starts_on')->assertJsonMissingPath('errors.ends_on');
        $manager = User::factory()->create();
        $this->grant($manager, $this->organisation, [ProjectRecords::READ, ProjectRecords::MANAGE]);
        $this->actingAs($manager)->postJson($check, $dates)->assertOk()->assertJsonPath('canRead', false)
            ->assertJsonStructure(['errors' => ['starts_on']])->assertDontSee('Noor');
        $this->patchJson($url, $dates + $input + ['version' => 1])->assertUnprocessable()->assertDontSee('Noor');
        $reader = User::factory()->create();
        $this->grant($reader, $this->organisation, [ProjectRecords::READ]);
        $this->actingAs($reader)->postJson($check, $dates)->assertForbidden()->assertDontSee('Noor');
        $this->assertDatabaseHas('projects', ['public_id' => $project, 'version' => 1, 'starts_on' => '2027-07-17']);
    }

    public function test_crew_rejects_a_second_period_change_with_a_stale_version(): void
    {
        [$url, $project] = $this->scheduledCrew();
        $id = DB::table('project_crew')->where('project_id', $project)->whereNull('ends_on')->value('public_id');
        $period = $url.'/crew/participants/'.$id.'/period';
        $this->patchJson($period, ['startsOn' => '2027-07-22', 'endsOn' => null, 'version' => 1])->assertNoContent();
        $this->patchJson($period, ['startsOn' => '2027-07-23', 'endsOn' => '2027-07-24', 'version' => 1])->assertConflict();
        $this->assertDatabaseHas('project_crew', ['public_id' => $id, 'version' => 2, 'starts_on' => '2027-07-22', 'ends_on' => null]);
    }

    public function test_crew_corrections_and_overlapping_lists_keep_one_participant_per_person(): void
    {
        [$url] = $this->crewProject();
        $rows = [];
        for ($i = 1; $i <= 100; $i++) {
            $rows[] = ['line' => $i + 1, 'contactId' => $this->person('Persoon'.$i), 'name' => 'Persoon'.$i.' Voorbeeld'];
        }
        $mixed = [$rows[0], $rows[1], $rows[2], ['line' => 5, 'contactId' => $rows[0]['contactId']],
            ['line' => 6, 'contactId' => $rows[1]['contactId']], ['line' => 7, 'name' => 'Onbekend'], ['line' => 9, 'contactId' => 'onjuist']];
        $this->postJson($url.'/crew/preview', ['rows' => $mixed, 'apps' => []])->assertOk()
            ->assertJsonPath('rows.5.status', 'invalid')->assertJsonPath('rows.6.status', 'invalid')->assertJsonPath('rows.6.line', 9);
        foreach ([[array_slice($mixed, 0, 5), 3, 2, 0], [$rows, 97, 0, 3]] as [$batch, $new, $duplicates, $existing]) {
            $data = ['rows' => $batch, 'apps' => []];
            $preview = $this->postJson($url.'/crew/preview', $data)->assertOk()->json('rows');
            $counts = array_count_values(array_column($preview, 'status'));
            $this->assertSame($new, $counts['new'] ?? 0);
            $this->assertSame($duplicates, $counts['duplicate'] ?? 0);
            $this->assertSame($existing, $counts['existing'] ?? 0);
            $data['contacts'] = array_column($batch, 'contactId');
            $this->postJson($url.'/crew/participants', $data)->assertOk()->assertJsonPath('added', $new);
            $this->postJson($url.'/crew/participants', $data)->assertOk()->assertJsonPath('added', 0);
        }
        $this->assertDatabaseCount('project_crew', 100);
        $seen = [];
        $cursor = null;
        for ($page = 1; $page <= 4; $page++) {
            $props = $this->get($url.'/crew'.($cursor ? '?after='.$cursor : ''))->assertOk()->inertiaProps();
            $this->assertSame(100, $props['total']);
            $this->assertCount(25, $props['items']);
            $seen = array_merge($seen, array_column($props['items'], 'contactId'));
            $cursor = $props['next'];
        }
        $this->assertNull($cursor);
        $this->assertEqualsCanonicalizing(array_column($rows, 'contactId'), $seen);
    }

    private function tenant(string $name): Organisation
    {
        $tenant = Organisation::query()->create(['name' => $name]);
        DB::table('organisation_apps')->insert(['organisation_id' => $tenant->id, 'app_id' => ProjectRecords::APP, 'enabled' => true, 'version' => 1, 'created_at' => now(), 'updated_at' => now()]);
        DB::table('organisation_entitlements')->insert(['organisation_id' => $tenant->id, 'app_id' => ProjectRecords::APP, 'status' => 'active', 'source' => 'test_fixture', 'valid_until' => now()->addDay(), 'created_at' => now(), 'updated_at' => now()]);

        return $tenant;
    }

    /** @param list<string> $permissions */
    private function grant(User $user, Organisation $tenant, array $permissions): Membership
    {
        $member = Membership::query()->create(['organisation_id' => $tenant->id, 'user_id' => $user->id, 'status' => 'active']);
        $role = OrganisationRole::query()->create(['organisation_id' => $tenant->id, 'name' => 'Proef '.Str::uuid()]);
        DB::table('membership_roles')->insert(['organisation_id' => $tenant->id, 'membership_id' => $member->id, 'role_id' => $role->id]);
        foreach ($permissions as $permission) {
            DB::table('role_permissions')->insert(['organisation_id' => $tenant->id, 'role_id' => $role->id, 'permission' => $permission]);
        }

        return $member;
    }

    private function context(User $user, Organisation $tenant): ExecutionContext
    {
        return new ExecutionContext($user->id, $tenant->id, (string) Str::uuid());
    }

    /** @return array<string,string> */
    private function payload(string $type, string $name): array
    {
        return ['name' => $name, 'type_id' => $type, 'status' => 'active', 'starts_on' => '2027-07-15', 'ends_on' => '2027-07-15', 'submission_id' => (string) Str::uuid()];
    }

    private function web(?Organisation $tenant = null): string
    {
        return '/organisations/'.($tenant ?? $this->organisation)->id.'/projects';
    }

    private function token(): string
    {
        $this->manager->refresh();
        $permissions = [ProjectRecords::READ, ProjectRecords::MANAGE, ProjectRecords::MANAGE_TYPES];
        $client = (string) Str::uuid();
        $tenant = $this->organisation->id;
        DB::table('api_clients')->insert(['id' => $client, 'organisation_id' => $tenant, 'user_id' => $this->manager->id, 'name' => 'Projectproef', 'status' => 'active', 'account_auth_version' => $this->manager->api_auth_version, 'permissions' => json_encode($permissions, JSON_THROW_ON_ERROR), 'expires_at' => now()->addHour(), 'created_at' => now(), 'updated_at' => now()]);
        $plain = Str::random(40);
        $token = (new CoreAccessToken)->forceFill(['tokenable_type' => $this->manager->getMorphClass(), 'tokenable_id' => $this->manager->id, 'name' => 'Projectproef', 'token' => hash('sha256', $plain), 'abilities' => $permissions, 'expires_at' => now()->addHour(), 'organisation_id' => $tenant, 'api_client_id' => $client]);
        $token->save();

        return $token->id.'|'.$plain;
    }
}

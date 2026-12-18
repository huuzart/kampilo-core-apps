<?php

namespace Tests\Kitchen\Feature;

use App\Apps\OrganisationProjectAppAccess;
use App\Contacts\CatalogProfiles;
use App\Models\CoreAccessToken;
use App\Models\Membership;
use App\Models\Organisation;
use App\Models\OrganisationRole;
use App\Models\User;
use App\Security\CentralPermissionRegistry;
use App\Security\PrivilegedMfa;
use Carbon\CarbonImmutable;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Inertia\Testing\AssertableInertia as Assert;
use Kampilo\Contracts\ExecutionContext;
use Kampilo\Contracts\ProjectAppRegistry;
use Kampilo\Kitchen\DietDetails;
use Kampilo\Kitchen\KitchenAccess;
use Kampilo\Kitchen\Meal;
use Kampilo\Projects\CrewAccess;
use Kampilo\Projects\ProjectRecords;
use Kampilo\Projects\ProjectRoles;
use PragmaRX\Google2FA\Google2FA;
use Tests\TestCase;

final class KitchenTest extends TestCase
{
    use RefreshDatabase;

    private Organisation $tenant;

    private User $admin;

    private User $viewer;

    private string $project;

    private string $member;

    private string $viewerMember;

    /** @var list<string> */
    private array $permissions;

    protected function setUp(): void
    {
        parent::setUp();
        $this->withoutVite();
        $this->permissions = ['core.permissions.manage', 'core.contacts.create', 'core.contacts.edit', 'core.contacts.lookup', 'core.contacts.view', 'core.notifications.read',
            ProjectRecords::READ, ProjectRecords::MANAGE, ProjectRecords::MANAGE_TYPES, CrewAccess::READ, CrewAccess::MANAGE, 'core.groups.view', KitchenAccess::ROLES, KitchenAccess::DELEGATE, KitchenAccess::CONTACT_READ,
            KitchenAccess::CONTACT_WRITE, KitchenAccess::SUBSTANCES, KitchenAccess::RETENTION, KitchenAccess::RECIPES];
        $this->travelTo(CarbonImmutable::parse('2027-07-01T10:00:00Z'));
        $this->tenant = Organisation::query()->create(['name' => 'Vereniging keukenproef']);
        $this->admin = User::factory()->create(['two_factor_secret' => encrypt((new Google2FA)->generateSecretKey()), 'two_factor_confirmed_at' => now()]);
        $this->viewer = User::factory()->create();
        $this->member = $this->member($this->admin);
        $this->viewerMember = $this->member($this->viewer);
        $this->group($this->admin, $this->permissions);
        foreach ([ProjectRecords::APP, KitchenAccess::APP] as $id) {
            DB::table('organisation_apps')->insert(['organisation_id' => $this->tenant->id, 'app_id' => $id, 'enabled' => true, 'version' => 1, 'created_at' => now(), 'updated_at' => now()]);
            DB::table('organisation_entitlements')->insert(['organisation_id' => $this->tenant->id, 'app_id' => $id, 'status' => 'active', 'source' => 'test_fixture', 'valid_until' => now()->addYears(4), 'created_at' => now(), 'updated_at' => now()]);
        }
        foreach ([$this->member, $this->viewerMember] as $member) {
            app(OrganisationProjectAppAccess::class)->set($this->ctx($this->admin), KitchenAccess::APP, 'user', $member, true, 0);
        }
        $records = app(ProjectRecords::class);
        $type = $records->saveType($this->ctx($this->admin), ['name' => 'Kamp', 'app_ids' => [KitchenAccess::APP]]);
        $this->project = $records->create($this->ctx($this->admin), ['name' => 'Zomerkamp', 'type_id' => $type, 'starts_on' => '2027-07-12', 'ends_on' => '2027-07-12',
            'status' => 'active', 'submission_id' => (string) Str::uuid()]);
        $this->grant('needs-editor', 'user', $this->member);
        $this->grant('viewer', 'user', $this->viewerMember);
        foreach (['counter', 'named-reporter', 'archive-reader', 'roster-editor', 'menu-planner'] as $role) {
            $group = $this->group($this->admin, []);
            app(OrganisationProjectAppAccess::class)->set($this->ctx($this->admin), KitchenAccess::APP, 'group', $group, true, 0);
            $this->grant($role, 'group', $group);
        }
    }

    public function test_ordinary_app_access_from_selection_to_navigation_and_live_server_gates(): void
    {
        $base = '/organisations/'.$this->tenant->id;
        $settings = $base.'/settings/app-access';
        $ordinary = User::factory()->create();
        $subject = $this->member($ordinary);
        $definition = app(CentralPermissionRegistry::class);
        $this->assertNotNull($definition->definition(ProjectRecords::READ));
        $this->assertNotNull($definition->definition(KitchenAccess::OPEN));
        $this->assertVisibleApps($ordinary, $base, []);
        $this->get($base.'/projects')->assertForbidden();
        $this->get($base.'/kitchen')->assertForbidden();

        $this->actingAs($this->admin)->withSession([PrivilegedMfa::SESSION_KEY => [
            'user_id' => $this->admin->id,
            'configuration' => app(PrivilegedMfa::class)->configuration($this->admin),
            'verified_at' => now()->subMinutes(16)->timestamp,
        ]]);
        $this->get($settings)->assertInertia(fn (Assert $page) => $page->has('apps', 2));
        $return = $settings.'?app='.ProjectRecords::APP.'&kind=user&subject='.$subject;
        $afterMfa = $return.'&change=grant';
        $challenge = route('core.mfa.show', ['return_to' => $afterMfa], false);
        $payload = ['app' => ProjectRecords::APP, 'kind' => 'user', 'subject' => $subject, 'enabled' => true, 'version' => 0];
        $this->put($settings, $payload)->assertStatus(303)->assertRedirect($challenge);
        $this->get($challenge)->assertInertia(fn (Assert $page) => $page->where('returnPath', $afterMfa));
        $this->assertDatabaseMissing('organisation_app_access', ['organisation_id' => $this->tenant->id, 'app_id' => ProjectRecords::APP, 'subject_id' => $subject]);

        $session = session()->getId();
        $otp = new Google2FA;
        $code = $otp->getCurrentOtp(decrypt($this->admin->two_factor_secret));
        $invalid = $code === '000000' ? '000001' : '000000';
        $this->withCookie(config('session.cookie'), $session)->postJson('/settings/mfa/confirm', ['code' => $invalid])->assertUnprocessable();
        $this->assertDatabaseMissing('organisation_app_access', ['organisation_id' => $this->tenant->id, 'app_id' => ProjectRecords::APP, 'subject_id' => $subject]);
        $this->withCookie(config('session.cookie'), $session)->post('/settings/mfa/confirm', ['code' => $code])->assertRedirect($afterMfa);
        $this->withCookie(config('session.cookie'), session()->getId());
        $this->get($afterMfa)->assertInertia(fn (Assert $page) => $page->where('focusedSubject', $subject)->where('accessStatus', 'confirm')->where('items.0.enabled', false));
        $this->assertDatabaseMissing('organisation_app_access', ['organisation_id' => $this->tenant->id, 'app_id' => ProjectRecords::APP, 'subject_id' => $subject]);

        DB::table('delegation_limits')->insert(['organisation_id' => $this->tenant->id, 'user_id' => $this->admin->id, 'permission' => ProjectRecords::READ]);
        $this->put($settings, $payload)->assertRedirect($return);
        $this->get($return)->assertInertia(fn (Assert $page) => $page->where('accessStatus', 'granted')->where('items.0.enabled', true)->where('openingStatus', 'allowed'));
        $this->put($settings, $payload)->assertConflict();
        $this->put($settings, [...$payload, 'app' => KitchenAccess::APP])->assertRedirect();
        $this->grant('viewer', 'user', $subject);

        $this->assertVisibleApps($ordinary, $base, [ProjectRecords::APP, KitchenAccess::APP]);
        $this->get($base.'/projects')->assertOk();
        $this->get($base.'/projects/'.$this->project)->assertOk();
        $this->get($base.'/projects/'.$this->project.'/edit')->assertForbidden();
        $this->get($base.'/kitchen')->assertRedirect($base.'/kitchen/projects');
        $this->get($base.'/kitchen/projects')->assertInertia(fn (Assert $page) => $page->where('projects.items.0.id', $this->project));
        $this->get($base.'/kitchen/reports/servings/'.$this->project.'?date=2027-07-12&time=dinner')->assertOk();

        $definitions = DB::table('permission_definitions')->where('permission_key', KitchenAccess::OPEN);
        $registered = $definitions->first();
        $this->assertNotNull($registered);
        $definitions->delete();
        $this->assertVisibleApps($ordinary, $base, [ProjectRecords::APP]);
        $this->get($base.'/kitchen')->assertForbidden();
        DB::table('permission_definitions')->insert((array) $registered);

        $group = $this->group($ordinary, []);
        $role = DB::table('organisation_roles')->where('organisation_id', $this->tenant->id)->where('public_id', $group)->value('id');
        DB::table('role_permissions')->insert(['organisation_id' => $this->tenant->id, 'role_id' => $role, 'permission' => KitchenAccess::OPEN, 'effect' => 'DENY']);
        $this->assertVisibleApps($ordinary, $base, [ProjectRecords::APP]);
        $this->get($base.'/kitchen')->assertForbidden();
        DB::table('role_permissions')->insert(['organisation_id' => $this->tenant->id, 'role_id' => $role, 'permission' => ProjectRecords::READ, 'effect' => 'DENY']);
        $this->assertVisibleApps($ordinary, $base, []);
        $this->get($base.'/projects')->assertForbidden();

        DB::table('role_permissions')->where('organisation_id', $this->tenant->id)->where('role_id', $role)->whereIn('permission', [KitchenAccess::OPEN, ProjectRecords::READ])->delete();
        DB::table('organisation_apps')->where('organisation_id', $this->tenant->id)->where('app_id', ProjectRecords::APP)->update(['enabled' => false]);
        $this->assertVisibleApps($ordinary, $base, []);
        $this->get($base.'/projects')->assertForbidden();
        $this->get($base.'/kitchen')->assertForbidden();
    }

    /** @param list<string> $expected */
    private function assertVisibleApps(User $actor, string $base, array $expected): void
    {
        sort($expected);
        $match = fn ($apps): bool => collect($apps)->pluck('id')->sort()->values()->all() === $expected;
        $links = fn ($navigation): bool => collect($navigation)->where('kind', 'app')->pluck('appId')->sort()->values()->all() === $expected;
        $this->actingAs($actor)->get($base)->assertInertia(fn (Assert $page) => $page->component('workspace')->where('navigation', $links));
        $this->get($base.'/app-launcher')->assertInertia(fn (Assert $page) => $page->where('apps', $match)->where('navigation', $links));
    }

    public function test_org_project_role_changes_update_the_same_assignment_and_keep_counts_scoped(): void
    {
        $base = '/organisations/'.$this->tenant->id;
        $roleBase = $base.'/settings/project-roles/kitchen';
        $this->assertDatabaseHas('project_role_definitions', [
            'organisation_id' => $this->tenant->id, 'app_id' => KitchenAccess::APP, 'role_key' => 'viewer', 'name' => 'Menulezer',
        ]);
        $api = $this->api();
        $records = app(ProjectRecords::class);
        $type = $records->saveType($this->ctx($this->admin), ['name' => 'Twee kampen', 'app_ids' => [KitchenAccess::APP]]);
        $makeProject = fn (string $name): string => $records->create($this->ctx($this->admin), [
            'name' => $name, 'type_id' => $type, 'starts_on' => '2027-07-12', 'ends_on' => '2027-07-13',
            'status' => 'active', 'submission_id' => (string) Str::uuid(),
        ]);
        $camp = $makeProject('Kamp A');
        $other = $makeProject('Kamp B');
        $cook = User::factory()->create();
        $subject = $this->member($cook);
        $group = $this->group($cook, [ProjectRecords::READ]);
        app(OrganisationProjectAppAccess::class)->set($this->ctx($this->admin), KitchenAccess::APP, 'user', $subject, true, 0);

        $this->actingAs($cook)->get($base.'/projects/'.$camp)->assertInertia(fn (Assert $page) => $page
            ->where('appWorkspace.projectAccessHelp.0.app', 'Proviand')->where('appWorkspace.projectAccessHelp.0.assignmentUrl', null));
        $this->get($base.'/kitchen/projects')->assertInertia(fn (Assert $page) => $page
            ->has('projects.items', 0)->where('empty.reason', 'role')->where('empty.assignmentUrl', null));
        $this->get($base.'/kitchen/projects/'.$camp)->assertForbidden();
        $this->get($roleBase)->assertForbidden();
        DB::table('organisation_apps')->where('organisation_id', $this->tenant->id)->where('app_id', KitchenAccess::APP)->update(['enabled' => false]);
        $this->get($base.'/projects/'.$camp)->assertInertia(fn (Assert $page) => $page->has('appWorkspace.projectAccessHelp', 0));
        DB::table('organisation_apps')->where('organisation_id', $this->tenant->id)->where('app_id', KitchenAccess::APP)->update(['enabled' => true]);
        $this->actingAs($this->admin)->get($base.'/projects/'.$camp)->assertInertia(fn (Assert $page) => $page
            ->where('appWorkspace.projectAccessHelp.0.assignmentUrl', $base.'/kitchen/configuration/project-roles/'.$camp));

        $input = ['label' => 'Kookploeg', 'actions' => [KitchenAccess::TOTALS, KitchenAccess::COUNTS], 'version' => 0];
        $challenge = route('core.mfa.show', ['return_to' => $roleBase], false);
        $this->from($roleBase)->post($roleBase, $input)->assertStatus(303)->assertRedirect($challenge);
        $this->get($challenge)->assertInertia(fn (Assert $page) => $page->where('returnPath', $roleBase)->where('projectRoleMfa', null));
        $this->get($roleBase)->assertInertia(fn (Assert $page) => $page
            ->where('projectRoleMfa.input', $input)->where('projectRoleMfa.verified', false));
        $this->assertDatabaseMissing('project_role_definitions', ['name' => 'Kookploeg']);
        $adminMfa = [PrivilegedMfa::SESSION_KEY => [
            'user_id' => $this->admin->id, 'configuration' => app(PrivilegedMfa::class)->configuration($this->admin),
            'verified_at' => now()->timestamp,
        ]];
        $this->withSession($adminMfa)->post($roleBase, $input)->assertRedirect();
        $key = DB::table('project_role_definitions')->where('organisation_id', $this->tenant->id)->where('name', 'Kookploeg')->value('role_key');
        $this->assertIsString($key);
        $this->postJson($roleBase, ['label' => 'Geen appbeheer', 'actions' => [KitchenAccess::DELEGATE], 'version' => 0])->assertForbidden();
        $assign = $base.'/kitchen/configuration/project-roles/'.$camp;
        $this->put($assign, ['kind' => 'user', 'subject' => $subject, 'role' => $key, 'version' => 0])->assertRedirect();
        $assignment = ['organisation_id' => $this->tenant->id, 'project_id' => $camp, 'subject_id' => $subject, 'role_key' => $key, 'version' => 1];
        $this->assertDatabaseHas('project_role_assignments', $assignment);
        $this->get($base.'/projects/'.$camp.'/team')->assertInertia(fn (Assert $page) => $page
            ->where('assignments.0.subjectId', $subject)->where('assignments.0.roleLabel', 'Kookploeg')
            ->where('roleManagement.0.href', $roleBase));

        $this->actingAs($cook)->get($base.'/kitchen/projects/'.$camp)->assertRedirect($base.'/kitchen/projects/'.$camp.'/day');
        $this->get($base.'/kitchen/projects/'.$other)->assertForbidden();
        $token = $this->token($cook, [KitchenAccess::OPEN, KitchenAccess::TOTALS, KitchenAccess::COUNTS, KitchenAccess::REPORT_NAMES, KitchenAccess::NAMES]);
        $diners = $api.'/projects/'.$camp.'/diners';
        $this->putJson($diners.'/count', ['ordinary' => 24, 'version' => 0], $token)->assertNoContent();
        $this->putJson($diners.'/count', ['date' => '2027-07-12', 'time' => 'dinner', 'ordinary' => 31, 'version' => 0], $token)->assertNoContent();
        $this->putJson($api.'/projects/'.$other.'/diners/count', ['ordinary' => 99, 'version' => 0], $token)->assertForbidden();
        $report = $api.'/reports/servings/'.$camp;
        foreach ([
            ['?date=2027-07-12&time=dinner', 31], ['?date=2027-07-12&time=dinner', 31],
            ['?date=2027-07-12&time=lunch', 24], ['?date=2027-07-13&time=dinner', 24],
        ] as [$query, $total]) {
            $this->getJson($report.$query, $token)->assertOk()->assertJsonPath('counts.total', $total)->assertJsonPath('people', null);
        }
        $this->getJson($api.'/reports/dietary-needs/'.$camp.'?date=2027-07-12&time=dinner', $token)->assertForbidden();

        $roleReturn = $roleBase.'?role='.$key;
        $editChallenge = route('core.mfa.show', ['return_to' => $roleReturn], false);
        $rename = [...$input, 'label' => 'Kampkeuken', 'version' => 1];
        $expired = $adminMfa;
        $expired[PrivilegedMfa::SESSION_KEY]['verified_at'] = now()->subMinutes(16)->timestamp;
        $this->actingAs($this->admin)->withSession($expired)->put($roleBase.'/'.$key, $rename)->assertStatus(303)->assertRedirect($editChallenge);
        $this->get($editChallenge)->assertInertia(fn (Assert $page) => $page->where('returnPath', $roleReturn));
        $this->get($roleBase)->assertInertia(fn (Assert $page) => $page->where('projectRoleMfa', null));
        $this->get($roleReturn)->assertInertia(fn (Assert $page) => $page
            ->where('selected', $key)->where('projectRoleMfa.input', $rename)->where('projectRoleMfa.verified', false));
        $this->assertDatabaseMissing('project_role_definitions', ['name' => 'Kampkeuken']);
        $this->withSession($adminMfa)->put($roleBase.'/'.$key, $rename)->assertRedirect($roleReturn);
        $this->assertDatabaseHas('project_role_assignments', $assignment);
        $this->get($base.'/projects/'.$camp.'/team')->assertInertia(fn (Assert $page) => $page->where('assignments.0.roleLabel', 'Kampkeuken'));
        $this->put($roleBase.'/'.$key, ['label' => 'Kampkeuken', 'actions' => [KitchenAccess::TOTALS], 'version' => 2])->assertRedirect();
        $this->assertDatabaseHas('project_role_assignments', $assignment);
        $this->actingAs($cook)->get($base.'/kitchen/projects/'.$camp.'/day?date=2027-07-12')
            ->assertInertia(fn (Assert $page) => $page->where('canCount', false)->where('rows.4.counts.total', 31)->missing('people'));
        $this->putJson($diners.'/count', ['ordinary' => 99, 'version' => 1], $token)->assertForbidden();

        $different = Organisation::query()->create(['name' => 'Andere testvereniging']);
        $this->get('/organisations/'.$different->id.'/settings/project-roles/kitchen?role='.$key)->assertNotFound();
        $role = DB::table('organisation_roles')->where('organisation_id', $this->tenant->id)->where('public_id', $group)->value('id');
        DB::table('role_permissions')->insert(['organisation_id' => $this->tenant->id, 'role_id' => $role, 'permission' => KitchenAccess::TOTALS, 'effect' => 'DENY']);
        $this->get($base.'/kitchen/projects/'.$camp)->assertForbidden();
        $this->getJson($report.'?date=2027-07-12&time=dinner', $token)->assertForbidden();
    }

    public function test_role_definitions_api_lists_and_saves_with_current_mfa(): void
    {
        $base = '/api/v1/organisations/'.$this->tenant->id.'/settings/project-roles/kitchen';
        $token = $this->adminToken();
        $this->getJson($base, $token)->assertOk()
            ->assertJsonPath('app.slug', 'kitchen')
            ->assertJsonPath('app.name', 'Proviand')
            ->assertJsonPath('selected', null)
            ->assertJsonStructure(['rights', 'roles' => ['*' => ['key', 'label', 'actions', 'version', 'proposal']]]);

        $data = ['label' => 'Keukenrol via API', 'actions' => [KitchenAccess::TOTALS], 'version' => 0];
        $saved = $this->postJson($base, $data, $token)->assertCreated()->json('key');
        $this->assertIsString($saved);
        $url = $base.'/'.$saved;
        $update = ['label' => 'Keukenrol aangepast', 'actions' => [KitchenAccess::TOTALS, KitchenAccess::COUNTS], 'version' => 1];

        $withoutMfa = $this->token($this->admin, [...$this->permissions, KitchenAccess::OPEN, KitchenAccess::TOTALS, KitchenAccess::COUNTS]);
        $this->putJson($url, $update, $withoutMfa)->assertForbidden();
        $this->putJson($url, $update, $token)->assertOk()->assertExactJson(['key' => $saved]);
        $this->putJson($url, $update, $token)->assertConflict();
        $this->getJson($base.'?role='.$saved, $token)->assertOk()->assertJsonPath('selected', $saved)
            ->assertJsonFragment(['key' => $saved, 'label' => 'Keukenrol aangepast', 'version' => 2, 'proposal' => false]);
    }

    public function test_expired_mfa_restores_an_assignment_for_the_exact_user_or_group_without_saving_it(): void
    {
        $base = '/organisations/'.$this->tenant->id;
        $assignment = $base.'/kitchen/configuration/project-roles/'.$this->project;
        $subject = $this->viewerMember;
        $group = $this->group($this->viewer, []);
        app(OrganisationProjectAppAccess::class)->set($this->ctx($this->admin), KitchenAccess::APP, 'group', $group, true, 0);
        $userReturn = $assignment.'?kind=user&subject='.$subject;
        $groupReturn = $assignment.'?kind=group&subject='.$group;
        $userChallenge = route('core.mfa.show', ['return_to' => $userReturn], false);
        $groupChallenge = route('core.mfa.show', ['return_to' => $groupReturn], false);
        $userSubmit = route('core.mfa.store', ['return_to' => $userReturn], false);
        $userInput = ['kind' => 'user', 'subject' => $subject, 'role' => 'counter', 'version' => 1];
        $groupInput = ['kind' => 'group', 'subject' => $group, 'role' => 'viewer', 'version' => 0];
        $userGrant = ['organisation_id' => $this->tenant->id, 'project_id' => $this->project, 'subject_id' => $subject];
        $groupGrant = ['organisation_id' => $this->tenant->id, 'project_id' => $this->project, 'subject_id' => $group];

        $this->actingAs($this->admin)->withSession([PrivilegedMfa::SESSION_KEY => [
            'user_id' => $this->admin->id,
            'configuration' => app(PrivilegedMfa::class)->configuration($this->admin),
            'verified_at' => now()->subMinutes(16)->timestamp,
        ]]);
        $this->put($assignment, $userInput)->assertStatus(303)->assertRedirect($userChallenge);
        $this->get($userChallenge)->assertInertia(fn (Assert $page) => $page->where('returnPath', $userReturn)->where('submitUrl', $userSubmit));
        $this->put($assignment, $groupInput)->assertStatus(303)->assertRedirect($groupChallenge);
        $this->get($groupChallenge)->assertInertia(fn (Assert $page) => $page->where('returnPath', $groupReturn));
        $this->assertDatabaseHas('project_role_assignments', $userGrant + ['role_key' => 'viewer', 'version' => 1]);
        $this->assertDatabaseMissing('project_role_assignments', $groupGrant);

        $otp = new Google2FA;
        $code = $otp->getCurrentOtp(decrypt($this->admin->two_factor_secret));
        $invalid = $code === '000000' ? '000001' : '000000';
        $session = session()->getId();
        $this->withCookie(config('session.cookie'), $session)->postJson($userSubmit, ['code' => $invalid])->assertUnprocessable();
        $this->get($groupReturn)->assertInertia(fn (Assert $page) => $page
            ->where('selected.subject.id', $group)->where('selected.role', null)
            ->where('projectRoleMfa.input', ['role' => 'viewer', 'version' => 0])->where('projectRoleMfa.verified', false));
        $this->assertDatabaseMissing('project_role_assignments', $groupGrant);

        $this->post($userSubmit, ['code' => $code])->assertRedirect($userReturn);
        $this->withCookie(config('session.cookie'), session()->getId());
        $this->get($userReturn)->assertInertia(fn (Assert $page) => $page
            ->where('selected.subject.id', $subject)->where('selected.role', 'viewer')
            ->where('projectRoleMfa.input', ['role' => 'counter', 'version' => 1])->where('projectRoleMfa.verified', true));
        $this->assertDatabaseHas('project_role_assignments', $userGrant + ['role_key' => 'viewer', 'version' => 1]);

        $this->put($assignment, $userInput)->assertRedirect($userReturn);
        $this->get($userReturn)->assertInertia(fn (Assert $page) => $page->where('selected.role', 'counter')->where('projectRoleMfa', null));
        $this->from($userReturn)->put($assignment, $userInput)->assertRedirect($userReturn)->assertSessionHasErrors('version');
        $this->assertDatabaseHas('project_role_assignments', $userGrant + ['role_key' => 'counter', 'version' => 2]);
    }

    public function test_roles_must_be_unassigned_then_archived_before_definitive_deletion(): void
    {
        $web = '/organisations/'.$this->tenant->id;
        $api = '/api/v1'.$web;
        $base = '/settings/project-roles/kitchen';
        $assign = '/kitchen/configuration/project-roles/'.$this->project;
        $token = $this->adminToken();
        $key = $this->postJson($api.$base, ['label' => 'Tijdelijke rollenproef', 'actions' => [KitchenAccess::TOTALS], 'version' => 0], $token)
            ->assertCreated()->json('key');
        $this->assertIsString($key);
        $role = $api.$base.'/'.$key;
        $row = ['organisation_id' => $this->tenant->id, 'app_id' => KitchenAccess::APP, 'role_key' => $key];
        $grant = ['kind' => 'user', 'subject' => $this->viewerMember, 'role' => $key, 'version' => 1];
        $this->putJson($api.$assign, $grant, $token)->assertNoContent();
        $this->patchJson($role.'/status', ['archived' => true, 'version' => 1], $token)->assertConflict();
        $this->deleteJson($role, ['confirmed' => true, 'version' => 1], $token)->assertConflict();
        $this->assertDatabaseHas('project_role_definitions', $row + ['archived_at' => null, 'version' => 1]);
        $this->putJson($api.$assign, [...$grant, 'role' => null, 'version' => 2], $token)->assertNoContent();

        $return = $web.$base.'?role='.$key;
        $challenge = route('core.mfa.show', ['return_to' => $return], false);
        $status = ['archived' => true, 'version' => 1];
        $this->actingAs($this->admin)->patch($web.$base.'/'.$key.'/status', $status)->assertStatus(303)->assertRedirect($challenge);
        $this->get($challenge)->assertInertia(fn (Assert $page) => $page->where('returnPath', $return));
        $this->get($return)->assertInertia(fn (Assert $page) => $page->where('projectRoleMfa.operation', 'archive')->where('projectRoleMfa.input', $status));
        $this->assertDatabaseHas('project_role_definitions', $row + ['archived_at' => null, 'version' => 1]);

        $this->patchJson($role.'/status', $status, $token)->assertNoContent();
        $this->getJson($api.$base.'?role='.$key, $token)->assertOk()->assertJsonFragment(['key' => $key, 'archived' => true, 'version' => 2]);
        $config = $this->getJson($api.$assign, $token)->assertOk();
        $this->assertArrayNotHasKey($key, $config->json('configuration.roleOptions'));
        $config->assertJsonFragment(['roleKey' => $key, 'roleLabel' => 'Tijdelijke rollenproef', 'enabled' => false]);
        $this->putJson($api.$assign, [...$grant, 'version' => 3], $token)->assertForbidden();

        $this->patchJson($role.'/status', ['archived' => false, 'version' => 2], $token)->assertNoContent();
        $this->getJson($api.$base.'?role='.$key, $token)->assertOk()
            ->assertJsonFragment(['key' => $key, 'actions' => [KitchenAccess::TOTALS], 'archived' => false, 'version' => 3]);
        $this->assertArrayHasKey($key, $this->getJson($api.$assign, $token)->assertOk()->json('configuration.roleOptions'));
        $this->patchJson($role.'/status', ['archived' => true, 'version' => 3], $token)->assertNoContent();
        $this->deleteJson($role, ['confirmed' => false, 'version' => 4], $token)->assertUnprocessable();
        $this->deleteJson($role, ['confirmed' => true, 'version' => 3], $token)->assertConflict();
        $this->deleteJson($role, ['confirmed' => true, 'version' => 4], $token)->assertNoContent();
        $this->assertDatabaseMissing('project_role_definitions', $row);
        $this->assertDatabaseHas('project_role_assignments', $row + ['project_id' => $this->project, 'subject_id' => $this->viewerMember, 'enabled' => false, 'version' => 3]);
    }

    public function test_a_deleted_standard_project_role_cannot_return_as_a_proposal(): void
    {
        $base = '/api/v1/organisations/'.$this->tenant->id.'/settings/project-roles/kitchen';
        $token = $this->adminToken();
        $key = 'archive-reporter';
        $role = $base.'/'.$key;
        $this->getJson($base, $token)->assertOk()->assertJsonFragment(['key' => $key, 'proposal' => true, 'archived' => false]);
        $this->patchJson($role.'/status', ['archived' => true, 'version' => 0], $token)->assertNoContent();
        $this->deleteJson($role, ['confirmed' => true, 'version' => 1], $token)->assertNoContent();
        $this->getJson($base, $token)->assertOk()->assertJsonMissing(['key' => $key]);
        $this->getJson($base.'?role='.$key, $token)->assertNotFound();
        $this->patchJson($role.'/status', ['archived' => false, 'version' => 2], $token)->assertNotFound();
        $this->assertDatabaseHas('project_role_definitions', ['organisation_id' => $this->tenant->id, 'role_key' => $key, 'name' => '', 'version' => 2]);
    }

    public function test_unique_portions_null_and_zero_two_reports_and_a_real_contact_without_details(): void
    {
        $base = $this->api();
        $diners = $base.'/projects/'.$this->project.'/diners';
        $token = $this->adminToken();
        $noor = $this->person('Noor', $token);
        $this->patchJson($this->contacts().'/'.$noor.'/name-only', [
            'firstName' => 'Noor', 'lastName' => 'Voorbeeldkind', 'locale' => 'nl', 'version' => 1, 'idempotencyKey' => (string) Str::uuid(),
        ], [...$token, 'If-Match' => '"1"'])->assertOk();
        $this->getJson($this->contacts().'/'.$noor, $token)->assertOk()
            ->assertJsonPath('contact.email', null)->assertJsonPath('contact.phone', null)
            ->assertJsonPath('contact.primaryAddressId', null)->assertJsonPath('contact.profileComplete', false);
        $this->assertDatabaseMissing('contact_account_links', ['organisation_id' => $this->tenant->id]);

        $milan = $this->person('Milan', $token);
        $lina = $this->person('Lina', $token);
        $eli = $this->person('Eli', $token);
        $this->putJson($diners.'/count', ['ordinary' => 24, 'version' => 0], $token)->assertNoContent();
        foreach ([[$noor, 'vegetarian', []], [$milan, 'vegan', []], [$lina, 'halal', []],
            [$eli, 'vegetarian', [['substance' => 'peanuts', 'type' => 'allergy'], ['substance' => 'sesame', 'type' => 'allergy']]]] as [$id, $wish, $needs]) {
            $this->confirm($diners, $id, [$wish], $needs, $token);
        }
        $page = $this->getJson($diners, $token)->assertOk()->assertJsonPath('counts.ordinary', 24)->assertJsonPath('counts.special', 4)
            ->assertJsonPath('counts.total', 28)->assertJsonCount(4, 'people');
        $this->assertDatabaseMissing('kitchen_eaters', ['confirmed' => 'Noor Voorbeeldkind']);
        $sealed = (string) DB::table('kitchen_eaters')->where('contact_id', $eli)->value('confirmed');
        $this->assertStringNotContainsString('Eli Voorbeeldkind', $sealed);
        $this->assertStringNotContainsString('peanuts', $sealed);

        $ordinary = $this->person('Mo', $token);
        $lactose = $this->postJson($base.'/configuration/substances', ['name' => 'Lactose'], $token)->assertCreated()->json('id');
        $this->confirm($diners, $ordinary, [], [['substance' => $lactose, 'type' => 'intolerance']], $token);
        $this->getJson($base.'/configuration/substances', $token)->assertOk()->assertJsonCount(15, 'substances');

        $query = '?date=2027-07-12&time=lunch';
        $report = $base.'/reports/servings/'.$this->project.$query;
        $named = $base.'/reports/dietary-needs/'.$this->project.$query;
        $fresh = $this->getJson($report, $token)->assertOk()->assertJsonPath('counts.total', 29)->assertJsonPath('people', null)->json('counts');
        $this->getJson($named, $token)->assertOk()->assertJsonCount(5, 'people');
        $this->assertDatabaseCount('kitchen_meal_counts', 1);
        $this->putJson($diners.'/count', ['date' => '2027-07-12', 'time' => 'lunch', 'ordinary' => 0, 'version' => 0], $token)->assertNoContent();
        $this->getJson($report, $token)->assertOk()->assertJsonPath('counts.ordinary', 0)->assertJsonPath('counts.total', 5);
        $this->putJson($diners.'/count', ['date' => '2027-07-12', 'time' => 'lunch', 'ordinary' => null, 'version' => 1], $token)->assertNoContent();
        foreach ([$diners.$query, $report, $report] as $url) {
            $counts = $this->getJson($url, $token)->assertOk()->json('counts');
            $this->assertSame(29, $counts['total']);
            $this->assertSame($fresh['ordinary'], $counts['ordinary']);
        }
        $eliBefore = collect($page->json('people'))->firstWhere('contactId', $eli);
        $this->putJson($diners.'/people/'.$eli.'/presence', ['date' => '2027-07-12', 'time' => 'lunch', 'present' => false, 'revision' => $eliBefore['revision']], $token)->assertNoContent();
        $this->getJson($named, $token)->assertOk()->assertJsonCount(4, 'people')->assertJsonPath('counts.total', 28);
        $this->getJson($base.'/reports/servings/'.$this->project.'?date=2027-07-12&time=dinner', $token)->assertOk()->assertJsonPath('counts.total', 29);
        $this->deleteJson($diners.'/people/'.$noor, ['revision' => collect($page->json('people'))->firstWhere('contactId', $noor)['revision']], $token)->assertNoContent();
        $this->getJson($report, $token)->assertOk()->assertJsonPath('counts.total', 27);

        $viewer = $this->token($this->viewer, [KitchenAccess::OPEN, KitchenAccess::TOTALS, KitchenAccess::REPORT_NAMES, KitchenAccess::NAMES, KitchenAccess::COUNTS]);
        $this->getJson($diners, $viewer)->assertOk()->assertJsonPath('people', null)->assertJsonPath('canCount', false)->assertDontSee('Voorbeeldkind');
        $this->getJson($named, $viewer)->assertForbidden()->assertDontSee('Voorbeeldkind');
        $this->getJson($base.'/contacts/'.$eli.'/diet', $viewer)->assertForbidden();
        $this->putJson($diners.'/count', ['ordinary' => 99, 'version' => 1], $viewer)->assertForbidden();
    }

    public function test_the_names_report_requires_either_sensitive_permission_independently_on_web_and_api(): void
    {
        $admin = $this->adminToken();
        $contact = $this->person('Noor', $admin);
        $this->confirm($this->api().'/projects/'.$this->project.'/diners', $contact, ['vegetarian'], [], $admin);
        $query = '/reports/dietary-needs/'.$this->project.'?date=2027-07-12&time=dinner';
        $required = [KitchenAccess::OPEN, KitchenAccess::TOTALS, KitchenAccess::REPORT_NAMES];
        foreach ([KitchenAccess::PEOPLE, KitchenAccess::NAMES] as $available) {
            $token = $this->token($this->admin, [...$required, $available]);
            $this->getJson($this->api().$query, $token)->assertForbidden()->assertDontSee('Noor');
        }
        $nameReportOnly = User::factory()->create();
        $member = $this->member($nameReportOnly);
        app(OrganisationProjectAppAccess::class)->set($this->ctx($this->admin), KitchenAccess::APP, 'user', $member, true, 0);
        $this->grant('named-reporter', 'user', $member);
        $web = '/organisations/'.$this->tenant->id.'/kitchen';
        $this->actingAs($nameReportOnly)->get($web.$query)->assertNotFound()->assertDontSee('Noor');
        $this->get($web.'/projects/'.$this->project.'/day')->assertInertia(fn (Assert $page) => $page
            ->missing('canDiet')->where('appWorkspace.reports.0.label', 'Aantallen per maaltijd')->has('appWorkspace.reports', 1));
        $this->getJson($this->api().$query, $admin)->assertOk()->assertJsonPath('people.0.contactId', $contact);
    }

    public function test_one_recognisable_roster_drives_day_counts_recipe_versions_and_the_private_report(): void
    {
        $admin = $this->adminToken();
        $base = $this->api();
        $project = $base.'/projects/'.$this->project;
        $day = $project.'/day';
        $menu = $project.'/menu';
        $date = '2027-07-12';
        $meal = '?date='.$date.'&time=dinner';
        $this->putJson($project.'/diners/count', ['ordinary' => 24, 'version' => 0], $admin)->assertNoContent();
        $this->putJson($project.'/diners/count', ['date' => $date, 'time' => 'dinner', 'ordinary' => 31, 'version' => 0], $admin)->assertNoContent();
        $this->putJson($project.'/diners/count', ['date' => $date, 'time' => 'afternoon-snack', 'ordinary' => 0, 'version' => 0], $admin)->assertNoContent();
        $this->putJson($project.'/diners/count', ['date' => $date, 'time' => 'morning-snack', 'ordinary' => 12, 'version' => 0], $admin)->assertNoContent();

        $people = [];
        for ($index = 0; $index < 31; $index++) {
            $id = $this->person('Gewone eter '.$index, $admin);
            $person = ['revision' => null, 'child' => false, 'mealChoice' => 'ordinary', 'defaultPresent' => $index < 24];
            if ($index >= 24) {
                $person['attendance'] = ['date' => $date, 'time' => 'dinner', 'present' => true];
            }
            $this->putJson($day.'/people/'.$id, $person, $admin)->assertNoContent();
            $people[] = $id;
        }
        $this->getJson($day, $admin)->assertOk()->assertJsonPath('date', $date)
            ->assertJsonPath('rows.3.counts.total', 31)->assertJsonPath('rows.3.preview', 31)->assertJsonPath('rows.4.time', 'fifth-meal');
        $this->getJson($project.'/diners?date='.$date.'&time=morning-snack', $admin)->assertOk()->assertJsonPath('counts.total', 12);
        $this->postJson($day.'/convert', ['reviewed' => true], $admin)->assertNoContent();
        $this->postJson($day.'/convert', ['reviewed' => true], $admin)->assertNoContent();
        $this->assertDatabaseCount('kitchen_roster_sources', 1);
        $this->getJson($day, $admin)->assertOk()->assertJsonPath('rows.1.counts.total', 24)->assertJsonPath('rows.3.counts.ordinary', 31);

        $recipeId = (string) Str::uuid7();
        $recipes = $base.'/recipes';
        $recipe = ['name' => 'Basisrijst', 'preparation' => 'Kook de rijst.', 'baseServings' => 4, 'version' => 0,
            'ingredients' => [['name' => 'Rijst', 'amount' => '400', 'unit' => 'g'], ['name' => 'Water', 'amount' => '600', 'unit' => 'ml']]];
        $this->putJson($recipes.'/'.$recipeId, [...$recipe, 'baseServings' => 0], $admin)->assertUnprocessable();
        $this->putJson($recipes.'/'.$recipeId, $recipe, $admin)->assertCreated()->assertJsonPath('version', 1);
        $this->getJson($recipes, $admin)->assertOk()->assertJsonPath('recipes.0.name', 'Basisrijst');
        $this->getJson($recipes.'/'.$recipeId.'?version=1', $admin)->assertOk()->assertJsonPath('recipe.baseServings', 4);
        $dish = (string) Str::uuid7();
        $plan = ['date' => $date, 'time' => 'dinner', 'recipe' => $recipeId, 'recipeVersion' => 1, 'fixed' => null, 'version' => 0];
        $this->putJson($menu.'/dishes/'.$dish, $plan, $admin)->assertNoContent();
        $this->putJson($menu.'/dishes/'.$dish, $plan, $admin)->assertNoContent();
        $this->assertDatabaseCount('kitchen_planned_dishes', 1);
        $this->getJson($menu.$meal, $admin)->assertOk()->assertJsonPath('sheet.dishes.0.ingredients.0.quantity', 3100);
        $this->getJson($menu.'/print'.$meal, $admin)->assertOk()->assertJsonPath('sheet.dishes.0.ingredients.1.quantity', 4650)->assertDontSee('Gewone eter');
        $lunchDish = (string) Str::uuid7();
        $this->putJson($menu.'/dishes/'.$lunchDish, [...$plan, 'time' => 'lunch'], $admin)->assertNoContent();
        $this->getJson($menu.'?date='.$date.'&time=lunch', $admin)->assertOk()->assertJsonPath('sheet.dishes.0.ingredients.0.quantity', 2400);
        $records = app(ProjectRecords::class);
        $type = $records->saveType($this->ctx($this->admin), ['name' => 'Atelier', 'app_ids' => [KitchenAccess::APP]]);
        $secondId = $records->create($this->ctx($this->admin), ['name' => 'Atelierweek', 'type_id' => $type, 'starts_on' => $date, 'ends_on' => $date,
            'status' => 'active', 'submission_id' => (string) Str::uuid()]);
        $this->grant('menu-planner', 'user', $this->member, $secondId);
        $second = $base.'/projects/'.$secondId;
        $this->getJson($second.'/menu'.$meal, $admin)->assertOk()->assertJsonCount(0, 'sheet.dishes');
        $this->putJson($second.'/menu/dishes/'.$dish, $plan, $admin)->assertNoContent();
        $group = $this->group($this->admin, []);
        app(OrganisationProjectAppAccess::class)->set($this->ctx($this->admin), KitchenAccess::APP, 'group', $group, true, 0);
        $this->grant('counter', 'group', $group, $secondId);
        $this->putJson($second.'/diners/count', ['ordinary' => 2, 'version' => 0], $admin)->assertNoContent();
        $this->getJson($second.'/menu'.$meal, $admin)->assertOk()->assertJsonPath('sheet.dishes.0.ingredients.0.quantity', 200);
        $this->putJson($recipes.'/'.$recipeId, [...$recipe, 'version' => 1, 'name' => 'Kamprijst', 'baseServings' => 5,
            'ingredients' => [['name' => 'Volkorenrijst', 'amount' => '750', 'unit' => 'g']],
            'equipment' => [['name' => 'Kookpot', 'quantity' => 2]]], $admin)->assertOk()->assertJsonPath('version', 2);
        $this->getJson($recipes.'/'.$recipeId.'?version=1', $admin)->assertOk()->assertJsonPath('recipe.name', 'Basisrijst')
            ->assertJsonPath('recipe.ingredients.0.name', 'Rijst');
        $this->getJson($second.'/menu'.$meal, $admin)->assertOk()->assertJsonPath('sheet.dishes.0.recipeVersion', 2)
            ->assertJsonPath('sheet.dishes.0.name', 'Kamprijst')->assertJsonPath('sheet.dishes.0.portions', 2)
            ->assertJsonPath('sheet.dishes.0.ingredients.0.quantity', 300);
        $this->getJson($menu.$meal, $admin)->assertOk()->assertJsonPath('sheet.dishes.0.version', 1)
            ->assertJsonPath('sheet.dishes.0.baseServings', 5)->assertJsonPath('sheet.dishes.0.portions', 31)
            ->assertJsonPath('sheet.dishes.0.ingredients.0.name', 'Volkorenrijst')->assertJsonPath('sheet.dishes.0.ingredients.0.quantity', 4650)
            ->assertJsonPath('sheet.dishes.0.equipment.0.name', 'Kookpot');
        $this->getJson($menu.'?date='.$date.'&time=lunch', $admin)->assertOk()
            ->assertJsonPath('sheet.dishes.0.recipeVersion', 2)->assertJsonPath('sheet.dishes.0.ingredients.0.quantity', 3600);
        $this->putJson($second.'/menu/dishes/'.$dish, $plan, $admin)->assertNoContent();
        $noor = $this->person('Noor', $admin);
        $this->getJson($day.'/people/'.$noor, $admin)->assertOk()->assertJsonPath('person', null);
        $this->putJson($day.'/people/'.$noor, ['revision' => null, 'child' => true, 'mealChoice' => 'vegi', 'wishes' => ['vegetarian'],
            'needs' => [['substance' => 'peanuts', 'type' => 'allergy']], 'attendance' => ['date' => $date, 'time' => 'dinner', 'present' => true]], $admin)
            ->assertNoContent();
        $this->getJson($day.'/details'.$meal.'&category=needs', $admin)->assertOk()->assertJsonPath('people.0.name', 'Noor Voorbeeldkind')->assertJsonCount(1, 'people');
        $this->getJson($menu.'?view=full', $admin)->assertOk()->assertJsonPath('canNeedsDetail', true)
            ->assertJsonPath('days.0.moments.3.groups.ordinary', 31)->assertJsonPath('days.0.moments.3.groups.vegi', 0)
            ->assertJsonPath('days.0.moments.3.groups.needs', 1)->assertJsonPath('days.0.moments.3.total', 32)
            ->assertJsonPath('days.0.moments.3.dishes.0.name', 'Kamprijst')->assertJsonPath('days.0.moments.3.dishes.0.recipeVersion', 2)
            ->assertJsonPath('days.0.moments.3.dishes.0.baseServings', 5)->assertDontSee('Noor Voorbeeldkind');
        $this->getJson($menu.'/print?view=full', $admin)->assertOk()->assertJsonPath('canNeedsDetail', false);
        $roster = $this->getJson($day.'/roster?date='.$date, $admin)->assertOk()->assertJsonCount(32, 'people');
        $first = collect($roster->json('people'))->firstWhere('contactId', $people[0]);
        $this->putJson($day.'/attendance', ['date' => $date, 'changes' => [['contact' => $first['contactId'], 'revision' => $first['revision'],
            'time' => 'dinner', 'present' => false]]], $admin)->assertNoContent();
        $this->getJson($day, $admin)->assertOk()->assertJsonPath('rows.1.counts.ordinary', 24)->assertJsonPath('rows.3.counts.ordinary', 30)
            ->assertJsonPath('rows.3.counts.needs', 1)->assertJsonPath('rows.3.counts.children', 1);
        $this->putJson($menu.'/dishes/'.$dish, [...$plan, 'fixed' => 0, 'version' => 1], $admin)->assertNoContent();
        $this->putJson($menu.'/dishes/'.$dish, [...$plan, 'fixed' => 1, 'version' => 1], $admin)->assertConflict();
        $this->getJson($menu.$meal, $admin)->assertOk()->assertJsonPath('sheet.total', 31)->assertJsonPath('sheet.dishes.0.ingredients.0.quantity', 0);
        $this->deleteJson($menu.'/dishes/'.$dish, ['version' => 2], $admin)->assertNoContent();
        $this->getJson($menu.$meal, $admin)->assertOk()->assertJsonCount(0, 'sheet.dishes');
    }

    public function test_preparation_preserves_formatting_and_follows_the_latest_recipe_version(): void
    {
        $admin = $this->adminToken();
        $recipeId = (string) Str::uuid7();
        $recipe = $this->api().'/recipes/'.$recipeId;
        $menu = $this->api().'/projects/'.$this->project.'/menu';
        $meal = '?date=2027-07-12&time=dinner';
        $dish = (string) Str::uuid7();
        $input = ['name' => 'Proefrijst', 'baseServings' => 4,
            'ingredients' => [['name' => 'Saus', 'amount' => '2', 'unit' => 'pot']]];
        $this->putJson($recipe, $input + ['version' => 0, 'preparation' => 'Kook rijst.'], $admin)->assertCreated();
        $plan = ['date' => '2027-07-12', 'time' => 'dinner', 'recipe' => $recipeId, 'recipeVersion' => 1, 'fixed' => null, 'version' => 0];
        $this->putJson($menu.'/dishes/'.$dish, $plan, $admin)->assertNoContent();

        $rich = ['schemaVersion' => 1, 'content' => ['type' => 'doc', 'content' => [['type' => 'paragraph', 'content' => [
            ['type' => 'text', 'text' => 'Kook '], ['type' => 'text', 'text' => 'de rijst', 'marks' => [['type' => 'bold']]], ['type' => 'text', 'text' => '.'],
        ]]]]];
        $this->putJson($recipe, $input + ['version' => 1, 'preparationRichText' => ['schemaVersion' => 1, 'content' => ['type' => 'unknown']]], $admin)
            ->assertUnprocessable()->assertJsonPath('code', 'validation_failed');
        $this->putJson($recipe, $input + ['version' => 1, 'preparationRichText' => $rich], $admin)->assertOk()->assertJsonPath('version', 2);
        $this->getJson($recipe.'?version=2', $admin)->assertOk()->assertJsonPath('recipe.preparation', 'Kook de rijst.')
            ->assertJsonPath('recipe.preparationRichText.content.content.0.content.1.marks.0.type', 'bold')
            ->assertJsonPath('recipe.ingredients.0.unit', 'pot');
        $this->getJson($menu.'/print'.$meal, $admin)->assertOk()->assertJsonPath('sheet.dishes.0.recipeVersion', 2)
            ->assertJsonPath('sheet.dishes.0.version', 1)->assertJsonPath('sheet.dishes.0.preparation', 'Kook de rijst.')
            ->assertJsonPath('sheet.dishes.0.preparationRichText.content.content.0.content.1.marks.0.type', 'bold');

        $this->putJson($recipe, $input + ['version' => 2, 'preparation' => 'Kook de rijst.'], $admin)->assertOk()->assertJsonPath('version', 3);
        $this->getJson($recipe.'?version=3', $admin)->assertOk()
            ->assertJsonPath('recipe.preparationRichText.content.content.0.content.1.marks.0.type', 'bold');
    }

    public function test_purchases_combine_current_menu_requirements_and_keep_project_articles_and_buying_choices(): void
    {
        $group = $this->group($this->admin, [KitchenAccess::PURCHASE_STANDARDS]);
        app(OrganisationProjectAppAccess::class)->set($this->ctx($this->admin), KitchenAccess::APP, 'group', $group, true, 0);
        $this->grant('shopper', 'group', $group);
        $buyer = $this->token($this->admin, [...$this->permissions, KitchenAccess::OPEN, KitchenAccess::TOTALS,
            KitchenAccess::COUNTS, KitchenAccess::MENU, KitchenAccess::PLAN, KitchenAccess::PURCHASES, KitchenAccess::PURCHASE_STANDARDS], true);
        $project = $this->api().'/projects/'.$this->project;
        $list = $project.'/purchases';
        $standards = $list.'/standards';
        $amounts = ['stock' => '0', 'pack' => '1', 'buy' => null, 'bought' => '0'];
        $this->getJson($list, $buyer)->assertOk()->assertJsonCount(0, 'items')->assertJsonCount(0, 'menuItems');
        $napkins = (string) Str::uuid7();
        $standard = ['name' => 'Servietten', 'unit' => 'stuks', 'needed' => '50', 'version' => 0];
        $this->putJson($standards.'/'.$napkins, $standard, $buyer)->assertNoContent();
        $this->getJson($list, $buyer)->assertOk()->assertJsonPath('standards.0.name', 'Servietten');
        $napkinItem = $standard + $amounts + ['standard' => $napkins];
        $this->putJson($list.'/items/'.$napkins, $napkinItem, $buyer)->assertNoContent();
        $this->putJson($list.'/items/'.$napkins, $napkinItem, $buyer)->assertConflict();
        $this->putJson($standards.'/'.$napkins, [...$standard, 'needed' => '80', 'version' => 1], $buyer)->assertNoContent();
        $this->getJson($list, $buyer)->assertOk()->assertJsonCount(0, 'standards')->assertJsonPath('items.0.needed', 50);
        $candles = (string) Str::uuid7();
        $lighter = (string) Str::uuid7();
        foreach ([$candles => ['Kaarsen', '6'], $lighter => ['Aansteker', '1']] as $id => [$name, $need]) {
            $this->putJson($list.'/items/'.$id, ['name' => $name, 'unit' => 'stuks', 'needed' => $need, 'version' => 0] + $amounts, $buyer)
                ->assertNoContent();
        }
        $this->getJson($list, $buyer)->assertOk()->assertJsonCount(3, 'items')->assertJsonCount(0, 'menuItems');

        $viewerGroup = $this->group($this->viewer, []);
        app(OrganisationProjectAppAccess::class)->set($this->ctx($this->admin), KitchenAccess::APP, 'group', $viewerGroup, true, 0);
        $this->grant('menu-reader', 'group', $viewerGroup);
        $reader = $this->token($this->viewer, [KitchenAccess::OPEN, KitchenAccess::TOTALS, KitchenAccess::MENU]);
        $this->getJson($list, $reader)->assertOk()->assertJsonPath('canManage', false)->assertJsonCount(3, 'items');
        $this->putJson($list.'/items/'.Str::uuid7(), $standard + $amounts, $reader)->assertForbidden();
        $this->getJson($standards, $reader)->assertForbidden();

        $date = '2027-07-12';
        $this->putJson($project.'/diners/count', ['ordinary' => 4, 'version' => 0], $buyer)->assertNoContent();
        $id = (string) Str::uuid7();
        $recipeUrl = $this->api().'/recipes/'.$id;
        $ingredients = [
            ['name' => 'Rijst', 'amount' => '100', 'unit' => 'g'],
            ['name' => 'Rijst', 'amount' => '0.1', 'unit' => 'kg'],
            ['name' => 'Water', 'amount' => '1', 'unit' => 'l'],
            ['name' => 'Appelmoes', 'amount' => '14.88', 'unit' => 'pot'],
        ];
        $recipe = ['name' => 'Basisrijst', 'preparation' => 'Kook de rijst.', 'baseServings' => 4, 'version' => 0, 'ingredients' => $ingredients];
        $this->putJson($recipeUrl, $recipe, $buyer)->assertCreated();
        $dish = (string) Str::uuid7();
        $plan = ['date' => $date, 'time' => 'dinner', 'recipe' => $id, 'recipeVersion' => 1, 'fixed' => null, 'version' => 0];
        $this->putJson($project.'/menu/dishes/'.$dish, $plan, $buyer)->assertNoContent();
        $result = $this->getJson($list, $buyer)->assertOk()->assertJsonCount(3, 'menuItems')->assertJsonCount(3, 'items')
            ->assertJsonPath('menuItems.0.needed', 14.88)->assertJsonPath('menuItems.0.suggested', 15)
            ->assertJsonPath('menuItems.1.name', 'Rijst')->assertJsonPath('menuItems.1.needed', 200)
            ->assertJsonPath('menuItems.1.uses.0.quantity', 200)->assertJsonPath('menuItems.1.uses.0.meal', $date.':dinner')
            ->assertJsonPath('menuItems.2.needed', 1000);
        $rice = $result->json('menuItems.1.ingredient');
        $order = ['stock' => '20', 'pack' => '100', 'buy' => '250', 'bought' => '50', 'version' => 0];
        $this->putJson($list.'/ingredients/'.$rice.'/g', $order, $buyer)->assertNoContent();
        $this->putJson($project.'/diners/count', ['ordinary' => 8, 'version' => 1], $buyer)->assertNoContent();
        $this->getJson($list, $buyer)->assertOk()->assertJsonPath('menuItems.1.needed', 400)
            ->assertJsonPath('menuItems.1.suggested', 400)->assertJsonPath('menuItems.1.buy', 250)->assertJsonPath('menuItems.1.bought', 50);
        $ingredients[1]['amount'] = '0.2';
        $this->putJson($recipeUrl, [...$recipe, 'version' => 1, 'ingredients' => $ingredients], $buyer)->assertOk();
        $this->getJson($list, $buyer)->assertOk()->assertJsonPath('menuItems.1.needed', 600)
            ->assertJsonPath('menuItems.1.uses.0.recipeVersion', 2)->assertJsonPath('menuItems.1.buy', 250)->assertJsonPath('menuItems.1.bought', 50);
        $this->deleteJson($project.'/menu/dishes/'.$dish, ['version' => 1], $buyer)->assertNoContent();
        $this->getJson($list, $buyer)->assertOk()->assertJsonCount(0, 'menuItems')->assertJsonCount(3, 'items')
            ->assertJsonPath('items.0.needed', 1)->assertJsonPath('items.1.needed', 6)->assertJsonPath('items.2.needed', 50);
        $this->putJson($project.'/menu/dishes/'.Str::uuid7(), $plan, $buyer)->assertNoContent();
        $this->getJson($list, $buyer)->assertOk()->assertJsonPath('menuItems.1.buy', 250)->assertJsonPath('menuItems.1.bought', 50);

        $state = $list.'/items/'.$lighter.'/state';
        $this->patchJson($state, ['action' => 'delete', 'version' => 1], $buyer)->assertConflict();
        $this->patchJson($state, ['action' => 'archive', 'version' => 1], $buyer)->assertNoContent();
        $this->getJson($list.'?archived=1', $buyer)->assertOk()->assertJsonCount(1, 'items')->assertJsonPath('items.0.id', $lighter)
            ->assertJsonCount(0, 'menuItems');
        $this->patchJson($state, ['action' => 'restore', 'version' => 2], $buyer)->assertNoContent();
        $this->getJson($list, $buyer)->assertOk()->assertJsonCount(3, 'items');
        $this->patchJson($state, ['action' => 'archive', 'version' => 3], $buyer)->assertNoContent();
        $this->patchJson($state, ['action' => 'delete', 'version' => 4], $buyer)->assertNoContent();
        $this->getJson($list.'?archived=1', $buyer)->assertOk()->assertJsonCount(0, 'items');
        $this->actingAs($this->admin)->get('/organisations/'.$this->tenant->id.'/kitchen/projects/'.$this->project.'/purchases')
            ->assertInertia(fn (Assert $page) => $page->component('kitchen/purchases')->where('project.id', $this->project)
                ->where('canManage', true)->has('items', 2)->has('menuItems', 3));
    }

    public function test_purchase_standards_and_navigation_follow_the_project(): void
    {
        $group = $this->group($this->admin, []);
        app(OrganisationProjectAppAccess::class)->set($this->ctx($this->admin), KitchenAccess::APP, 'group', $group, true, 0);
        $this->grant('shopper', 'group', $group);
        $buyer = $this->token($this->admin, [KitchenAccess::OPEN, KitchenAccess::TOTALS, KitchenAccess::MENU, KitchenAccess::PURCHASES]);
        $projectBase = $this->api().'/projects/';
        $first = $projectBase.$this->project.'/purchases';
        $id = (string) Str::uuid7();
        $row = ['name' => 'Servietten', 'unit' => 'stuks', 'needed' => '50', 'version' => 0];
        $this->putJson($first.'/standards/'.$id, $row, $buyer)->assertNoContent();

        $records = app(ProjectRecords::class);
        $type = $records->saveType($this->ctx($this->admin), ['name' => 'Uitstap', 'app_ids' => [KitchenAccess::APP]]);
        $secondId = $records->create($this->ctx($this->admin), ['name' => 'Tweede kamp', 'type_id' => $type, 'starts_on' => '2027-07-12',
            'ends_on' => '2027-07-12', 'status' => 'active', 'submission_id' => (string) Str::uuid()]);
        $second = $projectBase.$secondId.'/purchases';
        $this->getJson($second.'/standards', $buyer)->assertForbidden();
        $this->putJson($second.'/standards/'.$id, $row, $buyer)->assertForbidden();
        $this->grant('shopper', 'group', $group, $secondId);
        $this->getJson($second.'/standards', $buyer)->assertOk()->assertJsonCount(0, 'standards');
        $this->putJson($second.'/items/'.$id, $row + ['standard' => $id,
            'stock' => '0', 'bought' => '0', 'pack' => '1', 'buy' => null], $buyer)->assertNotFound();
        $this->putJson($second.'/standards/'.$id, [...$row, 'needed' => '80'], $buyer)->assertNoContent();
        $this->getJson($first.'/standards', $buyer)->assertOk()->assertJsonPath('project.id', $this->project)
            ->assertJsonPath('standards.0.needed', 50)->assertJsonCount(0, 'legacyStandards');
        $this->getJson($second, $buyer)->assertOk()->assertJsonPath('standards.0.needed', 80);
        $this->patchJson($second.'/standards/'.$id.'/state', ['action' => 'archive', 'version' => 1], $buyer)->assertNoContent();
        $this->getJson($second.'/standards?archived=1', $buyer)->assertOk()->assertJsonPath('standards.0.needed', 80);
        $this->getJson($first.'/standards', $buyer)->assertOk()->assertJsonPath('standards.0.needed', 50);

        $web = '/organisations/'.$this->tenant->id.'/kitchen';
        $recipes = $web.'/recipes?project='.$this->project;
        $firstWeb = $web.'/projects/'.$this->project.'/purchases';
        $this->actingAs($this->admin)->get($firstWeb.'/standards')->assertInertia(fn (Assert $page) => $page
            ->component('kitchen/purchases')->where('mode', 'standards')->where('project.id', $this->project)
            ->where('appWorkspace.sections.0.label', 'Planning')->has('appWorkspace.links', 1)
            ->where('appWorkspace.sections.0.items.0.label', 'Crew')
            ->where('appWorkspace.sections.0.items.0.href', $web.'/projects/'.$this->project.'/crew')
            ->where('appWorkspace.sections.0.items.1.label', 'Eters')
            ->where('appWorkspace.sections.0.items.2.label', 'Menu')
            ->where('appWorkspace.sections.0.items.3.href', $recipes)
            ->where('appWorkspace.sections.1.label', 'Aankopen')->where('appWorkspace.sections.1.items.0.href', $firstWeb)
            ->where('appWorkspace.sections.1.items.1.current', true)->where('appWorkspace.sections.2.label', 'Rapportages'));
        $this->get($recipes)->assertInertia(fn (Assert $page) => $page->component('kitchen/recipes')
            ->where('appWorkspace.project.id', $this->project)->where('appWorkspace.sections.0.items.3.current', true));
        $this->get($web.'/configuration/purchase-standards')->assertRedirect($web.'/projects');
    }

    public function test_recipe_photos_follow_versions_and_require_recipe_access(): void
    {
        $admin = $this->adminToken();
        $recipe = $this->api().'/recipes/'.Str::uuid7();
        $photo = $recipe.'/photo';
        $png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZsAAAAASUVORK5CYII=';
        $input = ['name' => 'Fotoproef', 'baseServings' => 4, 'preparation' => 'Kook de rijst.',
            'ingredients' => [['name' => 'Rijst', 'amount' => '200', 'unit' => 'g']]];
        $this->putJson($recipe, $input + ['version' => 0, 'photo' => base64_encode('geen foto')], $admin)->assertUnprocessable();
        $this->putJson($recipe, $input + ['version' => 0, 'photo' => $png], $admin)->assertCreated()->assertJsonPath('version', 1);
        $this->getJson($recipe.'?version=1', $admin)->assertOk()->assertJsonPath('recipe.hasPhoto', true)->assertDontSee($png);
        $this->getJson($photo.'?version=1', $admin)->assertOk()->assertHeader('Content-Type', 'image/png')->assertContent(base64_decode($png));
        $this->putJson($recipe, $input + ['version' => 1], $admin)->assertOk()->assertJsonPath('version', 2);
        $this->getJson($photo.'?version=2', $admin)->assertOk()->assertContent(base64_decode($png));
        $this->putJson($recipe, $input + ['version' => 2, 'photo' => null], $admin)->assertOk()->assertJsonPath('version', 3);
        $this->getJson($recipe.'?version=3', $admin)->assertOk()->assertJsonPath('recipe.hasPhoto', false);
        $this->getJson($photo.'?version=3', $admin)->assertNotFound();
        $this->getJson($photo.'?version=1', $admin)->assertOk();

        $reader = $this->token($this->viewer, [KitchenAccess::OPEN, KitchenAccess::RECIPES, KitchenAccess::TOTALS]);
        $this->getJson($photo.'?version=1', $reader)->assertForbidden();
    }

    public function test_day_calendar_shows_each_day_and_saves_anonymous_counts_atomically(): void
    {
        DB::table('projects')->where('public_id', $this->project)->update(['ends_on' => '2027-07-14']);
        $web = '/organisations/'.$this->tenant->id.'/kitchen/projects/'.$this->project.'/day';
        $api = '/api/v1'.$web;
        $date = '2027-07-13';
        $admin = $this->adminToken();
        $changes = [
            ['time' => 'breakfast', 'ordinary' => 12, 'version' => 0],
            ['time' => 'lunch', 'ordinary' => 0, 'version' => 0],
            ['time' => 'dinner', 'ordinary' => 26, 'version' => 0],
        ];
        $this->putJson($api.'/counts', ['date' => $date, 'changes' => $changes], $admin)->assertNoContent();

        $this->actingAs($this->admin)->get($web)->assertInertia(fn (Assert $page) => $page->component('kitchen/day')
            ->where('date', null)->has('days', 3)->where('days.0.date', '2027-07-12')->where('days.1.date', $date)
            ->where('days.0.totals.dinner', 0)->where('days.1.totals.breakfast', 12)->where('days.1.totals.dinner', 26)
            ->where('days.1.totals.lunch', 0)->has('days.1.groups', 6)
            ->where('days.1.groups.lunch.ordinary', 0)->where('days.1.groups.lunch.vegi', 0)->where('days.1.groups.lunch.needs', 0)
            ->where('days.2.totals.dinner', 0)->where('canCount', true)->missing('canConvert')->missing('people'));
        $this->get($web.'?date='.$date)->assertInertia(fn (Assert $page) => $page->component('kitchen/day')
            ->where('date', $date)->has('rows', 6)->where('rows.4.counts.total', 26));
        $this->getJson($api, $admin)->assertOk()->assertJsonPath('date', '2027-07-12')->assertJsonMissingPath('days');

        $payload = ['date' => $date, 'changes' => [
            ['time' => 'breakfast', 'ordinary' => null, 'version' => 1],
            ['time' => 'dinner', 'ordinary' => 40, 'version' => 0],
        ]];
        $this->putJson($api.'/counts', $payload, $admin)->assertConflict();
        $this->getJson($api.'?date='.$date, $admin)->assertOk()->assertJsonPath('rows.0.counts.override', 12)
            ->assertJsonPath('rows.0.counts.version', 1)->assertJsonPath('rows.3.counts.override', 26);
        $payload['changes'][1]['version'] = 1;
        $this->putJson($api.'/counts', $payload, $admin)->assertNoContent();
        $this->getJson($api.'?date='.$date, $admin)->assertOk()->assertJsonPath('rows.0.counts.override', null)
            ->assertJsonPath('rows.3.counts.override', 40);
        $this->putJson($api.'/counts', ['date' => '2027-07-15', 'changes' => $changes], $admin)->assertUnprocessable();

        $reader = $this->token($this->viewer, [KitchenAccess::OPEN, KitchenAccess::TOTALS, KitchenAccess::COUNTS]);
        $this->putJson($api.'/counts', ['date' => $date, 'changes' => $changes], $reader)->assertForbidden();
        $this->actingAs($this->viewer)->get($web)->assertInertia(fn (Assert $page) => $page->where('canCount', false)
            ->has('appWorkspace.sections.0.items', 1)->where('appWorkspace.sections.0.items.0.label', 'Eters')
            ->where('days.1.totals.dinner', 40)->missing('days.1.countOverrides')->missing('people'));
    }

    public function test_campaign_grid_uses_each_moment_for_group_portions_and_keeps_print_anonymous(): void
    {
        DB::table('projects')->where('public_id', $this->project)->update(['starts_on' => '2027-07-17', 'ends_on' => '2027-07-30']);
        $admin = $this->adminToken();
        $api = $this->api();
        $date = '2027-07-17';
        $project = $api.'/projects/'.$this->project;
        $day = $project.'/day';
        $menu = $project.'/menu';
        $recipeId = (string) Str::uuid7();
        $recipe = ['name' => 'Proefburgers', 'preparation' => 'Bereid de burgers.', 'baseServings' => 50, 'version' => 0,
            'ingredients' => [['name' => 'Saus', 'amount' => '700', 'unit' => 'ml']],
            'equipment' => [['name' => 'Bakplaat', 'quantity' => 2]]];
        $this->putJson($api.'/recipes/'.$recipeId, $recipe, $admin)->assertCreated();
        $this->getJson($api.'/recipes/'.$recipeId.'?version=1', $admin)->assertOk()->assertJsonPath('recipe.equipment.0.quantity', 2);

        $vegis = [];
        for ($index = 0; $index < 59; $index++) {
            $vegi = $index >= 53;
            $contact = (string) Str::uuid7();
            $eater = (string) Str::uuid7();
            DB::table('kitchen_eaters')->insert([
                'id' => $eater, 'organisation_id' => $this->tenant->id, 'project_id' => $this->project, 'contact_id' => $contact,
                'confirmed' => DietDetails::seal(['name' => 'Proefeter privaat '.$index] + DietDetails::EMPTY),
                'revision' => (string) Str::uuid7(), 'version' => 1, 'profile_revision' => null, 'expires_on' => '2029-07-30',
                'child' => false, 'default_present' => ! $vegi, 'legacy_counted' => false, 'meal_choice' => $vegi ? 'vegi' : 'ordinary',
            ]);
            if ($vegi) {
                $vegis[] = $contact;
                DB::table('kitchen_eater_meals')->insert([
                    'organisation_id' => $this->tenant->id, 'project_id' => $this->project, 'eater_id' => $eater,
                    'meal' => $date.':lunch', 'present' => true,
                ]);
            }
        }
        $this->postJson($day.'/convert', ['reviewed' => true], $admin)->assertNoContent();
        $webDay = '/organisations/'.$this->tenant->id.'/kitchen/projects/'.$this->project.'/day';
        $this->actingAs($this->admin)->get($webDay)->assertInertia(fn (Assert $page) => $page->component('kitchen/day')
            ->where('rosterActive', true)->where('canCount', true)->missing('canRoster'));
        $plan = ['date' => $date, 'time' => 'dinner', 'recipe' => $recipeId, 'recipeVersion' => 1, 'fixed' => null, 'version' => 0];
        $ordinary = (string) Str::uuid7();
        $this->putJson($menu.'/dishes/'.$ordinary, [...$plan, 'group' => 'ordinary', 'course' => 'main'], $admin)->assertNoContent();
        $this->putJson($menu.'/dishes/'.$ordinary, [...$plan, 'group' => 'ordinary', 'course' => 'main'], $admin)->assertNoContent();
        $this->putJson($menu.'/dishes/'.Str::uuid7(), [...$plan, 'group' => 'ordinary', 'fixed' => 3], $admin)->assertUnprocessable();
        $this->getJson($menu.'?view=full', $admin)->assertOk()->assertJsonCount(14, 'days')
            ->assertJsonPath('days.0.moments.1.groups.vegi', 6)->assertJsonPath('days.0.moments.3.total', 53)
            ->assertJsonPath('days.0.moments.3.advice', [])->assertJsonPath('days.0.moments.3.dishes.0.portions', 53)
            ->assertJsonCount(1, 'days.0.moments.3.dishes')->assertDontSee('Proefeter privaat');
        $this->getJson($menu.'/print?date='.$date.'&time=dinner', $admin)->assertOk()
            ->assertJsonPath('sheet.dishes.0.ingredients.0.quantity', 742)->assertJsonPath('sheet.dishes.0.ingredients.0.baseQuantity', 700)
            ->assertJsonPath('sheet.dishes.0.equipment.0.quantity', 2);

        $roster = $this->getJson($day.'/roster?date='.$date, $admin)->assertOk()->json('people');
        $changes = collect($roster)->whereIn('contactId', $vegis)->map(fn (array $row): array => [
            'contact' => $row['contactId'], 'revision' => $row['revision'], 'time' => 'dinner', 'present' => true,
        ])->values()->all();
        $this->putJson($day.'/attendance', ['date' => $date, 'changes' => $changes], $admin)->assertNoContent();
        $this->getJson($menu.'?view=full', $admin)->assertOk()
            ->assertJsonPath('days.0.moments.3.advice.0', 'Voor 6 vegi-eters is nog geen hoofdgerecht gekozen.');
        $this->putJson($menu.'/dishes/'.Str::uuid7(), [...$plan, 'group' => 'vegi', 'course' => 'main'], $admin)->assertNoContent();
        $this->putJson($menu.'/dishes/'.Str::uuid7(), [...$plan, 'course' => 'starter'], $admin)->assertNoContent();
        $this->getJson($menu.'?view=full', $admin)->assertOk()->assertJsonPath('days.0.moments.3.total', 59)
            ->assertJsonPath('days.0.moments.3.dishes.1.portions', 6)->assertJsonPath('days.0.moments.3.dishes.2.portions', 59)
            ->assertJsonPath('days.0.moments.3.advice', []);

        $fresh = collect($this->getJson($day.'/roster?date='.$date, $admin)->assertOk()->json('people'))->firstWhere('contactId', $vegis[0]);
        $this->putJson($day.'/attendance', ['date' => $date, 'changes' => [[
            'contact' => $fresh['contactId'], 'revision' => $fresh['revision'], 'time' => 'dinner', 'present' => false,
        ]]], $admin)->assertNoContent();

        $group = $this->group($this->viewer, []);
        app(OrganisationProjectAppAccess::class)->set($this->ctx($this->admin), KitchenAccess::APP, 'group', $group, true, 0);
        $this->grant('menu-reader', 'group', $group);
        $this->travelTo(CarbonImmutable::parse('2027-07-16T22:30:00Z'));
        $reader = $this->token($this->viewer, [KitchenAccess::OPEN, KitchenAccess::TOTALS, KitchenAccess::MENU, KitchenAccess::REPORT_NAMES]);
        $this->getJson($menu.'?view=today', $reader)->assertOk()->assertJsonPath('today', $date)->assertJsonPath('view', 'today')
            ->assertJsonCount(1, 'days')->assertJsonPath('days.0.moments.3.total', 58)->assertJsonPath('days.0.moments.3.dishes.0.portions', 53)
            ->assertJsonPath('days.0.moments.3.dishes.1.portions', 5)->assertJsonPath('days.0.moments.3.dishes.2.portions', 58)
            ->assertJsonPath('canPlan', false)->assertJsonPath('canNamesReport', false)->assertJsonPath('canNeedsDetail', false)->assertDontSee('Proefeter privaat');
        $this->getJson($menu.'/print?view=full', $reader)->assertOk()->assertJsonPath('print', true)
            ->assertJsonCount(14, 'days')->assertJsonPath('sheet', null)->assertDontSee('Proefeter privaat');
        $this->getJson($api.'/reports/dietary-needs/'.$this->project.'?date='.$date.'&time=dinner', $reader)->assertForbidden();
        $this->getJson($api.'/projects/'.$this->project.'/day/details?date='.$date.'&time=dinner&category=needs', $reader)->assertForbidden();
        $web = '/organisations/'.$this->tenant->id.'/kitchen/projects/'.$this->project.'/menu';
        $this->actingAs($this->viewer)->get($web)->assertInertia(fn (Assert $page) => $page->component('kitchen/menu')->where('view', 'today')
            ->has('days.0.moments', 6)->where('days.0.moments.1.time', 'morning-snack')->where('days.0.moments.4.time', 'dinner'));
        $this->get($web.'/print?view=full')->assertDontSee('Proefeter privaat')->assertInertia(fn (Assert $page) => $page
            ->component('kitchen/menu')->where('print', true)->has('days', 14)
            ->has('days.0.moments', 6)->where('days.0.moments.1.time', 'morning-snack')->where('days.0.moments.4.time', 'dinner'));
    }

    public function test_shared_substances_confirmed_archive_recent_changes_and_two_year_retention(): void
    {
        $token = $this->adminToken();
        $base = $this->api();
        $diners = $base.'/projects/'.$this->project.'/diners';
        $contact = $this->person('Eli', $token);
        $profile = $base.'/contacts/'.$contact.'/diet';
        $invalid = ['revision' => null, 'wishes' => [], 'needs' => [['substance' => 'ontbreekt', 'type' => 'allergy']]];
        $this->putJson($profile, $invalid, $token)->assertUnprocessable();
        $needs = [['substance' => 'milk', 'type' => 'allergy'], ['substance' => 'sesame', 'type' => 'intolerance']];
        $this->putJson($profile, ['revision' => null, 'wishes' => ['vegetarian'], 'needs' => $needs, 'instruction' => 'Oude instructie'], $token)->assertNoContent();
        $revision = $this->getJson($profile, $token)->assertOk()->assertJsonPath('profile.expiresOn', '2029-07-01')->assertJsonPath('profile.details.needs.0.name', 'Melk')->json('profile.revision');
        $this->assertDatabaseMissing('mutation_audit', ['operation' => 'kitchen.contacts.diet_confirmed', 'resource_id' => $contact]);
        $this->getJson($this->contacts().'/'.$contact.'/extensions/kampilo.kitchen.contacts.diet', $token)->assertOk()
            ->assertJsonPath('data.diet.needs.0.name', 'Melk');
        $this->putJson($diners.'/people/'.$contact, ['revision' => null, 'child' => true, 'useContact' => true, 'projectInstruction' => 'Bevestigd voor dit kamp'], $token)->assertNoContent();
        $this->patchJson($base.'/configuration/substances/milk', ['archived' => true, 'version' => 0], $token)->assertNoContent();
        $this->putJson($profile, ['revision' => $revision, 'wishes' => ['vegetarian'], 'needs' => $needs, 'instruction' => 'Nieuwe instructie'], $token)->assertNoContent();
        $this->getJson($diners, $token)->assertOk()->assertJsonPath('people.0.changed', true)->assertJsonPath('people.0.instruction', 'Oude instructie');
        $fresh = $this->person('Andere eter', $token);
        $this->putJson($diners.'/people/'.$fresh, ['revision' => null, 'child' => false, 'useContact' => false, 'wishes' => [], 'needs' => [$needs[0]]], $token)->assertUnprocessable();
        $this->putJson($diners.'/people/'.Str::uuid(), ['revision' => null, 'child' => false, 'useContact' => false, 'wishes' => ['halal'], 'needs' => []], $token)->assertNotFound();

        $web = '/organisations/'.$this->tenant->id;
        $this->actingAs($this->admin)->get($web.'/projects/'.$this->project)->assertInertia(fn (Assert $page) => $page->component('projects/show')
            ->has('projectPanels', 0));
        $this->get($web.'/kitchen/projects/'.$this->project.'/diners')->assertRedirect($web.'/kitchen/projects/'.$this->project.'/day');
        app(ProjectRecords::class)->setArchived($this->ctx($this->admin), $this->project, 1, true);
        $this->getJson($diners, $token)->assertForbidden();
        $this->getJson($diners.'?archive=1', $token)->assertOk()->assertJsonPath('people', null);
        $this->grantArchiveNames();
        $this->getJson($diners.'?archive=1', $token)->assertOk()->assertJsonPath('people.0.instruction', 'Oude instructie')
            ->assertJsonPath('people.0.changed', false)->assertJsonPath('people.0.needs.0.name', 'Melk');
        $this->putJson($diners.'/count', ['ordinary' => 7, 'version' => 0], $token)->assertForbidden();

        $this->travelTo(CarbonImmutable::parse('2029-07-12T10:00:00Z'));
        $newToken = $this->adminToken();
        $this->getJson($diners.'?archive=1', $newToken)->assertOk()->assertJsonPath('counts.expired', true)->assertJsonPath('counts.total', null)->assertJsonPath('people', null);
        $this->getJson($profile, $newToken)->assertOk()->assertJsonPath('profile.revision', null);
        $this->artisan('kitchen:purge-expired-diets')->assertSuccessful();
        $this->assertDatabaseCount('kitchen_eaters', 0);
        $this->assertDatabaseCount('kitchen_contact_diets', 0);
    }

    public function test_warning_comes_thirty_days_before_expiry_and_confirmation_renews_a_contact_and_archived_project(): void
    {
        $this->grantArchiveNames();
        $token = $this->adminToken();
        $base = $this->api();
        $diners = $base.'/projects/'.$this->project.'/diners';
        $retention = $base.'/configuration/retention';
        $inbox = '/organisations/'.$this->tenant->id.'/notifications';
        $contact = $this->person('Noor', $token);
        $profile = $base.'/contacts/'.$contact.'/diet';
        $this->putJson($profile, ['revision' => null, 'wishes' => ['vegetarian'], 'needs' => []], $token)->assertNoContent();
        $this->confirm($diners, $contact, ['vegetarian'], [], $token);
        app(ProjectRecords::class)->setArchived($this->ctx($this->admin), $this->project, 1, true);
        $this->actingAs($this->admin)->get($inbox)->assertInertia(fn (Assert $page) => $page->has('notices', 0));

        $this->travelTo(CarbonImmutable::parse('2029-06-01T10:00:00Z'));
        $token = $this->adminToken();
        $this->get($inbox)->assertInertia(fn (Assert $page) => $page->has('notices', 1)
            ->where('notices.0.title', 'Voedingsgegevens bereiken binnenkort hun wisdatum'))->assertDontSee('Noor Voorbeeldkind');
        $this->getJson($retention.'?view=contact', $token)->assertOk()->assertJsonPath('items.0.id', $contact)
            ->assertJsonPath('items.0.expiresOn', '2029-07-01');
        $this->putJson($retention.'/contact/'.$contact, ['expiresOn' => '2029-07-02'], $token)->assertConflict();
        $this->putJson($retention.'/contact/'.$contact, ['expiresOn' => '2029-07-01'], $token)->assertNoContent();
        $this->putJson($retention.'/contact/'.$contact, ['expiresOn' => '2029-07-01'], $token)->assertConflict();
        $this->getJson($profile, $token)->assertOk()->assertJsonPath('profile.expiresOn', '2031-06-01');
        $this->get($inbox)->assertInertia(fn (Assert $page) => $page->has('notices', 0));

        $this->travelTo(CarbonImmutable::parse('2029-06-12T10:00:00Z'));
        $token = $this->adminToken();
        $viewer = $this->token($this->viewer, [KitchenAccess::OPEN, KitchenAccess::TOTALS, KitchenAccess::RETENTION]);
        $this->getJson($retention.'?view=project', $viewer)->assertForbidden();
        $this->putJson($retention.'/project/'.$this->project, ['expiresOn' => '2029-07-12'], $viewer)->assertForbidden();
        $this->get($inbox)->assertInertia(fn (Assert $page) => $page->has('notices', 1));
        $this->getJson($retention.'?view=project', $token)->assertOk()->assertJsonPath('items.0.id', $this->project)
            ->assertJsonPath('items.0.expiresOn', '2029-07-12');
        $this->putJson($retention.'/project/'.$this->project, ['expiresOn' => '2029-07-12'], $token)->assertNoContent();
        $this->assertDatabaseHas('kitchen_project_retention', ['project_id' => $this->project, 'expires_on' => '2031-06-12']);
        $this->get($inbox)->assertInertia(fn (Assert $page) => $page->has('notices', 0));

        $this->travelTo(CarbonImmutable::parse('2029-07-12T10:00:00Z'));
        $this->artisan('kitchen:purge-expired-diets')->assertSuccessful();
        $this->getJson($diners.'?archive=1', $this->adminToken())->assertOk()->assertJsonPath('counts.special', 1)
            ->assertJsonPath('people.0.name', 'Noor Voorbeeldkind');
    }

    public function test_crew_addition_is_idempotent_and_does_not_assign_login_or_project_role(): void
    {
        $headers = $this->adminToken();
        $api = $this->api();
        $first = $this->person('Robin', $headers);
        $second = $this->person('Robin', $headers);
        $role = $this->group($this->admin, []);
        $databaseRole = DB::table('organisation_roles')->where('public_id', $role)->value('id');
        $databaseContact = DB::table('contacts')->where('public_id', $first)->value('id');
        DB::table('contact_group_assignments')->insert(['organisation_id' => $this->tenant->id,
            'contact_id' => $databaseContact, 'role_id' => $databaseRole, 'created_at' => now(), 'updated_at' => now()]);
        $base = $api.'/projects/'.$this->project.'/crew';
        $this->getJson($base.'/candidates?group='.$role, $headers)->assertOk()->assertJsonPath('items.0.id', $first);
        $this->getJson($base.'/candidates?search='.rawurlencode('Robin Voorbeeldkind'), $headers)
            ->assertOk()->assertJsonCount(2, 'items')
            ->assertJsonFragment(['id' => $first, 'name' => 'Robin Voorbeeldkind'])
            ->assertJsonFragment(['id' => $second, 'name' => 'Robin Voorbeeldkind']);
        $this->postJson($base.'/preview', ['rows' => [['name' => 'Robin Voorbeeldkind'], ['contactId' => $first], ['contactId' => $first]],
            'apps' => [KitchenAccess::APP]], $headers)->assertOk()->assertJsonPath('rows.0.status', 'invalid')
            ->assertJsonCount(2, 'rows.0.matches')->assertJsonPath('rows.1.status', 'new')->assertJsonPath('rows.2.status', 'duplicate');
        $payload = ['contacts' => [$first, $first, $second], 'apps' => [KitchenAccess::APP]];
        $this->postJson($base.'/participants', $payload, $headers)->assertNoContent();
        $this->postJson($base.'/participants', $payload, $headers)->assertNoContent();
        $this->assertDatabaseCount('project_crew', 2);
        $this->assertDatabaseCount('project_crew_apps', 2);
        $this->assertDatabaseMissing('memberships', ['organisation_id' => $this->tenant->id, 'contact_id' => $databaseContact]);

        $records = app(ProjectRecords::class);
        $context = $this->ctx($this->admin);
        $type = $records->saveType($context, ['name' => 'Weekend', 'app_ids' => []]);
        $other = $records->create($context, ['name' => 'Weekend', 'type_id' => $type, 'starts_on' => '2027-07-16', 'ends_on' => '2027-07-18',
            'status' => 'active', 'submission_id' => (string) Str::uuid()]);
        $otherCrew = '/api/v1/organisations/'.$this->tenant->id.'/projects/'.$other.'/crew';
        $this->postJson($otherCrew.'/participants', ['contacts' => [$first], 'apps' => []], $headers)->assertNoContent();
        $this->assertDatabaseCount('project_crew', 3);
        $this->assertDatabaseCount('project_crew_apps', 2);

        $participant = (string) DB::table('project_crew')->where('project_id', $this->project)->where('contact_id', $first)->value('public_id');
        $this->patchJson($base.'/participation', ['app' => KitchenAccess::APP, 'enabled' => false,
            'items' => [['id' => $participant, 'version' => 1]]], $headers)->assertNoContent();
        $this->postJson($base.'/participants', $payload, $headers)->assertNoContent();
        $this->assertDatabaseHas('project_crew_apps', ['participant_id' => $participant, 'enabled' => false]);
        $this->assertDatabaseHas('project_crew', ['project_id' => $other, 'contact_id' => $first, 'version' => 1]);
        $this->patchJson($base.'/participants/'.$participant.'/archive', ['version' => 1, 'archived' => true], $headers)->assertConflict();
        $this->patchJson($base.'/participants/'.$participant.'/archive', ['version' => 2, 'archived' => true], $headers)->assertNoContent();
        $this->assertDatabaseHas('project_crew_apps', ['participant_id' => $participant, 'enabled' => false]);
        $this->patchJson($base.'/participants/'.$participant.'/archive', ['version' => 3, 'archived' => false], $headers)->assertNoContent();
        $this->assertDatabaseHas('project_crew', ['public_id' => $participant, 'archived_at' => null, 'version' => 4]);

        $viewer = $this->token($this->viewer, [KitchenAccess::OPEN, KitchenAccess::TOTALS]);
        $this->getJson($base, $viewer)->assertForbidden();
        $this->postJson($base.'/participants', $payload, $viewer)->assertForbidden();
        $this->actingAs($this->viewer)->get('/organisations/'.$this->tenant->id.'/kitchen/projects/'.$this->project.'/crew')->assertForbidden();
        $this->getJson($base.'?app=kampilo.project-finance', $headers)->assertForbidden();
        $this->patchJson($base.'/participation', ['app' => KitchenAccess::APP, 'enabled' => true, 'items' => [['id' => $participant, 'version' => 4]]], $viewer)->assertForbidden();

        $otherOrg = Organisation::query()->create(['name' => 'Andere Crew-vereniging']);
        $this->getJson(str_replace($this->tenant->id, $otherOrg->id, $base), $headers)->assertUnauthorized();
        $deny = $this->group($this->admin, []);
        $denyId = DB::table('organisation_roles')->where('public_id', $deny)->value('id');
        DB::table('role_permissions')->insert(['organisation_id' => $this->tenant->id, 'role_id' => $denyId,
            'permission' => KitchenAccess::PEOPLE, 'effect' => 'DENY']);
        $this->getJson($base, $headers)->assertForbidden();
        DB::table('role_permissions')->where('role_id', $denyId)->delete();
        DB::table('project_apps')->where('project_id', $this->project)->where('app_id', KitchenAccess::APP)->update(['enabled' => false]);
        $this->getJson($base, $headers)->assertForbidden();
        $this->assertDatabaseCount('project_crew_apps', 2);
        DB::table('project_apps')->where('project_id', $this->project)->where('app_id', KitchenAccess::APP)->update(['enabled' => true]);
        $this->getJson($base, $headers)->assertOk()->assertJsonPath('appTotal', 1);
        $this->assertDatabaseHas('project_crew_apps', ['participant_id' => $participant, 'enabled' => false]);
    }

    public function test_crew_diets_and_presence_control_portions_and_reports(): void
    {
        $headers = $this->adminToken();
        $api = $this->api();
        $base = $api.'/projects/'.$this->project;
        $date = '2027-07-12';
        $day = '?date='.$date;
        $dinner = $day.'&time=dinner';
        $lunch = $day.'&time=lunch';
        $report = $api.'/reports/servings/'.$this->project;
        DB::table('projects')->where('organisation_id', $this->tenant->id)->where('public_id', $this->project)
            ->update(['ends_on' => '2027-07-14']);
        $this->putJson($base.'/diners/count', ['ordinary' => 24, 'version' => 0], $headers)->assertNoContent();
        $this->putJson($base.'/diners/count', ['date' => $date, 'time' => 'dinner', 'ordinary' => 31, 'version' => 0], $headers)->assertNoContent();
        $this->putJson($base.'/diners/count', ['date' => $date, 'time' => 'lunch', 'ordinary' => 0, 'version' => 0], $headers)->assertNoContent();

        $ordinary = $this->person('Alex', $headers);
        $vegi = $this->person('Robin', $headers);
        $intolerance = $this->person('Mila', $headers);
        $outside = $this->person('Sas', $headers);
        $this->putJson($api.'/contacts/'.$vegi.'/diet', ['revision' => null, 'wishes' => ['vegan'], 'needs' => []], $headers)->assertNoContent();
        $this->putJson($api.'/contacts/'.$intolerance.'/diet', ['revision' => null, 'wishes' => ['vegetarian'],
            'needs' => [['substance' => 'milk', 'type' => 'intolerance']]], $headers)->assertNoContent();
        $this->postJson($base.'/crew/participants', ['contacts' => [$ordinary, $vegi, $intolerance], 'apps' => [KitchenAccess::APP]], $headers)->assertNoContent();
        $kompas = '/api/v1/organisations/'.$this->tenant->id.'/projects/'.$this->project.'/crew';
        $this->postJson($kompas.'/participants', ['contacts' => [$outside], 'apps' => []], $headers)->assertNoContent();

        $this->getJson($report, $headers)->assertOk()->assertJsonPath('counts.ordinary', 24)->assertJsonPath('counts.total', 26);
        $this->getJson($report.$dinner, $headers)->assertOk()->assertJsonPath('counts.ordinary', 31)->assertJsonPath('counts.total', 33);
        $this->getJson($report.$lunch, $headers)->assertOk()->assertJsonPath('counts.ordinary', 0)->assertJsonPath('counts.total', 2);

        $participants = DB::table('project_crew')->where('project_id', $this->project)->pluck('public_id', 'contact_id');
        $settings = $base.'/crew-meals';
        $this->getJson($settings, $headers)->assertOk()->assertJsonCount(3, 'people')
            ->assertJsonFragment(['contactId' => $intolerance, 'automatic' => true, 'selection' => 'needs'])
            ->assertJsonFragment(['contactId' => $vegi, 'automatic' => true, 'selection' => 'vegi']);
        $this->putJson($settings.'/people/'.$participants[$intolerance], ['category' => null, 'version' => 0], $headers)->assertNoContent();
        $this->getJson($report.$lunch, $headers)->assertOk()->assertJsonPath('counts.needs', 1)->assertJsonPath('counts.total', 2);
        $this->putJson($settings.'/people/'.$participants[$outside], ['category' => 'vegi', 'version' => 0], $headers)->assertNotFound();
        $this->putJson($settings.'/people/'.$participants[$vegi], ['category' => 'needs', 'version' => 0], $headers)->assertUnprocessable();
        $this->putJson($settings.'/people/'.$participants[$vegi], ['category' => 'vegi', 'version' => 0], $headers)->assertNoContent();
        $this->putJson($settings.'/people/'.$participants[$intolerance], ['category' => 'vegi', 'version' => 1], $headers)->assertNoContent();
        $this->putJson($settings.'/people/'.$participants[$vegi], ['category' => null, 'version' => 0], $headers)->assertConflict();
        $this->getJson($report.$dinner, $headers)->assertOk()->assertJsonPath('counts.ordinary', 31)
            ->assertJsonPath('counts.vegi', 1)->assertJsonPath('counts.needs', 1)->assertJsonPath('counts.total', 33);
        $this->getJson($report.$lunch, $headers)->assertOk()->assertJsonPath('counts.ordinary', 0)->assertJsonPath('counts.total', 2);
        $this->getJson($api.'/reports/dietary-needs/'.$this->project.$lunch, $headers)->assertOk()->assertJsonCount(2, 'people')
            ->assertJsonMissing(['contactId' => $ordinary])->assertJsonFragment(['substance' => 'milk', 'name' => 'Melk', 'type' => 'intolerance']);
        $this->getJson($base.'/day/details'.$lunch.'&category=needs', $headers)
            ->assertOk()->assertJsonCount(1, 'people')->assertJsonPath('people.0.contactId', $intolerance);

        $participant = (string) $participants[$vegi];
        $this->putJson($settings.'/attendance', ['participant' => $participant, 'date' => $date, 'present' => true, 'version' => 0], $headers)->assertNoContent();
        $this->putJson($settings.'/attendance', ['participant' => $participant, 'date' => $date, 'time' => 'dinner', 'present' => false, 'version' => 1], $headers)->assertNoContent();
        $this->getJson($base.'/day'.$day, $headers)->assertOk()->assertJsonPath('rows.3.counts.total', 32);
        $this->getJson($report.$lunch, $headers)->assertOk()->assertJsonPath('counts.total', 2);
        $recipe = (string) Str::uuid7();
        $this->putJson($api.'/recipes/'.$recipe, ['name' => 'Rijst', 'preparation' => 'Kook.', 'baseServings' => 2, 'version' => 0,
            'ingredients' => [['name' => 'Rijst', 'amount' => '100', 'unit' => 'g']]], $headers)->assertCreated();
        $this->putJson($base.'/menu/dishes/'.Str::uuid7(), ['date' => $date, 'time' => 'dinner', 'recipe' => $recipe,
            'recipeVersion' => 1, 'fixed' => null, 'version' => 0], $headers)->assertNoContent();
        $this->getJson($base.'/menu/print'.$dinner, $headers)->assertOk()->assertJsonPath('sheet.dishes.0.portions', 32);

        $withIntolerance = (string) $participants[$intolerance];
        $this->putJson($settings.'/attendance', ['participant' => $withIntolerance, 'date' => $date, 'time' => 'lunch', 'present' => true, 'version' => 2], $headers)->assertNoContent();
        $this->putJson($settings.'/attendance', ['participant' => $withIntolerance, 'date' => $date, 'present' => false, 'version' => 3], $headers)->assertNoContent();
        $this->getJson($report.$lunch, $headers)->assertOk()->assertJsonPath('counts.needs', 0)->assertJsonPath('counts.total', 1);
        $this->getJson($report.$dinner, $headers)->assertOk()->assertJsonPath('counts.needs', 0)->assertJsonPath('counts.total', 31);
        $this->getJson($base.'/day/details'.$lunch.'&category=needs', $headers)->assertOk()->assertJsonCount(0, 'people');
        $this->getJson($report.'?date=2027-07-13&time=lunch', $headers)->assertOk()->assertJsonPath('counts.needs', 1)->assertJsonPath('counts.total', 26);
        $this->putJson($settings.'/attendance', ['participant' => $withIntolerance, 'date' => $date, 'present' => null, 'version' => 4], $headers)->assertNoContent();
        $this->getJson($report.$lunch, $headers)->assertOk()->assertJsonPath('counts.needs', 1)->assertJsonPath('counts.total', 2);

        $this->putJson($settings.'/people/'.$participant, ['category' => null, 'version' => 1], $headers)->assertNoContent();
        $this->patchJson($base.'/crew/participation', ['app' => KitchenAccess::APP, 'enabled' => false,
            'items' => [['id' => $participants[$intolerance], 'version' => 1]]], $headers)->assertNoContent();
        $this->getJson($report, $headers)->assertOk()->assertJsonPath('counts.total', 24);
        $this->getJson($report.$dinner, $headers)->assertOk()->assertJsonPath('counts.total', 31);
        $this->getJson($report.$lunch, $headers)->assertOk()->assertJsonPath('counts.total', 0);
        $this->assertDatabaseCount('project_crew', 4);
        $this->assertDatabaseCount('kitchen_eaters', 0);
    }

    public function test_web_report_respects_menu_access_and_exposes_a_fixed_total_below_the_current_attendance(): void
    {
        $api = $this->api();
        $headers = $this->adminToken();
        $base = '/organisations/'.$this->tenant->id.'/kitchen';
        $day = $base.'/projects/'.$this->project.'/day';
        $date = '2027-07-12';
        $this->actingAs($this->admin)->putJson($day.'/counts', [
            'date' => $date, 'changes' => [['time' => 'morning-snack', 'total' => 0, 'version' => 0]],
        ])->assertNoContent();

        $contact = $this->person('Robin', $headers);
        $this->putJson($api.'/contacts/'.$contact.'/diet', [
            'revision' => null, 'wishes' => ['vegetarian'], 'needs' => [],
        ], $headers)->assertNoContent();
        $this->postJson($api.'/projects/'.$this->project.'/crew/participants', [
            'contacts' => [$contact], 'apps' => [KitchenAccess::APP],
        ], $headers)->assertNoContent();

        $this->actingAs($this->admin)->get($day.'?date='.$date)->assertInertia(fn (Assert $page) => $page->component('kitchen/day')
            ->where('rows.1.time', 'morning-snack')->where('rows.1.counts.totalOverride', 0)
            ->where('rows.1.counts.special', 1)->where('rows.1.counts.total', 1)->missing('people'));
        $report = $base.'/reports/servings/'.$this->project.'?date='.$date.'&time=morning-snack';
        $this->get($report)->assertInertia(fn (Assert $page) => $page->component('kitchen/index')
            ->where('canMenu', true)->where('date', $date)->where('time', 'morning-snack')
            ->where('counts.totalOverride', 0)->where('counts.special', 1)->where('counts.total', 1)->where('people', null));
        $this->actingAs($this->viewer)->get($report)->assertInertia(fn (Assert $page) => $page->component('kitchen/index')
            ->where('canMenu', false)->where('counts.total', 1)->where('people', null));
    }

    public function test_web_diners_uses_one_total_and_connect_is_the_only_diet_source(): void
    {
        $api = $this->api();
        $headers = $this->adminToken();
        $organisation = '/organisations/'.$this->tenant->id;
        $project = $organisation.'/kitchen/projects/'.$this->project;
        $date = '2027-07-12';
        $contact = $this->person('Lotte', $headers);
        $legacy = $this->person('Voormalige keukenlijst', $headers);
        $this->confirm($api.'/projects/'.$this->project.'/diners', $legacy, ['vegetarian'], [], $headers);

        $this->actingAs($this->admin)->putJson($organisation.'/contacts/'.$contact.'/diet', [
            'revision' => null, 'wishes' => ['vegetarian'], 'needs' => [['substance' => 'milk', 'type' => 'intolerance']],
        ])->assertNoContent();
        $this->postJson($api.'/projects/'.$this->project.'/crew/participants', ['contacts' => [$contact], 'apps' => [KitchenAccess::APP]], $headers)->assertNoContent();

        $changes = [['time' => 'dinner', 'total' => 24, 'version' => 0]];
        $this->putJson($project.'/day/counts', ['date' => $date, 'changes' => $changes])->assertNoContent();
        $this->get($project.'/day?date='.$date)->assertInertia(fn (Assert $page) => $page->component('kitchen/day')
            ->where('rows.4.counts.total', 24)->where('rows.4.counts.totalOverride', 24)
            ->missing('rows.4.counts.needs')->missing('canRoster')->missing('substances'));
        $report = $api.'/reports/servings/'.$this->project.'?date='.$date.'&time=dinner';
        $this->getJson($report, $headers)->assertOk()->assertJsonPath('counts.ordinary', 23)
            ->assertJsonPath('counts.needs', 1)->assertJsonPath('counts.vegi', 0)->assertJsonPath('counts.total', 24);
        $this->putJson($project.'/day/counts', ['date' => $date, 'changes' => [
            ['time' => 'dinner', 'total' => 0, 'version' => 1],
        ]])->assertUnprocessable();
        $this->putJson($project.'/day/people/'.$contact, [])->assertNotFound();
        $this->get($project.'/day/details?date='.$date.'&time=dinner&category=needs')->assertNotFound();
        $this->get($project.'/crew-meals')->assertInertia(fn (Assert $page) => $page->component('kitchen/crew-meals')
            ->where('people.0.contactId', $contact)->where('people.0.name', 'Lotte Voorbeeldkind')
            ->missing('people.0.category')->missing('canEdit'));
        $this->putJson($project.'/diners/people/'.$contact, [])->assertNotFound();
        $this->putJson($api.'/projects/'.$this->project.'/diners/people/'.$contact, [
            'revision' => null, 'child' => false, 'useContact' => false,
        ], $headers)->assertConflict();

        $participant = DB::table('project_crew')->where('organisation_id', $this->tenant->id)->where('contact_id', $contact)->value('public_id');
        $this->putJson($project.'/crew-meals/attendance', [
            'participant' => $participant, 'date' => $date, 'time' => 'dinner', 'present' => false, 'version' => 0,
        ])->assertNoContent();
        $this->getJson($report, $headers)->assertOk()->assertJsonPath('counts.ordinary', 24)
            ->assertJsonPath('counts.needs', 0)->assertJsonPath('counts.total', 24);
        $this->assertDatabaseCount('kitchen_eaters', 1);

        $catalogue = $organisation.'/settings/basislijsten/voedingsstoffen';
        $this->get($organisation.'/settings')->assertInertia(fn (Assert $page) => $page->component('organisation-settings')
            ->where('cards.1.actions.0.href', $catalogue));
        $this->get($organisation.'/kitchen/configuration/substances')->assertRedirect($catalogue);
        $this->get($catalogue)->assertInertia(fn (Assert $page) => $page->component('kitchen/substances')->where('appWorkspace', null));
        $this->actingAs($this->viewer)->get($catalogue)->assertForbidden();
    }

    public function test_meal_popup_uses_current_portions_and_only_discloses_the_requested_names(): void
    {
        $api = $this->api();
        $headers = $this->adminToken();
        $date = '2027-07-12';
        $web = '/organisations/'.$this->tenant->id.'/kitchen/projects/'.$this->project;
        $crews = $api.'/projects/'.$this->project.'/crew/participants';
        $vegi = $this->person('Robin', $headers);
        $needs = $this->person('Mila', $headers);
        $ordinary = $this->person('Alex', $headers);
        $this->putJson($api.'/contacts/'.$vegi.'/diet', ['revision' => null, 'wishes' => ['vegetarian'], 'needs' => []], $headers)->assertNoContent();
        $this->putJson($api.'/contacts/'.$needs.'/diet', [
            'revision' => null, 'wishes' => ['vegetarian'], 'needs' => [['substance' => 'milk', 'type' => 'intolerance']],
        ], $headers)->assertNoContent();
        $this->postJson($crews, ['contacts' => [$vegi, $needs, $ordinary], 'apps' => [KitchenAccess::APP]], $headers)->assertNoContent();

        $this->actingAs($this->admin)->putJson($web.'/day/counts', ['date' => $date, 'changes' => [
            ['time' => 'breakfast', 'total' => 20, 'version' => 0],
        ]])->assertNoContent();
        $breakfast = $web.'/day/meal?date='.$date.'&time=breakfast&scope=';
        $this->getJson($breakfast.'all')->assertOk()->assertExactJson([
            'counts' => ['ordinary' => 18, 'vegi' => 1, 'needs' => 1, 'undecided' => 0, 'total' => 20],
            'people' => ['vegi' => ['Robin Voorbeeldkind'], 'needs' => ['Mila Voorbeeldkind']],
        ]);
        $this->getJson($breakfast.'vegi')->assertOk()->assertExactJson([
            'counts' => ['vegi' => 1], 'people' => ['vegi' => ['Robin Voorbeeldkind']],
        ]);
        $this->getJson($breakfast.'needs')->assertOk()->assertExactJson([
            'counts' => ['needs' => 1], 'people' => ['needs' => ['Mila Voorbeeldkind']],
        ]);
        $this->getJson($breakfast.'ordinary')->assertOk()->assertExactJson([
            'counts' => ['ordinary' => 18], 'people' => null,
        ]);

        $participant = DB::table('project_crew')->where('organisation_id', $this->tenant->id)->where('contact_id', $needs)->value('public_id');
        $this->putJson($web.'/crew-meals/attendance', [
            'participant' => $participant, 'date' => $date, 'time' => 'breakfast', 'present' => false, 'version' => 0,
        ])->assertNoContent();
        $this->getJson($breakfast.'needs')->assertOk()->assertExactJson(['counts' => ['needs' => 0], 'people' => ['needs' => []]]);
        $this->getJson($web.'/day/meal?date='.$date.'&time=lunch&scope=needs')->assertOk()
            ->assertJsonPath('people.needs.0', 'Mila Voorbeeldkind');

        $this->actingAs($this->viewer)->get($web.'/day')->assertInertia(fn (Assert $page) => $page->component('kitchen/day')
            ->where('days.0.totals.breakfast', 20)->where('days.0.groups.breakfast.ordinary', 19)
            ->where('days.0.groups.breakfast.vegi', 1)->where('days.0.groups.breakfast.needs', 0)
            ->where('days.0.groups.lunch.needs', 1)->has('days.0.groups.lunch', 3)
            ->missing('people')->missing('days.0.people'));
        $this->actingAs($this->viewer)->getJson($breakfast.'all')->assertOk()
            ->assertJsonPath('counts.total', 20)->assertJsonPath('people', null)
            ->assertDontSee('Robin Voorbeeldkind')->assertDontSee('Mila Voorbeeldkind');
    }

    /** @param array<string,string> $headers */
    private function planServiceMain(array $headers, string $name, ?string $group): string
    {
        $api = $this->api();
        $recipe = (string) Str::uuid7();
        $dish = (string) Str::uuid7();
        $this->putJson($api.'/recipes/'.$recipe, [
            'name' => $name, 'preparation' => 'Bak de burgers.', 'baseServings' => 50, 'version' => 0,
            'ingredients' => [['name' => $name, 'amount' => '100', 'unit' => 'stuks']],
        ], $headers)->assertCreated();
        $this->putJson($api.'/projects/'.$this->project.'/menu/dishes/'.$dish, [
            'date' => '2027-07-12', 'time' => 'dinner', 'recipe' => $recipe, 'recipeVersion' => 1,
            'group' => $group, 'course' => 'main', 'fixed' => null, 'version' => 0,
        ], $headers)->assertNoContent();

        return $dish;
    }

    /** @return array{mila:string,robin:string,participant:string,ordinary:string,first:string,second:string} */
    private function serviceDinner(): array
    {
        $headers = $this->adminToken();
        $api = $this->api();
        $project = $api.'/projects/'.$this->project;
        $web = '/organisations/'.$this->tenant->id.'/kitchen/projects/'.$this->project;
        $date = '2027-07-12';
        $mila = $this->person('Mila', $headers);
        $robin = $this->person('Robin', $headers);
        $this->putJson($api.'/contacts/'.$mila.'/diet', [
            'revision' => null, 'wishes' => ['vegetarian'], 'instruction' => 'Markeer portie A',
            'needs' => [['substance' => 'peanuts', 'type' => 'allergy'], ['substance' => 'milk', 'type' => 'intolerance']],
        ], $headers)->assertNoContent();
        $this->putJson($api.'/contacts/'.$robin.'/diet', [
            'revision' => null, 'wishes' => [], 'needs' => [['substance' => 'soy', 'type' => 'allergy']],
        ], $headers)->assertNoContent();
        $this->postJson($project.'/crew/participants', ['contacts' => [$mila, $robin], 'apps' => [KitchenAccess::APP]], $headers)->assertNoContent();
        $participant = (string) DB::table('project_crew')->where('project_id', $this->project)->where('contact_id', $robin)->value('public_id');
        $this->putJson($project.'/crew-meals/attendance', [
            'participant' => $participant, 'date' => $date, 'time' => 'lunch', 'present' => false, 'version' => 0,
        ], $headers)->assertNoContent();
        $ordinary = $this->planServiceMain($headers, 'Proefburgers', 'ordinary');
        $first = $this->planServiceMain($headers, 'Proefburger A met soja', 'needs');
        $second = $this->planServiceMain($headers, 'Proefburger B', 'needs');
        $this->actingAs($this->admin)->putJson($web.'/day/counts', ['date' => $date, 'changes' => [
            ['time' => 'dinner', 'total' => 59, 'version' => 0],
        ]])->assertNoContent();

        return compact('mila', 'robin', 'participant', 'ordinary', 'first', 'second');
    }

    public function test_kitchen_service_keeps_the_page_anonymous_and_combines_the_selected_meal_with_present_crew_only(): void
    {
        ['mila' => $mila, 'robin' => $robin, 'participant' => $participant, 'first' => $first] = $this->serviceDinner();
        $web = '/organisations/'.$this->tenant->id.'/kitchen/projects/'.$this->project;
        $service = $web.'/service';
        $date = '2027-07-12';
        $this->get($web)->assertRedirect($service);
        $this->get($service)->assertOk()->assertDontSee('Voorbeeldkind')->assertDontSee('Markeer portie A')->assertDontSee($mila)
            ->assertInertia(fn (Assert $page) => $page->component('kitchen/menu')->where('service', true)
                ->where('date', $date)->where('time', 'dinner')->where('times', Meal::TIMES)->missing('people')
                ->where('appWorkspace.links.0.label', 'In de keuken')->where('appWorkspace.links.0.href', $service)
                ->where('appWorkspace.links.0.current', true)
                ->where('appWorkspace.reports.0.label', 'Aantallen per maaltijd')
                ->where('appWorkspace.reports.0.href', '/organisations/'.$this->tenant->id.'/kitchen/reports/servings/'.$this->project.'?date='.$date.'&time=dinner')
                ->where('appWorkspace.reports.1.label', 'Keukenblad')->where('appWorkspace.reports.1.href', $service.'?mode=cook')
                ->where('appWorkspace.reports.2.label', 'Voedingsnoden per persoon')->where('appWorkspace.reports.2.href', $service.'?mode=serve')
                ->where('appWorkspace.reports.3.label', 'Volledig kampmenu')->where('appWorkspace.reports.3.href', $web.'/menu/print?view=full'));
        $this->get($service.'?date='.$date.'&time=morning-snack')->assertInertia(fn (Assert $page) => $page
            ->where('date', $date)->where('time', 'morning-snack')->missing('people'));
        $selection = 'date='.$date.'&time=dinner';
        $this->get($service.'?mode=serve&'.$selection)->assertDontSee('Voorbeeldkind')->assertInertia(fn (Assert $page) => $page
            ->where('appWorkspace.links.0.href', $service.'?'.$selection)->where('appWorkspace.links.0.current', false)
            ->where('appWorkspace.reports.1.href', $service.'?mode=cook&'.$selection)
            ->where('appWorkspace.reports.2.href', $service.'?mode=serve&'.$selection)->where('appWorkspace.reports.2.current', true)
            ->where('appWorkspace.reports.3.href', $web.'/menu/print?view=full'));

        $meal = $service.'/meal?date='.$date.'&time=';
        $dinner = $this->getJson($meal.'dinner')->assertOk()->assertJsonPath('expired', false)->assertJsonPath('totalOverride', 59)
            ->assertJsonPath('sheet.total', 59)->assertJsonPath('sheet.groups.ordinary', 57)
            ->assertJsonPath('sheet.groups.vegi', 0)->assertJsonPath('sheet.groups.needs', 2)
            ->assertJsonCount(3, 'sheet.dishes')->assertJsonPath('sheet.dishes.0.name', 'Proefburgers')
            ->assertJsonPath('sheet.dishes.0.portions', 57)->assertJsonPath('sheet.dishes.0.ingredients.0.quantity', 114)
            ->assertJsonCount(2, 'people')->assertJsonStructure(['people' => ['*' => [
                'key', 'name', 'mealChoice', 'wishes', 'otherWish', 'needs', 'instruction', 'projectInstruction', 'changed',
            ]]])
            ->assertDontSee('contactId')->assertDontSee($mila)->assertDontSee($robin)->assertDontSee($participant);
        $this->assertTrue($dinner->headers->hasCacheControlDirective('no-store'));
        $this->assertStringNotContainsString('Voorbeeldkind', json_encode($dinner->json('sheet'), JSON_THROW_ON_ERROR));
        $people = array_column($dinner->json('people'), null, 'name');
        $a = $people['Mila Voorbeeldkind'];
        $b = $people['Robin Voorbeeldkind'];
        foreach ([$a, $b] as $person) {
            $this->assertIsString($person['key']);
            $this->assertNotSame('', $person['key']);
            $this->assertSame('needs', $person['mealChoice']);
            $this->assertFalse($person['changed']);
        }
        $this->assertNotSame($a['key'], $b['key']);
        $this->assertSame(['vegetarian'], $a['wishes']);
        $this->assertSame('Markeer portie A', $a['instruction']);
        $this->assertEqualsCanonicalizing([
            ['substance' => 'peanuts', 'name' => 'Pinda’s', 'type' => 'allergy'],
            ['substance' => 'milk', 'name' => 'Melk', 'type' => 'intolerance'],
        ], $a['needs']);
        $this->assertSame([], $b['wishes']);
        $this->assertEquals([['substance' => 'soy', 'name' => 'Soja', 'type' => 'allergy']], $b['needs']);
        $this->assertSame(['Soja'], $b['conflicts'][$first]);

        $lunch = $this->getJson($meal.'lunch')->assertOk()->assertJsonPath('totalOverride', null)->assertJsonPath('sheet.total', 1)
            ->assertJsonCount(0, 'sheet.dishes')->assertJsonCount(1, 'people')->assertJsonPath('people.0.name', 'Mila Voorbeeldkind')
            ->assertDontSee('Robin Voorbeeldkind')->assertDontSee('Soja');
        $this->assertNotSame($a['key'], $lunch->json('people.0.key'));
        $this->get($web.'/menu/print?date='.$date.'&time=dinner')->assertOk()
            ->assertDontSee('Voorbeeldkind')->assertDontSee('Markeer portie A')->assertDontSee($mila);
    }

    public function test_inclusive_meal_total_keeps_the_legacy_list_split_without_crew(): void
    {
        $headers = $this->adminToken();
        $contact = $this->person('Lotte', $headers);
        $this->confirm($this->api().'/projects/'.$this->project.'/diners', $contact, ['vegetarian'], [], $headers);
        $this->planServiceMain($headers, 'Gewone burger', 'ordinary');
        $this->planServiceMain($headers, 'Groenteburger', 'vegi');
        $web = '/organisations/'.$this->tenant->id.'/kitchen/projects/'.$this->project;
        $date = '2027-07-12';
        $this->actingAs($this->admin)->putJson($web.'/day/counts', ['date' => $date, 'changes' => [
            ['time' => 'dinner', 'total' => 0, 'version' => 0],
        ]])->assertUnprocessable();
        $this->putJson($web.'/day/counts', ['date' => $date, 'changes' => [
            ['time' => 'dinner', 'total' => 59, 'version' => 0],
        ]])->assertNoContent();
        $this->getJson($web.'/service/meal?date='.$date.'&time=dinner')->assertOk()
            ->assertJsonPath('sheet.total', 59)->assertJsonPath('sheet.groups.ordinary', 58)->assertJsonPath('sheet.groups.vegi', 1)
            ->assertJsonPath('people.0.mealChoice', 'vegi')
            ->assertJsonPath('sheet.dishes.0.portions', 58)->assertJsonPath('sheet.dishes.1.portions', 1);
    }

    public function test_two_automatic_mains_for_everyone_require_a_choice_even_without_special_diets(): void
    {
        $headers = $this->adminToken();
        $first = $this->planServiceMain($headers, 'Eerste optie', null);
        $this->planServiceMain($headers, 'Tweede optie', null);
        $web = '/organisations/'.$this->tenant->id.'/kitchen/projects/'.$this->project;
        $date = '2027-07-12';
        $this->actingAs($this->admin)->putJson($web.'/day/counts', ['date' => $date, 'changes' => [
            ['time' => 'dinner', 'total' => 59, 'version' => 0],
        ]])->assertNoContent();
        $state = $this->getJson($web.'/service/meal?date='.$date.'&time=dinner')->assertOk()
            ->assertJsonPath('sheet.review', true)->assertJsonPath('people', [])
            ->assertJsonPath('sheet.dishes.0.portions', null)->assertJsonPath('sheet.dishes.1.portions', null);
        $this->putJson($web.'/service/meal', [
            'date' => $date, 'time' => 'dinner', 'version' => $state->json('version'), 'stamp' => $state->json('stamp'),
            'assignments' => [], 'ordinary' => $first, 'checked' => true,
        ])->assertOk()->assertJsonPath('confirmed', true)->assertJsonPath('sheet.review', false)
            ->assertJsonPath('sheet.dishes.0.portions', 59)->assertJsonPath('sheet.dishes.1.portions', 0);
    }

    public function test_kitchen_service_splits_two_alternatives_once_per_person_and_reopens_a_changed_meal(): void
    {
        $dishes = $this->serviceDinner();
        $web = '/organisations/'.$this->tenant->id.'/kitchen/projects/'.$this->project;
        $url = $web.'/service/meal';
        $moment = ['date' => '2027-07-12', 'time' => 'dinner'];
        $dinner = $url.'?'.http_build_query($moment);
        $initial = $this->getJson($dinner)->assertOk()->assertJsonPath('confirmed', false)
            ->assertJsonPath('sheet.review', true)
            ->assertJsonPath('sheet.dishes.1.portions', null)->assertJsonPath('sheet.dishes.2.portions', null);
        $keys = array_column($initial->json('people'), 'key', 'name');
        $assignments = [
            ['key' => $keys['Mila Voorbeeldkind'], 'dish' => $dishes['first']],
            ['key' => $keys['Robin Voorbeeldkind'], 'dish' => $dishes['second']],
        ];
        $input = $moment + [
            'stamp' => $initial->json('stamp'), 'version' => $initial->json('version'), 'checked' => true,
            'ordinary' => $dishes['ordinary'], 'assignments' => $assignments,
        ];
        $this->putJson($url, [...$input, 'checked' => false])->assertUnprocessable();
        $this->putJson($url, [...$input, 'assignments' => [$assignments[0]]])->assertUnprocessable();
        $this->putJson($url, [...$input, 'assignments' => [$assignments[0], $assignments[0]]])->assertUnprocessable();
        $this->putJson($url, [...$input, 'assignments' => [
            $assignments[0], ['key' => $keys['Robin Voorbeeldkind'], 'dish' => $dishes['first']],
        ]])->assertUnprocessable();
        $this->putJson($url, $input)->assertOk()->assertJsonPath('confirmed', true)
            ->assertJsonPath('version', $input['version'] + 1)->assertJsonPath('ordinary', $dishes['ordinary']);
        $this->putJson($url, $input)->assertConflict();
        $saved = $this->getJson($dinner)->assertOk()->assertJsonPath('confirmed', true)
            ->assertJsonPath('sheet.dishes.0.portions', 57)->assertJsonPath('sheet.dishes.1.portions', 1)
            ->assertJsonPath('sheet.dishes.2.portions', 1)->assertJsonPath('sheet.dishes.2.ingredients.0.quantity', 2);
        $this->assertEqualsCanonicalizing($assignments, $saved->json('assignments'));
        $this->getJson($web.'/menu/print?'.http_build_query($moment))->assertOk()
            ->assertJsonPath('sheet.dishes.1.portions', 1)->assertJsonPath('sheet.dishes.2.portions', 1)
            ->assertDontSee('Voorbeeldkind')->assertDontSee($assignments[0]['key'])->assertDontSee($assignments[1]['key']);
        $shopping = $this->getJson($web.'/purchases')->assertOk()->assertDontSee('Voorbeeldkind')
            ->assertDontSee($assignments[0]['key'])->assertDontSee($assignments[1]['key']);
        $this->assertEquals(['Proefburgers' => 114, 'Proefburger A met soja' => 2, 'Proefburger B' => 2],
            array_column($shopping->json('menuItems'), 'needed', 'name'));
        $this->getJson($url.'?date=2027-07-12&time=lunch')->assertOk()->assertJsonPath('confirmed', false)
            ->assertJsonPath('assignments', [])->assertJsonPath('ordinary', null);

        $this->putJson($web.'/day/counts', ['date' => $moment['date'], 'changes' => [
            ['time' => 'dinner', 'total' => 120, 'version' => 1],
        ]])->assertNoContent();
        $this->getJson($dinner)->assertOk()->assertJsonPath('sheet.total', 120)->assertJsonPath('sheet.groups.ordinary', 118)
            ->assertJsonPath('confirmed', false)->assertJsonPath('stale', true)
            ->assertJsonPath('sheet.dishes.1.portions', null)->assertJsonPath('sheet.dishes.2.ingredients.0.quantity', null)
            ->assertJsonPath('assignments', [])->assertJsonPath('ordinary', null);
        $this->putJson($url, [...$input, 'version' => $saved->json('version'), 'stamp' => $saved->json('stamp')])->assertConflict();
    }

    public function test_kitchen_service_checks_menu_totals_and_each_private_permission_on_every_request(): void
    {
        $headers = $this->adminToken();
        $contact = $this->person('Noor', $headers);
        $this->confirm($this->api().'/projects/'.$this->project.'/diners', $contact, ['vegetarian'], [
            ['substance' => 'milk', 'type' => 'intolerance'],
        ], $headers);
        $web = '/organisations/'.$this->tenant->id.'/kitchen/projects/'.$this->project;
        $service = $web.'/service';
        $meal = $service.'/meal?date=2027-07-12&time=dinner';
        $this->actingAs($this->viewer)->get($service)->assertForbidden();
        $this->getJson($meal)->assertForbidden()->assertDontSee('Noor');
        $reader = $this->group($this->viewer, []);
        app(OrganisationProjectAppAccess::class)->set($this->ctx($this->admin), KitchenAccess::APP, 'group', $reader, true, 0);
        $this->grant('menu-reader', 'group', $reader);
        $this->get($service)->assertInertia(fn (Assert $page) => $page->where('service', true)
            ->where('date', '2027-07-12')->where('time', 'breakfast')->missing('people')
            ->has('appWorkspace.reports', 3)->where('appWorkspace.reports.1.label', 'Keukenblad')
            ->where('appWorkspace.reports.2.label', 'Volledig kampmenu'));
        $this->getJson($meal)->assertOk()->assertJsonPath('sheet.total', 1)->assertJsonPath('people', null)
            ->assertJsonPath('canSave', false)->assertJsonMissingPath('assignments')->assertJsonMissingPath('stamp')
            ->assertDontSee('Noor')->assertDontSee('milk')->assertDontSee($contact);

        $this->actingAs($this->admin)->getJson($meal)->assertOk()->assertJsonPath('people.0.name', 'Noor Voorbeeldkind');
        $group = $this->group($this->admin, []);
        $role = DB::table('organisation_roles')->where('organisation_id', $this->tenant->id)->where('public_id', $group)->value('id');
        foreach ([KitchenAccess::PEOPLE, KitchenAccess::NAMES, KitchenAccess::REPORT_NAMES] as $permission) {
            $deny = ['organisation_id' => $this->tenant->id, 'role_id' => $role, 'permission' => $permission, 'effect' => 'DENY'];
            DB::table('role_permissions')->insert($deny);
            $this->getJson($meal)->assertOk()->assertJsonPath('sheet.total', 1)->assertJsonPath('people', null)
                ->assertDontSee('Noor')->assertDontSee('milk')->assertDontSee($contact);
            DB::table('role_permissions')->where($deny)->delete();
        }
        $this->getJson($meal)->assertOk()->assertJsonPath('people.0.name', 'Noor Voorbeeldkind');
        DB::table('role_permissions')->insert(['organisation_id' => $this->tenant->id, 'role_id' => $role,
            'permission' => KitchenAccess::TOTALS, 'effect' => 'DENY']);
        $this->get($service)->assertForbidden();
        $this->getJson($meal)->assertForbidden()->assertDontSee('Noor');
    }

    public function test_kitchen_service_requires_both_edit_and_plan_to_confirm_assignments(): void
    {
        $headers = $this->adminToken();
        $project = $this->api().'/projects/'.$this->project;
        $contact = $this->person('Lotte', $headers);
        $this->confirm($project.'/diners', $contact, ['vegetarian'], [], $headers);
        $dish = $this->planServiceMain($headers, 'Veggieburger', 'vegi');
        $moment = ['date' => '2027-07-12', 'time' => 'dinner'];

        $url = '/organisations/'.$this->tenant->id.'/kitchen/projects/'.$this->project.'/service/meal';
        $dinner = $url.'?'.http_build_query($moment);
        $state = $this->actingAs($this->admin)->getJson($dinner)->assertOk()
            ->assertJsonPath('people.0.mealChoice', 'vegi')->assertJsonPath('sheet.dishes.0.portions', 1);
        $input = $moment + [
            'stamp' => $state->json('stamp'), 'version' => $state->json('version'), 'checked' => true, 'ordinary' => null,
            'assignments' => [['key' => $state->json('people.0.key'), 'dish' => $dish]],
        ];
        $group = $this->group($this->admin, []);
        $role = DB::table('organisation_roles')->where('organisation_id', $this->tenant->id)->where('public_id', $group)->value('id');
        foreach ([KitchenAccess::PLAN, KitchenAccess::EDIT] as $permission) {
            $deny = ['organisation_id' => $this->tenant->id, 'role_id' => $role, 'permission' => $permission, 'effect' => 'DENY'];
            DB::table('role_permissions')->insert($deny);
            $this->getJson($dinner)->assertOk()->assertJsonPath('people.0.name', 'Lotte Voorbeeldkind')->assertJsonPath('canSave', false);
            $this->putJson($url, $input)->assertForbidden()->assertDontSee('Lotte Voorbeeldkind');
            DB::table('role_permissions')->where($deny)->delete();
        }
        $this->putJson($url, $input)->assertOk()->assertJsonPath('confirmed', true)->assertJsonPath('version', $input['version'] + 1);
    }

    public function test_kitchen_service_rejects_invalid_meals_and_hides_expired_profiles(): void
    {
        $headers = $this->adminToken();
        $contact = $this->person('Eli', $headers);
        $this->confirm($this->api().'/projects/'.$this->project.'/diners', $contact, ['vegan'], [], $headers);
        $meal = '/organisations/'.$this->tenant->id.'/kitchen/projects/'.$this->project.'/service/meal';
        $this->actingAs($this->admin);
        foreach (['', '?date=2027-07-12', '?time=dinner', '?date=2027-07-12&time=unknown',
            '?date=2027-07-11&time=dinner', '?date=2027-07-13&time=dinner', '?date=2027-02-31&time=dinner'] as $query) {
            $this->getJson($meal.$query)->assertUnprocessable()->assertDontSee('Eli Voorbeeldkind');
        }
        $dinner = $meal.'?date=2027-07-12&time=dinner';
        $this->get($dinner)->assertStatus(406)->assertDontSee('Eli Voorbeeldkind');
        $this->getJson($dinner)->assertOk()->assertJsonPath('expired', false)->assertJsonPath('people.0.name', 'Eli Voorbeeldkind');
        $this->travelTo(CarbonImmutable::parse('2029-07-12T10:00:00Z'));
        $this->getJson($dinner)->assertOk()->assertJsonPath('expired', true)->assertJsonPath('people', null)
            ->assertDontSee('Eli Voorbeeldkind')->assertDontSee('vegan')->assertDontSee($contact);
    }

    private function grantArchiveNames(): void
    {
        $updated = DB::table('project_role_definitions')->where('organisation_id', $this->tenant->id)
            ->where('app_id', KitchenAccess::APP)->where('role_key', 'archive-reader')->where('version', 1)
            ->update(['permissions' => json_encode([KitchenAccess::TOTALS, KitchenAccess::NAMES, KitchenAccess::PEOPLE, KitchenAccess::ARCHIVE], JSON_THROW_ON_ERROR), 'version' => 2]);
        $this->assertSame(1, $updated);
    }

    /** @param list<string> $wishes
     * @param  list<array{substance:string,type:string}>  $needs
     * @param  array<string,string>  $headers
     */
    private function confirm(string $diners, string $contact, array $wishes, array $needs, array $headers): void
    {
        $this->putJson($diners.'/people/'.$contact, ['revision' => null, 'child' => true, 'useContact' => false, 'wishes' => $wishes, 'needs' => $needs], $headers)->assertNoContent();
    }

    /** @param array<string,string> $headers */
    private function person(string $name, array $headers): string
    {
        return $this->postJson($this->contacts().'/name-only', ['kind' => 'person', 'firstName' => $name, 'lastName' => 'Voorbeeldkind',
            'locale' => 'nl', 'idempotencyKey' => (string) Str::uuid()], $headers)->assertCreated()->json('data.id');
    }

    private function member(User $user): string
    {
        return (string) Membership::query()->create(['organisation_id' => $this->tenant->id, 'user_id' => $user->id, 'status' => 'active'])->public_id;
    }

    /** @param list<string> $permissions */
    private function group(User $user, array $permissions): string
    {
        $role = OrganisationRole::query()->create(['organisation_id' => $this->tenant->id, 'name' => 'Proef '.Str::uuid()]);
        $member = DB::table('memberships')->where('organisation_id', $this->tenant->id)->where('user_id', $user->id)->value('id');
        DB::table('membership_roles')->insert(['organisation_id' => $this->tenant->id, 'membership_id' => $member, 'role_id' => $role->id]);
        foreach ($permissions as $permission) {
            DB::table('role_permissions')->insert(['organisation_id' => $this->tenant->id, 'role_id' => $role->id, 'permission' => $permission]);
        }

        return (string) $role->public_id;
    }

    private function grant(string $role, string $kind, string $subject, ?string $project = null): void
    {
        $app = app(ProjectAppRegistry::class)->get(KitchenAccess::APP);
        $this->assertNotNull($app);
        app(ProjectRoles::class)->set($this->ctx($this->admin), $app, $project ?? $this->project, $kind, $subject, $role, 0);
    }

    /** @return array<string,string> */
    private function adminToken(): array
    {
        return $this->token($this->admin, [...$this->permissions, KitchenAccess::OPEN, KitchenAccess::TOTALS, KitchenAccess::COUNTS,
            KitchenAccess::NAMES, KitchenAccess::EDIT, KitchenAccess::REPORT_NAMES, KitchenAccess::ARCHIVE,
            KitchenAccess::PEOPLE, KitchenAccess::ROSTER, KitchenAccess::ATTENDANCE, KitchenAccess::CREW_PARTICIPATION, KitchenAccess::MENU, KitchenAccess::PLAN], true);
    }

    /** @param list<string> $permissions
     * @return array<string,string>
     */
    private function token(User $actor, array $permissions, bool $mfa = false): array
    {
        $actor->refresh();
        $id = (string) Str::uuid();
        $client = ['id' => $id, 'organisation_id' => $this->tenant->id, 'user_id' => $actor->id, 'name' => 'Keukenproef', 'status' => 'active',
            'account_auth_version' => $actor->api_auth_version, 'permissions' => json_encode($permissions, JSON_THROW_ON_ERROR), 'expires_at' => now()->addHour(),
            'created_at' => now(), 'updated_at' => now()];
        if ($mfa) {
            $client += ['mfa_verified_until' => now()->addMinutes(10), 'mfa_configuration_digest' => app(PrivilegedMfa::class)->configuration($actor)];
        }
        DB::table('api_clients')->insert($client);
        $plain = Str::random(40);
        $resource = (new CoreAccessToken)->forceFill(['tokenable_type' => $actor->getMorphClass(), 'tokenable_id' => $actor->id, 'name' => 'Keukenproef',
            'token' => hash('sha256', $plain), 'abilities' => $permissions, 'expires_at' => now()->addHour(), 'organisation_id' => $this->tenant->id, 'api_client_id' => $id]);
        $resource->save();

        return ['Authorization' => 'Bearer '.$resource->id.'|'.$plain];
    }

    private function ctx(User $actor): ExecutionContext
    {
        return new ExecutionContext($actor->id, $this->tenant->id, (string) Str::uuid());
    }

    private function contacts(): string
    {
        return '/api/v1/organisations/'.$this->tenant->id.'/contact-catalog';
    }

    private function api(): string
    {
        return '/api/v1/organisations/'.$this->tenant->id.'/kitchen';
    }
}

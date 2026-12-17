<?php

namespace Tests\Projects\Feature;

use App\Apps\InstalledApp;
use App\Apps\InstalledApps;
use App\Apps\OrganisationProjectAppAccess;
use App\Models\CoreAccessToken;
use App\Models\Membership;
use App\Models\Organisation;
use App\Models\OrganisationRole;
use App\Models\User;
use App\Security\CentralPermissionRegistry;
use App\Security\PrivilegedMfa;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Route;
use Illuminate\Support\Str;
use Inertia\Inertia;
use Inertia\Testing\AssertableInertia as Assert;
use Kampilo\Contracts\ExecutionContext;
use Kampilo\Contracts\PermissionDefinition;
use Kampilo\Contracts\ProjectApp;
use Kampilo\Contracts\ProjectAppAccess;
use Kampilo\Contracts\ProjectAppRegistry;
use Kampilo\Contracts\ProjectAuthorization;
use Kampilo\Contracts\ProjectWorkspace;
use Kampilo\Projects\ProjectRecords;
use Kampilo\Projects\ProjectRoles;
use ReflectionProperty;
use Tests\TestCase;

final class ProjectRolesTest extends TestCase
{
    use RefreshDatabase;

    private const KITCHEN = 'kampilo.kitchen';

    private const FINANCE = 'kampilo.project-finance';

    private const ROOT = 'core.permissions.manage';

    private Organisation $tenant;

    private User $admin;

    private User $dirk;

    private string $adminSubject;

    private string $dirkSubject;

    private string $summer;

    private string $week;

    /** @var array<string,ProjectApp> */
    private array $fixtures = [];

    /** @var list<string> */
    private array $changes = [];

    protected function setUp(): void
    {
        parent::setUp();
        $this->withoutVite();
        config(['app.debug' => false]);
        $this->installFixtures();
        $this->tenant = Organisation::query()->create(['name' => 'Vereniging projectproeven']);
        $this->admin = User::factory()->create(['two_factor_secret' => encrypt(Str::random(32)), 'two_factor_confirmed_at' => now()]);
        $this->dirk = User::factory()->create(['two_factor_secret' => encrypt(Str::random(32)), 'two_factor_confirmed_at' => now()]);
        $this->adminSubject = $this->join($this->admin, 'Beheerder');
        $this->dirkSubject = $this->join($this->dirk, 'Dirk');
        $grants = [self::ROOT, ProjectRecords::READ, ProjectRecords::MANAGE, ProjectRecords::MANAGE_TYPES];
        foreach ($this->fixtures as $app) {
            $grants[] = $app->manageRoles;
            $grants[] = $app->delegateAll;
        }
        $this->group($this->admin, $grants);
        foreach ([ProjectRecords::APP, self::KITCHEN, self::FINANCE] as $appId) {
            $this->enableApp($this->tenant, $appId);
        }
        foreach ($this->fixtures as $app) {
            $this->access()->set($this->ctx($this->admin), $app->id, 'user', $this->adminSubject, true, 0);
        }
        $records = app(ProjectRecords::class);
        $type = $records->saveType($this->ctx($this->admin), ['name' => 'Kamp', 'app_ids' => [self::KITCHEN, self::FINANCE]]);
        $weekType = $records->saveType($this->ctx($this->admin), ['name' => 'Inleefweek', 'app_ids' => [self::FINANCE]]);
        $this->summer = $this->create($records, $this->tenant, $type, 'Zomerkamp');
        $this->week = $this->create($records, $this->tenant, $weekType, 'Inleefweek');
    }

    public function test_dirk_opens_two_apps_and_can_only_act_in_the_project_and_app_granted(): void
    {
        $base = $this->web();
        $accessPage = $base.'/settings/app-access';
        $this->actingAs($this->admin)->put($accessPage, $this->centralInput(self::KITCHEN))->assertStatus(303);
        $this->withMfa();
        $this->get($accessPage.'?app='.self::KITCHEN)->assertInertia(fn (Assert $page) => $page->component('organisation-app-access')->has('apps', 3));
        $this->put($accessPage, $this->centralInput(self::KITCHEN))->assertRedirect();
        $this->put($accessPage, $this->centralInput(self::FINANCE))->assertRedirect();
        $this->actingAs($this->dirk);
        $this->getJson($base.'/app-launcher')->assertOk()->assertJsonCount(2, 'apps');
        $this->getJson($base.'/kitchen')->assertOk()->assertJsonCount(0, 'items');
        $this->getJson($base.'/project-finance')->assertOk()->assertJsonCount(0, 'items');

        $this->withMfa();
        $roles = $base.'/kitchen/configuration/project-roles/'.$this->summer;
        $this->get($roles)->assertInertia(fn (Assert $page) => $page->component('projects/project-roles')->where('configuration.project.name', 'Zomerkamp'));
        $this->put($roles, ['kind' => 'user', 'subject' => $this->dirkSubject, 'role' => 'planner', 'version' => 0])->assertRedirect();
        $this->get($base.'/projects/'.$this->summer.'/team')->assertInertia(fn (Assert $page) => $page->component('projects/team')
            ->where('appWorkspace.sections.1.label', 'Projectbeheer')
            ->where('appWorkspace.sections.1.items.1.href', $base.'/projects/'.$this->summer.'/team')
            ->where('appWorkspace.sections.1.items.1.current', true)
            ->where('assignments.0.subjectLabel', 'Dirk')->where('assignments.0.editUrl', $roles.'?kind=user&subject='.$this->dirkSubject));

        $this->actingAs($this->dirk);
        $this->getJson($base.'/kitchen')->assertOk()->assertJsonPath('items.0.id', $this->summer)->assertJsonCount(1, 'items');
        $this->patchJson($base.'/kitchen/fixture/'.$this->summer.'/menu')->assertNoContent();
        $this->patchJson($base.'/kitchen/fixture/'.$this->summer.'/counts')->assertNoContent();
        $this->getJson($base.'/kitchen/fixture/'.$this->summer.'/export')->assertOk();
        $this->getJson($base.'/project-finance')->assertOk()->assertJsonCount(0, 'items');
        $this->postJson($base.'/project-finance/fixture/'.$this->summer.'/receipt')->assertForbidden();
        $this->grantRole(self::FINANCE, $this->week, 'user', $this->dirkSubject, 'submitter');
        $this->getJson($base.'/project-finance')->assertOk()->assertJsonPath('items.0.id', $this->week)->assertJsonCount(1, 'items');
        $this->postJson($base.'/project-finance/fixture/'.$this->week.'/receipt')->assertNoContent();
        $this->assertSame(['menu', 'counts', 'receipt'], $this->changes);
        $this->actingAs($this->admin)->getJson($base.'/kitchen/fixture/'.$this->summer.'/read')->assertForbidden();
    }

    public function test_navigation_switches_projects_and_lists_only_openable_apps_and_destinations(): void
    {
        $base = $this->web();
        $kitchen = $base.'/kitchen/projects';
        $finance = $base.'/project-finance/projects';
        $summer = $kitchen.'/'.$this->summer;
        $report = $base.'/kitchen/reports/meal-counts/'.$this->summer;
        $this->group($this->dirk, [ProjectRecords::READ]);
        foreach (array_keys($this->fixtures) as $id) {
            $this->access()->set($this->ctx($this->admin), $id, 'user', $this->dirkSubject, true, 0);
        }
        $this->actingAs($this->dirk)->getJson($base.'/app-launcher')->assertOk()->assertJsonFragment(['href' => $kitchen]);
        $this->get($kitchen)->assertInertia(fn (Assert $page) => $page->component('projects/workspace')->has('projects.items', 0)
            ->where('navigationSection.section', self::KITCHEN)->has('appWorkspace.configuration', 0)->has('appWorkspace.reports', 0));

        $records = app(ProjectRecords::class);
        $type = $records->saveType($this->ctx($this->admin), ['name' => 'Eendaags', 'app_ids' => [self::KITCHEN]]);
        $second = $this->create($records, $this->tenant, $type, 'Kookdag');
        $this->grantRole(self::KITCHEN, $this->summer, 'user', $this->dirkSubject, 'planner');
        $this->grantRole(self::KITCHEN, $second, 'user', $this->dirkSubject, 'reader');
        $this->grantRole(self::FINANCE, $this->week, 'user', $this->dirkSubject, 'submitter');

        $this->get($base.'/projects/'.$this->summer.'/apps')->assertInertia(fn (Assert $page) => $page->component('projects/show')
            ->where('appWorkspace.project.id', $this->summer)->has('appWorkspace.projectApps', 1)->where('appWorkspace.projectApps.0.href', $summer)
            ->where('appWorkspace.links.0.href', $base.'/projects/'.$this->summer)
            ->where('appWorkspace.sections.0.items.0.href', $base.'/projects')
            ->has('appWorkspace.sections.1.items', 1)->where('appWorkspace.sections.1.items.0.current', true)
            ->where('appWorkspace.configuration.0.href', $base.'/projects/configuration/types'));
        $this->get($base.'/projects/configuration/types')->assertInertia(fn (Assert $page) => $page->component('projects/types-list')
            ->where('appWorkspace.configuration.0.current', true));
        $this->get($summer)->assertInertia(fn (Assert $page) => $page->component('projects/workspace')->where('selectedProject.id', $this->summer)
            ->has('appWorkspace.switches', 2)->where('appWorkspace.switches', fn ($switches): bool => collect($switches)->contains('href', $kitchen.'/'.$second))
            ->where('appWorkspace.reports.0.href', $report));
        $this->get($kitchen.'/'.$second)->assertInertia(fn (Assert $page) => $page->where('selectedProject.name', 'Kookdag')->has('appWorkspace.reports', 0));
        $this->get($report)->assertHeader('Cache-Control', 'no-store, private')->assertInertia(fn (Assert $page) => $page->component('projects/workspace')
            ->where('selectedProject.id', $this->summer)->where('appWorkspace.reports.0.current', true));
        $this->get($base.'/kitchen/reports/meal-counts/'.$second)->assertForbidden();
        $this->get($finance.'/'.$this->summer)->assertForbidden();
        $this->get($base.'/projects/'.$this->week)->assertInertia(fn (Assert $page) => $page->has('appWorkspace.projectApps', 1)
            ->where('appWorkspace.projectApps.0.href', $finance.'/'.$this->week));
        $this->get($base.'/bookkeeping/projects')->assertNotFound();
        $other = Organisation::query()->create(['name' => 'Andere vereniging']);
        $this->get('/organisations/'.$other->id.'/kitchen/projects/'.$this->summer)->assertNotFound();

        $this->access()->set($this->ctx($this->admin), self::KITCHEN, 'user', $this->dirkSubject, false, 1);
        $this->get($report)->assertForbidden();
        $this->get($summer)->assertForbidden();
        $this->get($base.'/projects/'.$this->summer)->assertInertia(fn (Assert $page) => $page->has('appWorkspace.projectApps', 0));
    }

    public function test_role_configuration_keeps_its_url_context_without_granting_a_workspace_screen(): void
    {
        $this->actingAs($this->admin);
        $base = $this->web().'/kitchen';
        $url = $base.'/configuration/project-roles/'.$this->summer;
        $this->get($url)->assertInertia(fn (Assert $page) => $page->where('appWorkspace.project.id', $this->summer)
            ->where('appWorkspace.configuration.0.href', $url)->where('appWorkspace.configuration.0.current', true)
            ->has('appWorkspace.projectApps', 0)->has('appWorkspace.links', 0));
        $this->get($base.'/projects/'.$this->summer)->assertForbidden();
    }

    public function test_live_revocations_archives_activation_and_tenant_isolation(): void
    {
        $ctx = $this->ctx($this->admin);
        $base = $this->web().'/kitchen/fixture/'.$this->summer;
        $this->access()->set($ctx, self::KITCHEN, 'user', $this->dirkSubject, true, 0);
        $this->grantRole(self::KITCHEN, $this->summer, 'user', $this->dirkSubject, 'planner');
        $this->actingAs($this->dirk)->getJson($base.'/read')->assertOk();
        $this->access()->set($ctx, self::KITCHEN, 'user', $this->dirkSubject, false, 1);
        $this->getJson($base.'/read')->assertForbidden();
        $this->patchJson($base.'/counts')->assertForbidden();
        $this->grantRole(self::KITCHEN, $this->summer, 'user', $this->dirkSubject, null, 1);

        $group = $this->group($this->dirk, []);
        $this->access()->set($ctx, self::KITCHEN, 'group', (string) $group->public_id, true, 0);
        $this->assertTrue($this->access()->eligible($this->tenant->id, self::KITCHEN, 'user', $this->dirkSubject));
        $this->grantRole(self::KITCHEN, $this->summer, 'group', (string) $group->public_id, 'archivist');
        $this->getJson($base.'/read')->assertOk();
        $this->getJson($base.'/export')->assertForbidden();
        DB::table('membership_roles')->where('organisation_id', $this->tenant->id)->where('role_id', $group->id)->delete();
        $this->getJson($base.'/read')->assertForbidden();
        $member = DB::table('memberships')->where('organisation_id', $this->tenant->id)->where('user_id', $this->dirk->id)->value('id');
        DB::table('membership_roles')->insert(['organisation_id' => $this->tenant->id, 'membership_id' => $member, 'role_id' => $group->id]);

        $records = app(ProjectRecords::class);
        $records->updateApps($ctx, $this->summer, ['app_ids' => []], 1);
        $this->getJson($base.'/read')->assertForbidden();
        $records->updateApps($ctx, $this->summer, ['app_ids' => [self::KITCHEN]], 2);
        $this->getJson($base.'/read')->assertOk();
        $this->patchJson($base.'/counts')->assertForbidden();
        DB::table('organisation_apps')->where('organisation_id', $this->tenant->id)->where('app_id', self::KITCHEN)->update(['enabled' => false]);
        $this->getJson($base.'/read')->assertForbidden();
        DB::table('organisation_apps')->where('organisation_id', $this->tenant->id)->where('app_id', self::KITCHEN)->update(['enabled' => true]);

        $records->setArchived($ctx, $this->summer, 3, true);
        $this->getJson($base.'/read')->assertForbidden();
        $this->getJson($base.'/archive')->assertOk();
        $this->getJson($base.'/archive-export')->assertForbidden();
        $this->patchJson($base.'/counts')->assertForbidden();
        $records->setArchived($ctx, $this->summer, 4, false);
        $this->getJson($base.'/read')->assertOk();
        $this->grantRole(self::KITCHEN, $this->summer, 'group', (string) $group->public_id, null, 1);
        $records->setArchived($ctx, $this->summer, 5, true);
        $records->setArchived($ctx, $this->summer, 6, false);
        $this->getJson($base.'/read')->assertForbidden();
        $this->assertDatabaseCount('project_role_assignments', 2);

        $other = Organisation::query()->create(['name' => 'Andere projectvereniging']);
        $this->join($this->admin, 'Beheerder andere vereniging', $other);
        $this->group($this->admin, [ProjectRecords::READ, ProjectRecords::MANAGE, ProjectRecords::MANAGE_TYPES], $other);
        $this->enableApp($other, ProjectRecords::APP);
        $type = $records->saveType($this->ctx($this->admin, $other), ['name' => 'Kamp', 'app_ids' => []]);
        $foreign = $this->create($records, $other, $type, 'Afgeschermd');
        $this->getJson($this->web().'/kitchen/fixture/'.$foreign.'/read')->assertNotFound()->assertDontSee('Afgeschermd');
    }

    public function test_delegation_has_a_project_and_action_ceiling_and_api_credentials_keep_their_scope(): void
    {
        $ctx = $this->ctx($this->admin);
        $app = $this->fixtures[self::KITCHEN];
        $this->group($this->dirk, [$app->manageRoles]);
        $this->access()->set($ctx, self::KITCHEN, 'user', $this->dirkSubject, true, 0);
        $this->grantRole(self::KITCHEN, $this->summer, 'user', $this->dirkSubject, 'reader');
        $newActor = User::factory()->create();
        $subject = $this->join($newActor, 'Noor');
        $this->access()->set($ctx, self::KITCHEN, 'user', $subject, true, 0);
        $dirk = $this->ctx($this->dirk);
        $this->assertSame($this->summer, app(ProjectRoles::class)->manageable($dirk, $app)['items'][0]->id);
        $this->assertSame(['reader'], array_keys(app(ProjectRoles::class)->configuration($dirk, $app, $this->summer)['roleOptions']));
        app(ProjectRoles::class)->set($dirk, $app, $this->summer, 'user', $subject, 'reader', 0);
        $this->assertDatabaseHas('project_role_assignments', ['subject_id' => $subject, 'role_key' => 'reader']);
        app(ProjectRecords::class)->updateApps($ctx, $this->week, ['app_ids' => [self::KITCHEN, self::FINANCE]], 1);
        $this->actingAs($this->dirk)->getJson($this->web().'/kitchen/configuration/project-roles/'.$this->week)->assertForbidden();
        $this->withMfa($this->dirk);
        $this->putJson($this->web().'/kitchen/configuration/project-roles/'.$this->summer, ['kind' => 'user', 'subject' => $subject, 'role' => 'planner', 'version' => 1])->assertForbidden();
        $this->grantRole(self::KITCHEN, $this->summer, 'user', $subject, 'planner', 1);
        $api = '/api/v1'.$this->web().'/kitchen/fixture/'.$this->summer;
        $this->withToken($this->token($newActor, ['fixture.kitchen.records.read']))->getJson($api.'/read')->assertOk();
        $this->patchJson($api.'/counts')->assertForbidden();
    }

    public function test_role_management_and_central_access_are_observed_on_the_api(): void
    {
        $app = $this->fixtures[self::KITCHEN];
        $auth = $this->token($this->admin, [self::ROOT, ProjectRecords::READ, ProjectRecords::MANAGE, $app->open, $app->manageRoles, $app->delegateAll], mfa: true);
        $base = '/api/v1'.$this->web();
        $accessPage = $base.'/settings/app-access';
        $roles = $base.'/kitchen/configuration/project-roles';
        $this->withToken($auth)->getJson($accessPage.'?app='.self::KITCHEN)->assertOk()->assertJsonCount(3, 'apps');
        $this->putJson($accessPage, $this->centralInput(self::KITCHEN))->assertNoContent();
        $this->getJson($roles)->assertOk()->assertJsonPath('projects.items.0.id', $this->summer);
        $this->getJson($roles.'/'.$this->summer)->assertOk()->assertJsonPath('configuration.project.id', $this->summer);
        $this->putJson($roles.'/'.$this->summer, ['kind' => 'user', 'subject' => $this->dirkSubject, 'role' => 'reader', 'version' => 0])->assertNoContent();
        $this->getJson($base.'/projects/'.$this->summer.'/team')->assertOk()->assertJsonPath('assignments.0.subjectLabel', 'Dirk');
    }

    private function installFixtures(): void
    {
        $this->fixtures = [
            self::KITCHEN => new ProjectApp(self::KITCHEN, 'kitchen', 'Proviand', 'fixture.kitchen.open', 'fixture.kitchen.roles.manage', 'fixture.kitchen.roles.delegate', 'fixture.kitchen.archive.read', [
                'reader' => ['label' => 'Lezer', 'actions' => ['fixture.kitchen.records.read' => 'Bekijk menu en aantallen']],
                'planner' => ['label' => 'Planner', 'actions' => ['fixture.kitchen.records.read' => 'Bekijk menu en aantallen', 'fixture.kitchen.menu.update' => 'Menu wijzigen', 'fixture.kitchen.counts.update' => 'Aantallen wijzigen', 'fixture.kitchen.export.read' => 'Rapport exporteren']],
                'archivist' => ['label' => 'Archieflezer', 'actions' => ['fixture.kitchen.records.read' => 'Bekijk menu en aantallen', 'fixture.kitchen.archive.read' => 'Bekijk archief']],
            ], ['fixture.kitchen.records.read'], [
                'fixture.kitchen.menu' => ['label' => 'Menu', 'action' => 'fixture.kitchen.records.read', 'group' => 'work'],
                'fixture.kitchen.meal-counts' => ['label' => 'Aantallen per maaltijd', 'action' => 'fixture.kitchen.export.read', 'group' => 'reports'],
            ]),
            self::FINANCE => new ProjectApp(self::FINANCE, 'project-finance', 'Kas', 'fixture.finance.open', 'fixture.finance.roles.manage', 'fixture.finance.roles.delegate', 'fixture.finance.archive.read', [
                'submitter' => ['label' => 'Indiener', 'actions' => ['fixture.finance.receipt.create' => 'Uitgave met bewijsstuk indienen']],
            ], destinations: [
                'fixture.finance.receipts' => ['label' => 'Uitgaven', 'action' => 'fixture.finance.receipt.create', 'group' => 'work'],
            ]),
        ];
        // Only this test process gets synthetic app registrations and routes.
        $installed = app(InstalledApps::class);
        $entries = array_column($installed->all(), null, 'id');
        $permissionRegistry = app(CentralPermissionRegistry::class);
        foreach ($this->fixtures as $app) {
            app(ProjectAppRegistry::class)->register($app);
            $entries[$app->id] = new InstalledApp($app->id, $app->name, '0.1.0', '/organisations/{organisation}/'.$app->slug.'/projects', $app->open, dependencies: [ProjectRecords::APP => '>=0.1.0']);
            $keys = [$app->open, $app->manageRoles, $app->delegateAll, $app->archiveRead];
            foreach ($app->roles as $role) {
                array_push($keys, ...array_keys($role['actions']));
            }
            $permissionRegistry->register($app->id, array_values(array_map(fn (string $key): PermissionDefinition => new PermissionDefinition((string) Str::uuid(), $app->id, $key, 'Projectproef', $key, $key), array_unique($keys))));
        }
        (new ReflectionProperty(InstalledApps::class, 'apps'))->setValue($installed, $entries);
        $permissionRegistry->synchronize();
        foreach ([
            ['fixture.kitchen.menu', self::KITCHEN, 'menu'],
            ['fixture.kitchen.meal-counts', self::KITCHEN, 'reports/meal-counts'],
            ['fixture.finance.receipts', self::FINANCE, 'receipts'],
        ] as [$name, $id, $path]) {
            $app = $this->fixtures[$id];
            Route::get('/organisations/{organisation}/'.$app->slug.'/'.$path.'/{project}', function (Request $request, string $organisation, string $project) use ($app, $name) {
                $context = $request->attributes->get('kampilo.context');
                app(ProjectAppAccess::class)->enter($context, $app, $app->open);
                $ref = app(ProjectAuthorization::class)->requireProject($context, $app->id, $project, $app->destinations[$name]['action']);

                return Inertia::render('projects/workspace', [
                    'organisation' => $request->attributes->get('kampilo.organisation'),
                    'app' => ['name' => $app->name, 'slug' => $app->slug],
                    'selectedProject' => $ref, 'projects' => null,
                    'appWorkspace' => app(ProjectWorkspace::class)->menu($context, $app->id, $ref, $name),
                ]);
            })->middleware('kampilo.web')->whereUuid('project')->name($name);
        }
        Route::getRoutes()->refreshNameLookups();
        foreach (['web', 'api'] as $transport) {
            foreach ($this->fixtures as $app) {
                $base = ($transport === 'api' ? '/api/v1' : '').'/organisations/{organisation}/'.$app->slug;
                Route::get($base, function (Request $request) use ($app) {
                    $context = $request->attributes->get('kampilo.context');
                    app(ProjectAppAccess::class)->enter($context, $app, $app->open);
                    $permission = $app->id === self::KITCHEN ? 'fixture.kitchen.records.read' : 'fixture.finance.receipt.create';

                    return response()->json(app(ProjectAuthorization::class)->projects($context, $app->id, $permission));
                })->middleware('kampilo.'.$transport);
                foreach ([['get', 'read', 'fixture.kitchen.records.read'], ['get', 'export', 'fixture.kitchen.export.read'],
                    ['get', 'archive', 'fixture.kitchen.records.read'], ['get', 'archive-export', 'fixture.kitchen.export.read'],
                    ['patch', 'counts', 'fixture.kitchen.counts.update'], ['patch', 'menu', 'fixture.kitchen.menu.update'], ['post', 'receipt', 'fixture.finance.receipt.create']] as [$method, $action, $key]) {
                    Route::$method($base.'/fixture/{project}/'.$action, function (Request $request, string $organisation, string $project) use ($app, $action, $key, $method) {
                        $context = $request->attributes->get('kampilo.context');
                        $ref = app(ProjectAuthorization::class)->requireProject($context, $app->id, $project, $key, str_starts_with($action, 'archive'));
                        if ($method === 'get') {
                            return response()->json(['id' => $ref->id]);
                        }
                        $this->changes[] = $action;

                        return response()->noContent();
                    })->middleware('kampilo.'.$transport);
                }
            }
        }
    }

    private function enableApp(Organisation $tenant, string $id): void
    {
        DB::table('organisation_apps')->insert(['organisation_id' => $tenant->id, 'app_id' => $id, 'enabled' => true, 'version' => 1, 'created_at' => now(), 'updated_at' => now()]);
        DB::table('organisation_entitlements')->insert(['organisation_id' => $tenant->id, 'app_id' => $id, 'status' => 'active', 'source' => 'test_fixture', 'valid_until' => now()->addDay(), 'created_at' => now(), 'updated_at' => now()]);
    }

    private function join(User $user, string $name, ?Organisation $tenant = null): string
    {
        $member = Membership::query()->create(['organisation_id' => ($tenant ?? $this->tenant)->id, 'user_id' => $user->id, 'status' => 'active']);
        $member->forceFill(['first_name' => $name])->save();

        return (string) $member->public_id;
    }

    /** @param list<string> $permissions */
    private function group(User $user, array $permissions, ?Organisation $tenant = null): OrganisationRole
    {
        $id = ($tenant ?? $this->tenant)->id;
        $member = DB::table('memberships')->where('organisation_id', $id)->where('user_id', $user->id)->value('id');
        $role = OrganisationRole::query()->create(['organisation_id' => $id, 'name' => 'Proef '.Str::uuid()]);
        DB::table('membership_roles')->insert(['organisation_id' => $id, 'membership_id' => $member, 'role_id' => $role->id]);
        foreach ($permissions as $permission) {
            DB::table('role_permissions')->insert(['organisation_id' => $id, 'role_id' => $role->id, 'permission' => $permission]);
        }

        return $role;
    }

    private function create(ProjectRecords $records, Organisation $tenant, string $type, string $name): string
    {
        return $records->create($this->ctx($this->admin, $tenant), ['name' => $name, 'type_id' => $type, 'starts_on' => '2027-07-12', 'ends_on' => '2027-07-12', 'status' => 'active', 'submission_id' => (string) Str::uuid()]);
    }

    private function withMfa(?User $actor = null): void
    {
        $actor ??= $this->admin;
        $this->actingAs($actor)->withSession([PrivilegedMfa::SESSION_KEY => [
            'user_id' => $actor->id, 'configuration' => app(PrivilegedMfa::class)->configuration($actor), 'verified_at' => now()->timestamp,
        ]]);
    }

    /** @return array{app:string,kind:string,subject:string,enabled:bool,version:int} */
    private function centralInput(string $app): array
    {
        return ['app' => $app, 'kind' => 'user', 'subject' => $this->dirkSubject, 'enabled' => true, 'version' => 0];
    }

    private function grantRole(string $app, string $project, string $kind, string $subject, ?string $role, int $version = 0): void
    {
        app(ProjectRoles::class)->set($this->ctx($this->admin), $this->fixtures[$app], $project, $kind, $subject, $role, $version);
    }

    private function access(): OrganisationProjectAppAccess
    {
        return app(OrganisationProjectAppAccess::class);
    }

    private function ctx(User $actor, ?Organisation $tenant = null): ExecutionContext
    {
        return new ExecutionContext($actor->id, ($tenant ?? $this->tenant)->id, (string) Str::uuid());
    }

    private function web(): string
    {
        return '/organisations/'.$this->tenant->id;
    }

    /** @param list<string> $permissions */
    private function token(User $actor, array $permissions, bool $mfa = false): string
    {
        $actor->refresh();
        $id = (string) Str::uuid();
        $client = ['id' => $id, 'organisation_id' => $this->tenant->id, 'user_id' => $actor->id, 'name' => 'Projectrollenproef', 'status' => 'active', 'account_auth_version' => $actor->api_auth_version, 'permissions' => json_encode($permissions, JSON_THROW_ON_ERROR), 'expires_at' => now()->addHour(), 'created_at' => now(), 'updated_at' => now()];
        if ($mfa) {
            $client += ['mfa_verified_until' => now()->addMinutes(10), 'mfa_configuration_digest' => app(PrivilegedMfa::class)->configuration($actor)];
        }
        DB::table('api_clients')->insert($client);
        $plain = Str::random(40);
        $token = (new CoreAccessToken)->forceFill(['tokenable_type' => $actor->getMorphClass(), 'tokenable_id' => $actor->id, 'name' => 'Projectrollenproef', 'token' => hash('sha256', $plain), 'abilities' => $permissions, 'expires_at' => now()->addHour(), 'organisation_id' => $this->tenant->id, 'api_client_id' => $id]);
        $token->save();

        return $token->id.'|'.$plain;
    }
}

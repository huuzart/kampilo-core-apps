<?php

namespace Kampilo\Projects;

use Illuminate\Support\ServiceProvider;
use Kampilo\Contracts\PermissionDefinition;
use Kampilo\Contracts\PermissionRegistry;
use Kampilo\Contracts\ProjectAuthorization;
use Kampilo\Contracts\ProjectDirectory;
use Kampilo\Contracts\ProjectPanelRegistry;
use Kampilo\Contracts\ProjectRoleAssignments;
use Kampilo\Contracts\ProjectWorkspace;
use Kampilo\Contracts\RolePresetDefinition;
use Kampilo\Contracts\RolePresetRegistry;
use Symfony\Component\Uid\Uuid;

final class ProjectsServiceProvider extends ServiceProvider
{
    public function register(): void
    {
        $this->app->bind(ProjectDirectory::class, ProjectRecords::class);
        $this->app->bind(ProjectAuthorization::class, ProjectRoles::class);
        $this->app->bind(ProjectRoleAssignments::class, ProjectRoles::class);
        $this->app->bind(ProjectWorkspace::class, Workspace::class);
        $this->app->singleton(ProjectPanelRegistry::class);
    }

    public function boot(PermissionRegistry $permissions, RolePresetRegistry $presets): void
    {
        $labels = [
            'projects.records.read' => ['Projecten bekijken', 'Bekijk projecten, projectsoorten en gekozen apps.'],
            'projects.records.manage' => ['Projecten beheren', 'Maak projecten aan en beheer hun fiche, apps en archief.'],
            'projects.types.manage' => ['Projectsoorten beheren', 'Beheer projectsoorten en hun voorgestelde apps.'],
        ];
        $definitions = [];
        foreach ($labels as $key => [$label, $description]) {
            $id = Uuid::v5(Uuid::fromString('6ba7b811-9dad-11d1-80b4-00c04fd430c8'), 'https://kampilo.be/contracts/projects/permissions/'.$key)->toRfc4122();
            $definitions[] = new PermissionDefinition($id, ProjectRecords::APP, $key, 'Kompas', $label, $description);
        }
        $permissions->register(ProjectRecords::APP, $definitions);
        $presets->register(ProjectRecords::APP, [
            new RolePresetDefinition('4dfbb043-679e-44ba-a3fc-6fc61c621454', ProjectRecords::APP, 'user', 'Gebruiker', 'Bekijk projecten binnen deze organisatie.', 1, ['projects.records.read']),
            new RolePresetDefinition('a900c09e-30da-47b6-9ff9-9dba3e809745', ProjectRecords::APP, 'admin', 'Beheerder', 'Beheer projecten en projectsoorten binnen deze organisatie.', 1, array_keys($labels)),
        ]);
        $this->loadMigrationsFrom(__DIR__.'/../database/migrations');
        $this->loadRoutesFrom(__DIR__.'/../routes/web.php');
        $this->loadRoutesFrom(__DIR__.'/../routes/api.php');
        $this->loadRoutesFrom(__DIR__.'/../routes/project-roles.php');
    }
}

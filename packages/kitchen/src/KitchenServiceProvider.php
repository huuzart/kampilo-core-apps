<?php

namespace Kampilo\Kitchen;

use Illuminate\Console\Scheduling\Schedule;
use Illuminate\Foundation\Http\Middleware\TrimStrings;
use Illuminate\Support\Facades\Event;
use Illuminate\Support\ServiceProvider;
use Kampilo\Contracts\ContactExtensionRegistry;
use Kampilo\Contracts\PermissionRegistry;
use Kampilo\Contracts\ProjectApp;
use Kampilo\Contracts\ProjectAppRegistry;
use Kampilo\Contracts\ProjectDatesChanged;
use Kampilo\Contracts\WorkspaceNotices;

final class KitchenServiceProvider extends ServiceProvider
{
    public function boot(
        PermissionRegistry $permissions,
        ProjectAppRegistry $apps,
        ContactExtensionRegistry $extensions,
        WorkspaceNotices $notices,
    ): void {
        TrimStrings::except(['preparationRichText.*']);

        $labels = [
            KitchenAccess::OPEN => 'Proviand openen',
            KitchenAccess::ROLES => 'Proviand-rollen beheren',
            KitchenAccess::DELEGATE => 'Proviand-rollen over projecten toekennen',
            KitchenAccess::ARCHIVE => 'Bevestigde keukeninformatie in het archief lezen',
            KitchenAccess::TOTALS => 'Anonieme portietotalen lezen',
            KitchenAccess::COUNTS => 'Aantallen beheren',
            KitchenAccess::NAMES => 'Persoonlijke voedingsnoden lezen',
            KitchenAccess::EDIT => 'Persoonlijke voedingsnoden in een project wijzigen',
            KitchenAccess::REPORT_NAMES => 'Rapport met namen openen',
            ...RosterPermissions::LABELS,
            KitchenAccess::CREW_PARTICIPATION => 'Deelname aan Proviand wijzigen',
            KitchenAccess::PURCHASES => 'Aankopen van het project beheren',
            KitchenAccess::PURCHASE_STANDARDS => 'Standaardaankopen van de vereniging beheren',
            KitchenAccess::CONTACT_READ => 'Voedingsnoden op de contactfiche lezen',
            KitchenAccess::CONTACT_WRITE => 'Voedingsnoden op de contactfiche wijzigen',
            KitchenAccess::SUBSTANCES => 'Basislijst allergenen en stoffen beheren',
            KitchenAccess::RETENTION => 'Bewaartermijn van voedingsgegevens beoordelen',
        ];
        $definitions = array_map(RosterPermissions::definition(...), array_keys($labels), array_values($labels));
        $permissions->register(KitchenAccess::APP, $definitions);
        $roles = [
            'viewer' => ['Menulezer', [KitchenAccess::TOTALS]],
            'counter' => ['Aantallenbeheerder', [KitchenAccess::TOTALS, KitchenAccess::COUNTS]],
            'needs-reader' => ['Voedingsnodenlezer', [KitchenAccess::TOTALS, KitchenAccess::NAMES]],
            'needs-editor' => ['Voedingsnodenbeheerder', [KitchenAccess::TOTALS, KitchenAccess::NAMES, KitchenAccess::EDIT]],
            'named-reporter' => ['Rapportlezer met namen', [KitchenAccess::TOTALS, KitchenAccess::REPORT_NAMES]],
            'archive-reader' => ['Archieflezer', [KitchenAccess::TOTALS, KitchenAccess::NAMES, KitchenAccess::ARCHIVE]],
            'archive-reporter' => ['Archiefrapportlezer met namen', [KitchenAccess::TOTALS, KitchenAccess::REPORT_NAMES, KitchenAccess::ARCHIVE]],
            'roster-editor' => ['Keukenlijstbeheerder', [KitchenAccess::TOTALS, KitchenAccess::PEOPLE, KitchenAccess::ROSTER, KitchenAccess::ATTENDANCE, KitchenAccess::CREW_PARTICIPATION]],
            'menu-reader' => ['Menu en keukenblad lezen', [KitchenAccess::TOTALS, KitchenAccess::MENU]],
            'menu-planner' => ['Maaltijden plannen', [KitchenAccess::TOTALS, KitchenAccess::MENU, KitchenAccess::PLAN]],
            'shopper' => ['Aankopen beheren', [KitchenAccess::TOTALS, KitchenAccess::MENU, KitchenAccess::PURCHASES]],
        ];
        $apps->register(new ProjectApp(
            KitchenAccess::APP, 'kitchen', 'Proviand', KitchenAccess::OPEN, KitchenAccess::ROLES, KitchenAccess::DELEGATE, KitchenAccess::ARCHIVE,
            array_map(fn (array $role): array => ['label' => $role[0], 'actions' => array_intersect_key($labels, array_flip($role[1]))], $roles),
            [KitchenAccess::TOTALS, KitchenAccess::NAMES, KitchenAccess::PEOPLE, KitchenAccess::REPORT_NAMES, KitchenAccess::MENU],
            [
                'kitchen.web.service' => [
                    'label' => 'In de keuken', 'action' => KitchenAccess::MENU, 'group' => 'work', 'requires' => [KitchenAccess::TOTALS],
                    'landing' => true, 'preserve' => ['date', 'time'],
                    'reports' => [
                        ['label' => 'Keukenblad', 'query' => ['mode' => 'cook']],
                        ['label' => 'Voedingsnoden per persoon', 'query' => ['mode' => 'serve'],
                            'requires' => [KitchenAccess::PEOPLE, KitchenAccess::NAMES, KitchenAccess::REPORT_NAMES]],
                    ],
                ],
                'kitchen.web.day.index' => ['label' => 'Eters', 'action' => KitchenAccess::TOTALS, 'group' => 'planning'],
                'kitchen.web.menu.index' => [
                    'label' => 'Menu', 'action' => KitchenAccess::MENU, 'group' => 'planning', 'requires' => [KitchenAccess::TOTALS],
                    'reports' => [
                        ['label' => 'Volledig kampmenu', 'route' => 'kitchen.web.menu.print', 'query' => ['view' => 'full']],
                    ],
                ],
                'kitchen.web.purchases.index' => ['label' => 'Aankooplijst', 'action' => KitchenAccess::MENU, 'group' => 'purchases', 'requires' => [KitchenAccess::TOTALS]],
                'kitchen.web.purchases.standards.index' => ['label' => 'Standaardaankopen', 'action' => KitchenAccess::PURCHASES, 'group' => 'purchases',
                    'requires' => [KitchenAccess::MENU, KitchenAccess::TOTALS]],
                'kitchen.web.reports.servings' => ['label' => 'Aantallen per maaltijd', 'action' => KitchenAccess::TOTALS, 'group' => 'reports',
                    'preserve' => ['date', 'time']],
            ],
            [
                'kitchen.web.retention.index' => ['label' => 'Bewaartermijn', 'action' => KitchenAccess::RETENTION],
                'kitchen.web.recipes.index' => ['label' => 'Recepten', 'action' => KitchenAccess::RECIPES, 'group' => 'planning'],
            ],
            ['planning' => 'Planning', 'purchases' => 'Aankopen', 'reports' => 'Rapportages'],
            crew: ['read' => KitchenAccess::PEOPLE, 'add' => KitchenAccess::ROSTER, 'participation' => KitchenAccess::CREW_PARTICIPATION],
            referenceData: ['kitchen.web.substances.index' => ['label' => 'Allergenen en intoleranties', 'action' => KitchenAccess::SUBSTANCES]],
        ));
        $extensions->register(KitchenAccess::APP, 'kampilo.kitchen.contacts.diet', $this->app->make(ContactDietPanel::class));
        $notices->register($this->app->make(RetentionReview::class));
        Event::listen(ProjectDatesChanged::class, [KitchenRetention::class, 'projectDatesChanged']);

        $this->loadMigrationsFrom(__DIR__.'/../database/migrations');
        $this->loadRoutesFrom(__DIR__.'/../routes/kitchen.php');
        if ($this->app->runningInConsole()) {
            $this->commands([PurgeExpiredDiets::class]);
            $this->callAfterResolving(Schedule::class, fn (Schedule $schedule) => $schedule->command(PurgeExpiredDiets::class)->daily());
        }
    }
}

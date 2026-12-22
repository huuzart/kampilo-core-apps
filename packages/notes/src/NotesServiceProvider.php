<?php

namespace Kampilo\Notes;

use Illuminate\Foundation\Http\Middleware\TrimStrings;
use Illuminate\Support\ServiceProvider;
use Kampilo\Contracts\ExecutionContext;
use Kampilo\Contracts\NotificationDefinition;
use Kampilo\Contracts\NotificationRegistry;
use Kampilo\Contracts\PermissionDefinition;
use Kampilo\Contracts\PermissionRegistry;
use Kampilo\Contracts\ProjectPanelRegistry;
use Kampilo\Contracts\RolePresetDefinition;
use Kampilo\Contracts\RolePresetRegistry;
use Symfony\Component\HttpKernel\Exception\HttpException;
use Symfony\Component\Uid\Uuid;

final class NotesServiceProvider extends ServiceProvider
{
    public function boot(NotificationRegistry $notifications, RolePresetRegistry $rolePresets): void
    {
        // Configure the framework transform for this package-owned structured content.
        TrimStrings::except(['internal_note_rich_text.*', 'article.*']);
        $registry = $this->app->make(PermissionRegistry::class);
        $definitions = [];
        $labels = [
            'notes.records.pages.edit' => ['Artikelen bewerken', 'Bekijk concepten en maak nieuwe revisies.'],
            'notes.records.pages.publish' => ['Artikelen publiceren', 'Publiceer een gecontroleerd concept.'],
            'notes.records.pages.manage' => ['Paginatoegang beheren', 'Beheer structuur, groepen en archief.'],
            'notes.records.read' => ['Notities bekijken', 'Bekijk titels, status en versies binnen de organisatie.'],
            'notes.records.create' => ['Notities toevoegen', 'Maak een nieuwe notitie binnen de organisatie.'],
            'notes.records.update' => ['Notities bewerken', 'Wijzig een actieve notitie met versiecontrole.'],
            'notes.records.archive' => ['Notities archiveren', 'Verplaats een notitie naar het archief zonder gegevens te wissen.'],
            'notes.records.note.read' => ['Interne tekst lezen', 'Lees de afgeschermde interne tekst van een notitie.'],
            'notes.records.note.write' => ['Interne tekst bewerken', 'Vul de afgeschermde interne tekst in of wijzig die.'],
        ];
        foreach ($labels as $key => [$label, $description]) {
            $id = Uuid::v5(Uuid::fromString('6ba7b811-9dad-11d1-80b4-00c04fd430c8'), 'https://kampilo.be/contracts/notes/permissions/'.$key)->toRfc4122();
            $definitions[] = new PermissionDefinition($id, NotesRecords::APP, $key, 'Memo', $label, $description, str_contains($key, '.note.') || str_contains($key, '.pages.'));
        }
        $registry->register(NotesRecords::APP, $definitions);
        $rolePresets->register(NotesRecords::APP, [
            new RolePresetDefinition('628d0e46-5b21-5277-85dd-462f7fe46e0b', NotesRecords::APP, 'user', 'Gebruiker', 'Bekijk notitietitels en status binnen deze organisatie.', 1, ['notes.records.read']),
            new RolePresetDefinition('e0b435d1-6d52-5d42-835f-3c8dcc39b1f4', NotesRecords::APP, 'admin', 'Beheerder', 'Beheer notities en hun interne tekst binnen deze organisatie.', 1, ['notes.records.archive', 'notes.records.create', 'notes.records.note.read', 'notes.records.note.write', 'notes.records.read', 'notes.records.update']),
        ]);
        $this->loadMigrationsFrom(__DIR__.'/../database/migrations');
        $this->loadRoutesFrom(__DIR__.'/../routes/web.php');
        $this->loadRoutesFrom(__DIR__.'/../routes/api.php');
        if ($this->app->bound(ProjectPanelRegistry::class)) {
            $this->app->make(ProjectPanelRegistry::class)->register($this->app->make(MemoProjectLink::class));
        }
        $notifications->register(new NotificationDefinition(
            type: 'notes.record.created', appId: NotesRecords::APP, category: 'notes',
            title: 'Memo bijgewerkt', message: 'Open Kampilo om naar Memo te gaan.',
            permission: 'notes.records.read',
            resourceVisible: function (ExecutionContext $context, string $resourceId): bool {
                try {
                    $this->app->make(NotesRecords::class)->detail($context, $resourceId);

                    return true;
                } catch (HttpException) {
                    return false;
                }
            },
            resourceUrl: static fn (ExecutionContext $context, string $resourceId): string => '/organisations/'.$context->organisationId.'/notes/knowledge',
        ));
    }
}

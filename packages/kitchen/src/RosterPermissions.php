<?php

namespace Kampilo\Kitchen;

use Kampilo\Contracts\PermissionDefinition;
use Symfony\Component\Uid\Uuid;

final class RosterPermissions
{
    public const LABELS = [
        'kitchen.people.read' => 'Namen op de projectkeukenlijst lezen',
        'kitchen.roster.manage' => 'De projectkeukenlijst beheren',
        'kitchen.attendance.manage' => 'Aanwezigheden per eetmoment beheren',
        'kitchen.menu.read' => 'Projectmenu en keukenblad lezen',
        'kitchen.menu.plan' => 'Gerechten plannen voor een project',
        'kitchen.recipes.manage' => 'Recepten van de vereniging beheren',
    ];

    public static function definition(string $key, string $label): PermissionDefinition
    {
        $id = Uuid::v5(Uuid::fromString('6ba7b811-9dad-11d1-80b4-00c04fd430c8'), 'https://kampilo.be/contracts/kitchen/permissions/'.$key)->toRfc4122();

        return new PermissionDefinition($id, KitchenAccess::APP, $key, 'Proviand', $label, $label.'.');
    }

    /** @return list<PermissionDefinition> */
    public static function additions(): array
    {
        return array_map(self::definition(...), array_keys(self::LABELS), array_values(self::LABELS));
    }
}

<?php

namespace Kampilo\Kitchen;

use Illuminate\Validation\ValidationException;
use Kampilo\Contracts\ProjectRef;

final class Meal
{
    public const TIMES = [
        'breakfast' => 'Ontbijt',
        'morning-snack' => 'Tussendoortje voormiddag',
        'lunch' => 'Middagmaal',
        'afternoon-snack' => 'Vieruurtje',
        'dinner' => 'Avondmaal',
        'fifth-meal' => 'Vijfde maaltijd',
    ];

    public const DAY_TIMES = [
        'breakfast' => 'Ochtend',
        'lunch' => 'Middag',
        'afternoon-snack' => 'Vieruurtje',
        'dinner' => 'Avond',
        'fifth-meal' => 'Vijfde maaltijd',
    ];

    public static function key(ProjectRef $project, ?string $date, ?string $time): string
    {
        if ($date === null && $time === null) {
            return 'default';
        }
        if ($date === null || $time === null || ! isset(self::TIMES[$time]) || $project->startsOn === null || $project->endsOn === null
            || $date < $project->startsOn || $date > $project->endsOn) {
            throw ValidationException::withMessages(['date' => 'Kies een datum binnen dit project en een eetmoment.']);
        }

        return $date.':'.$time;
    }
}

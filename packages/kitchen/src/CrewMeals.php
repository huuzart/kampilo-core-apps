<?php

namespace Kampilo\Kitchen;

use Carbon\CarbonImmutable;
use Illuminate\Database\Query\Builder;
use Illuminate\Support\Facades\DB;
use Kampilo\Contracts\ContactSelection;
use Kampilo\Contracts\ExecutionContext;
use Kampilo\Contracts\MutationRecorder;
use Kampilo\Contracts\ProjectCrew;
use Kampilo\Contracts\ProjectRef;
use stdClass;

/**
 * @phpstan-import-type ServingCounts from Diners
 * @phpstan-type Person array{id:string,contactId:string,startsOn:?string,endsOn:?string}
 * @phpstan-type Mode 'manual'|'crew'|'crew-extra'
 */
final class CrewMeals
{
    public const MODES = ['manual', 'crew', 'crew-extra'];

    public function __construct(
        private ProjectCrew $crew,
        private ContactSelection $contacts,
        private MutationRecorder $audit,
    ) {}

    /** @return array{mode:Mode,version:int,confirmed:bool} */
    public function settings(ExecutionContext $context, ProjectRef|string $project): array
    {
        $row = $this->query('settings', $context, $project instanceof ProjectRef ? $project->id : $project)->first();
        $mode = $row->mode ?? 'manual';
        abort_unless(in_array($mode, self::MODES, true), 409);

        return ['mode' => $mode, 'version' => (int) ($row->version ?? 0), 'confirmed' => (bool) ($row->mode_confirmed ?? false)];
    }

    /** @return list<Person> */
    public function participants(ExecutionContext $context, ProjectRef $project): array
    {
        return $this->crew->participants($context, $project, KitchenAccess::APP);
    }

    /** @return list<string> The default plus moments where a stored rule can change the total. */
    public function comparisonSlots(ExecutionContext $context, ProjectRef $project): array
    {
        if ($project->startsOn === null || $project->endsOn === null) {
            return ['default'];
        }
        $keys = [$project->startsOn, $project->endsOn, ...array_keys($this->extras($context, $project))];
        foreach (['kitchen_meal_counts', 'kitchen_eater_meals', 'kitchen_crew_attendance'] as $table) {
            foreach (DB::table($table)->where('organisation_id', $context->organisationId)->where('project_id', $project->id)
                ->distinct()->pluck('meal') as $meal) {
                $keys[] = (string) $meal;
            }
        }
        foreach ($this->participants($context, $project) as $person) {
            if ($person['startsOn'] !== null) {
                $keys[] = $person['startsOn'];
            }
            if ($person['endsOn'] !== null) {
                $keys[] = $person['endsOn'];
                $keys[] = CarbonImmutable::parse($person['endsOn'])->addDay()->toDateString();
            }
        }
        $moments = [];
        foreach (array_unique($keys) as $key) {
            $day = substr($key, 0, 10);
            if ($day < $project->startsOn || $day > $project->endsOn) {
                continue;
            }
            foreach (strlen($key) === 10 ? array_keys(Meal::TIMES) : [substr($key, 11)] as $time) {
                if (isset(Meal::TIMES[$time])) {
                    $moments[$day.':'.$time] = true;
                }
            }
        }
        ksort($moments);

        return ['default', ...array_keys($moments)];
    }

    /** @return array<string,int> */
    public function extras(ExecutionContext $context, ProjectRef $project): array
    {
        return $this->query('extras', $context, $project->id)->orderBy('meal')->pluck('amount', 'meal')
            ->map(static fn (mixed $value): int => (int) $value)->all();
    }

    /** @return array<string,array<string,bool>> */
    public function choices(ExecutionContext $context, ProjectRef $project): array
    {
        $choices = [];
        foreach ($this->query('attendance', $context, $project->id)->get() as $row) {
            $choices[$row->participant_id][$row->meal] = (bool) $row->present;
        }

        return $choices;
    }

    /** @return array<string,string> */
    public function links(ExecutionContext $context, ProjectRef $project): array
    {
        return $this->query('links', $context, $project->id)->orderBy('participant_id')->pluck('eater_id', 'participant_id')->all();
    }

    /** @return array<string,stdClass> */
    public function legacy(ExecutionContext $context, ProjectRef $project): array
    {
        return DB::table('kitchen_eaters')->where('organisation_id', $context->organisationId)->where('project_id', $project->id)
            ->where('expires_on', '>', KitchenRetention::today())->orderBy('id')->get()->keyBy('id')->all();
    }

    /**
     * @param  list<string>  $meals
     * @param  array<string,string>|null  $links
     * @return array<string,ServingCounts>
     */
    public function totals(ExecutionContext $context, ProjectRef $project, array $meals, string $mode, bool $expired, ?array $links = null): array
    {
        if ($meals === []) {
            return [];
        }
        $settings = $this->settings($context, $project);
        $people = $expired ? [] : $this->participants($context, $project);
        $linked = $expired ? [] : $this->linked($context, $project, $links);
        $choices = $expired ? [] : $this->choices($context, $project);
        $legacy = $expired ? [] : $this->legacyAttendance($context, $project, $meals);
        $extras = $mode === 'crew-extra' ? $this->extras($context, $project) : [];
        $categories = [];
        foreach ($linked as $id => $row) {
            $categories[$id] = self::category($row);
        }
        $results = [];
        foreach ($meals as $meal) {
            $day = substr($meal, 0, 10);
            $extra = $extras[$meal] ?? $extras[$day] ?? $extras['default'] ?? 0;
            $counts = ['ordinary' => $extra, 'vegi' => 0, 'needs' => 0, 'undecided' => 0];
            foreach ($people as $person) {
                if ($this->present($person, $meal, $choices, $linked, $legacy)) {
                    $counts[$categories[$person['id']] ?? 'ordinary']++;
                }
            }
            $special = $counts['vegi'] + $counts['needs'] + $counts['undecided'];
            $results[$meal] = [
                'ordinary' => $expired ? null : $counts['ordinary'], 'special' => $expired ? null : $special,
                'total' => $expired ? null : $special + $counts['ordinary'],
                'defaultOrdinary' => $extras['default'] ?? 0, 'override' => $extras[$meal] ?? null,
                'version' => $settings['version'], 'expired' => $expired,
                'vegi' => $expired ? null : $counts['vegi'], 'needs' => $expired ? null : $counts['needs'],
                'undecided' => $expired ? null : $counts['undecided'], 'children' => null, 'source' => $mode,
            ];
        }

        return $results;
    }

    /** @return list<array<string,mixed>> */
    public function names(ExecutionContext $context, ProjectRef $project, string $meal, ?string $category = null): array
    {
        $people = $this->participants($context, $project);
        $linked = $this->linked($context, $project);
        $choices = $this->choices($context, $project);
        $presence = $this->legacyAttendance($context, $project, [$meal]);
        $contacts = $this->contacts->people($context, array_column($people, 'contactId'));
        $result = [];
        foreach ($people as $person) {
            $row = $linked[$person['id']] ?? null;
            if (! $this->present($person, $meal, $choices, $linked, $presence) || ($category !== null && $category !== self::category($row))) {
                continue;
            }
            $details = $row === null ? DietDetails::EMPTY : DietDetails::reveal($row->confirmed);
            $details['name'] = $contacts[$person['contactId']]->displayName ?? 'Contact niet meer beschikbaar';
            $result[] = $details + ['projectInstruction' => null, 'contactId' => $person['contactId'],
                'revision' => $row->revision ?? null, 'child' => false, 'presence' => true, 'defaultPresent' => true,
                'mealChoice' => self::category($row), 'changed' => false];
        }

        return $result;
    }

    /** @return list<array<string,mixed>> */
    public function dayRoster(ExecutionContext $context, ProjectRef $project, string $date): array
    {
        $people = $this->participants($context, $project);
        $contacts = $this->contacts->people($context, array_column($people, 'contactId'));
        $choices = $this->choices($context, $project);
        $linked = $this->linked($context, $project);
        $meals = array_map(static fn (string $time): string => Meal::key($project, $date, $time), array_keys(Meal::DAY_TIMES));
        $legacy = $this->legacyAttendance($context, $project, $meals);
        $rows = [];
        foreach ($people as $person) {
            $presence = [];
            foreach (array_combine(array_keys(Meal::DAY_TIMES), $meals) as $time => $meal) {
                $presence[$time] = $this->present($person, $meal, $choices, $linked, $legacy);
            }
            $rows[] = ['contactId' => $person['contactId'], 'name' => $contacts[$person['contactId']]->displayName ?? 'Contact niet meer beschikbaar',
                'revision' => $person['id'], 'child' => false, 'defaultPresent' => $choices[$person['id']]['default'] ?? true,
                'mealChoice' => self::category($linked[$person['id']] ?? null), 'presence' => (object) $presence];
        }

        return $rows;
    }

    /**
     * @param  array<string,string>  $links
     * @return array<string,stdClass>
     */
    public function checkedLinks(ExecutionContext $context, ProjectRef $project, array $links): array
    {
        $people = array_column($this->participants($context, $project), null, 'id');
        $legacy = $this->legacy($context, $project);
        $result = [];
        foreach ($links as $participant => $eater) {
            abort_unless(isset($people[$participant], $legacy[$eater]) && $people[$participant]['contactId'] === $legacy[$eater]->contact_id,
                422, 'crew_kitchen_link_mismatch');
            $result[$participant] = $legacy[$eater];
        }

        return $result;
    }

    /** @param array<string,string>|null $links */
    public function saveMode(ExecutionContext $context, ProjectRef $project, string $mode, int $version, ?array $links): void
    {
        if ($links !== null) {
            $this->checkedLinks($context, $project, $links);
            foreach ($links as $participant => $eater) {
                $this->query('links', $context, $project->id)->updateOrInsert(
                    ['organisation_id' => $context->organisationId, 'project_id' => $project->id, 'participant_id' => $participant],
                    ['eater_id' => $eater],
                );
            }
        }
        $this->bump($context, $project, $mode, $version, 'mode_changed', $links === null ? ['mode'] : ['mode', 'linked_eaters'], confirmMode: true);
    }

    public function saveExtra(ExecutionContext $context, ProjectRef $project, string $meal, ?int $value, int $version): void
    {
        $settings = $this->settings($context, $project);
        $this->bump($context, $project, $settings['mode'], $version, 'extras_changed', ['extras']);
        $this->saveEntry('extras', $context, $project, ['meal' => $meal], 'amount', $value);
    }

    public function saveChoice(ExecutionContext $context, ProjectRef $project, string $participant, string $meal, ?bool $present, int $version): void
    {
        abort_unless(in_array($participant, array_column($this->participants($context, $project), 'id'), true), 404);
        $settings = $this->settings($context, $project);
        $this->bump($context, $project, $settings['mode'], $version, 'attendance_changed', ['attendance']);
        $this->saveEntry('attendance', $context, $project, ['participant_id' => $participant, 'meal' => $meal], 'present', $present);
    }

    public static function slot(ProjectRef $project, ?string $date, ?string $time): string
    {
        if ($date !== null && $time === null) {
            Meal::key($project, $date, 'breakfast');

            return $date;
        }

        return Meal::key($project, $date, $time);
    }

    /** @param array<string,string>|null $links
     * @return array<string,stdClass>
     */
    private function linked(ExecutionContext $context, ProjectRef $project, ?array $links = null): array
    {
        $legacy = $this->legacy($context, $project);
        $rows = [];
        foreach ($links ?? $this->links($context, $project) as $person => $eater) {
            if (isset($legacy[$eater])) {
                $rows[$person] = $legacy[$eater];
            }
        }

        return $rows;
    }

    /** @param list<string> $meals
     * @return array<string,array<string,bool>>
     */
    private function legacyAttendance(ExecutionContext $context, ProjectRef $project, array $meals): array
    {
        $result = [];
        foreach (array_chunk($meals, 250) as $chunk) {
            foreach (DB::table('kitchen_eater_meals')->where('organisation_id', $context->organisationId)->where('project_id', $project->id)
                ->whereIn('meal', $chunk)->get() as $row) {
                $result[$row->eater_id][$row->meal] = (bool) $row->present;
            }
        }

        return $result;
    }

    /** @param Person $person
     * @param array<string,array<string,bool>> $choices
     * @param array<string,stdClass> $linked
     * @param array<string,array<string,bool>> $legacy
     */
    private function present(array $person, string $meal, array $choices, array $linked, array $legacy): bool
    {
        $day = $meal === 'default' ? null : substr($meal, 0, 10);
        if ($day !== null && (($person['startsOn'] !== null && $day < $person['startsOn'])
            || ($person['endsOn'] !== null && $day > $person['endsOn']))) {
            return false;
        }
        $choice = $choices[$person['id']] ?? [];
        $row = $linked[$person['id']] ?? null;

        return $choice[$meal] ?? ($legacy[$row->id ?? ''][$meal] ?? null) ?? ($day === null ? null : ($choice[$day] ?? null))
            ?? $choice['default'] ?? (bool) ($row->default_present ?? true);
    }

    /** @return 'ordinary'|'vegi'|'needs'|'undecided' */
    private static function category(?stdClass $row): string
    {
        if ($row === null) {
            return 'ordinary';
        }
        $diet = DietDetails::reveal($row->confirmed);
        if ($diet['needs'] !== []) {
            return 'needs';
        }
        if ($row->meal_choice === 'vegi' || array_intersect(['vegetarian', 'vegan'], $diet['wishes']) !== []) {
            return 'vegi';
        }

        return $row->meal_choice === 'ordinary' ? 'ordinary' : 'undecided';
    }

    /** @param list<string> $fields */
    private function bump(ExecutionContext $context, ProjectRef $project, string $mode, int $version, string $operation, array $fields, bool $confirmMode = false): void
    {
        $settings = $this->settings($context, $project);
        abort_unless($settings['version'] === $version, 409, 'crew_kitchen_version_conflict');
        $this->query('settings', $context, $project->id)->updateOrInsert(
            ['organisation_id' => $context->organisationId, 'project_id' => $project->id],
            ['mode' => $mode, 'version' => $version + 1, 'mode_confirmed' => $confirmMode || $settings['confirmed']],
        );
        $this->audit->record($context, 'kitchen.crew.'.$operation, $project->id, $version + 1, $fields);
    }

    /** @param array<string,string> $key */
    private function saveEntry(string $table, ExecutionContext $context, ProjectRef $project, array $key, string $column, int|bool|null $value): void
    {
        $identifier = ['organisation_id' => $context->organisationId, 'project_id' => $project->id] + $key;
        if ($value === null) {
            DB::table('kitchen_crew_'.$table)->where($identifier)->delete();
        } else {
            DB::table('kitchen_crew_'.$table)->updateOrInsert($identifier, [$column => $value]);
        }
    }

    private function query(string $table, ExecutionContext $context, string $project): Builder
    {
        return DB::table('kitchen_crew_'.$table)->where('organisation_id', $context->organisationId)->where('project_id', $project);
    }
}

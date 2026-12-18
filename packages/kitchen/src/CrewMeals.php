<?php

namespace Kampilo\Kitchen;

use Illuminate\Database\Query\Builder;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;
use Kampilo\Contracts\ContactSelection;
use Kampilo\Contracts\ExecutionContext;
use Kampilo\Contracts\MutationRecorder;
use Kampilo\Contracts\ProjectCrew;
use Kampilo\Contracts\ProjectRef;
use stdClass;

/**
 * @phpstan-type Person array{id:string,contactId:string,startsOn:?string,endsOn:?string}
 * @phpstan-type ServicePerson array{contactId:string,name:string,mealChoice:'ordinary'|'vegi'|'needs'|'undecided',wishes:list<string>,otherWish:?string,needs:list<array{name:string,type:'allergy'|'intolerance',substance:string}>,instruction:?string,projectInstruction:?string,changed:bool}
 */
final class CrewMeals
{
    public function __construct(
        private ProjectCrew $crew,
        private ContactSelection $contacts,
        private ContactDiets $profiles,
        private KitchenRetention $retention,
        private MutationRecorder $audit,
    ) {}

    /** @return array{version:int,confirmed:bool} */
    public function settings(ExecutionContext $context, ProjectRef|string $project): array
    {
        $row = $this->query('settings', $context, $project instanceof ProjectRef ? $project->id : $project)->first();

        return ['version' => (int) ($row->version ?? 0), 'confirmed' => (bool) ($row->mode_confirmed ?? false)];
    }

    /** @return list<array<string,mixed>> */
    public function people(ExecutionContext $context, ProjectRef $project): array
    {
        $people = $this->configured($context, $project);
        $contacts = $this->contacts->people($context, array_column(array_column($people, 'person'), 'contactId'));

        return array_values(array_map(static function (array $entry) use ($contacts): array {
            $person = $entry['person'];

            return $person + [
                'name' => $contacts[$person['contactId']]->displayName ?? 'Contact niet meer beschikbaar',
                'selection' => $entry['selection'], 'category' => $entry['category'], 'version' => $entry['version'],
                'hasIntolerances' => $entry['details']['needs'] !== [],
                'automatic' => $entry['automatic'],
            ];
        }, $people));
    }

    /** @return list<array{id:string,contactId:string,startsOn:?string,endsOn:?string,name:string}> */
    public function attendancePeople(ExecutionContext $context, ProjectRef $project): array
    {
        $people = $this->participants($context, $project);
        $contacts = $this->contacts->people($context, array_column($people, 'contactId'));

        return array_map(static fn (array $person): array => $person + [
            'name' => $contacts[$person['contactId']]->displayName ?? 'Contact niet meer beschikbaar',
        ], $people);
    }

    /**
     * @param  list<string>|string|null  $meal
     * @return array<string,array<string,bool>>
     */
    public function choices(ExecutionContext $context, ProjectRef $project, array|string|null $meal = null): array
    {
        $chunks = [null];
        if ($meal !== null) {
            $slots = ['default' => true];
            foreach ((array) $meal as $key) {
                $slots[substr($key, 0, 10)] = true;
                $slots[$key] = true;
            }
            $chunks = array_chunk(array_keys($slots), 250);
        }
        $choices = [];
        foreach ($chunks as $chunk) {
            $rows = $this->query('attendance', $context, $project->id);
            if ($chunk !== null) {
                $rows->whereIn('meal', $chunk);
            }
            foreach ($rows->get(['participant_id', 'meal', 'present']) as $row) {
                $choices[$row->participant_id][$row->meal] = (bool) $row->present;
            }
        }

        return $choices;
    }

    public function ownsPortions(ExecutionContext $context, ProjectRef $project): bool
    {
        return DB::table('project_crew')->where('organisation_id', $context->organisationId)
            ->where('project_id', $project->id)->exists();
    }

    /** @return array<string,true> */
    public function managedContacts(ExecutionContext $context, ProjectRef $project): array
    {
        $contacts = DB::table('project_crew as participant')->where('organisation_id', $context->organisationId)->where('project_id', $project->id)
            ->where(function (Builder $rows) use ($context, $project): void {
                $rows->whereIn('public_id', $this->preferences($context, $project)->select('participant_id'))
                    ->orWhereIn('public_id', $this->query('links', $context, $project->id)->select('participant_id'));
            })->pluck('contact_id')->all();

        $managed = array_fill_keys($contacts, true);
        foreach ($this->configured($context, $project) as $entry) {
            if ($entry['automatic']) {
                $managed[$entry['person']['contactId']] = true;
            }
        }

        return $managed;
    }

    /** @param list<string> $meals
     * @return array{meals:array<string,array{vegi:int,needs:int}>,active:bool}
     */
    public function counts(ExecutionContext $context, ProjectRef $project, array $meals): array
    {
        $configured = $this->configured($context, $project);
        $eaters = array_filter($configured, static fn (array $row): bool => $row['category'] !== null);
        $choices = $eaters === [] ? [] : $this->choices($context, $project, $meals);
        $legacy = $this->legacyAttendance($context, $project, $meals, $eaters);
        $result = [];
        foreach ($meals as $meal) {
            $counts = ['vegi' => 0, 'needs' => 0];
            foreach ($eaters as $entry) {
                if ($this->present($entry['person'], $meal, $choices, $entry['legacy'], $legacy)) {
                    $counts[$entry['category']]++;
                }
            }
            $result[$meal] = $counts;
        }

        return ['meals' => $result, 'active' => $configured !== [] || $this->ownsPortions($context, $project)];
    }

    /** @return list<array<string,mixed>> */
    public function names(ExecutionContext $context, ProjectRef $project, string $meal, ?string $category = null): array
    {
        $eaters = array_filter($this->configured($context, $project), static fn (array $row): bool => $row['category'] !== null
            && ($category === null || $row['category'] === $category));
        if ($eaters === []) {
            return [];
        }
        $people = array_column($eaters, 'person');
        $contacts = $this->contacts->people($context, array_column($people, 'contactId'));
        $choices = $this->choices($context, $project, $meal);
        $legacy = $this->legacyAttendance($context, $project, [$meal], $eaters);
        $result = [];
        foreach ($eaters as $entry) {
            $person = $entry['person'];
            if (! $this->present($person, $meal, $choices, $entry['legacy'], $legacy)) {
                continue;
            }
            $result[] = ['name' => $contacts[$person['contactId']]->displayName ?? 'Contact niet meer beschikbaar',
                'projectInstruction' => null, 'contactId' => $person['contactId'], 'revision' => null,
                'child' => false, 'presence' => true, 'defaultPresent' => true, 'mealChoice' => $entry['category'], 'changed' => false]
                + $entry['details'];
        }

        return $result;
    }

    /** @return list<ServicePerson> */
    public function servicePeople(ExecutionContext $context, ProjectRef $project, string $meal): array
    {
        return $this->servicePeopleFor($context, $project, [$meal])[$meal];
    }

    /**
     * @param  list<string>  $meals
     * @return array<string,list<ServicePerson>>
     */
    public function servicePeopleFor(ExecutionContext $context, ProjectRef $project, array $meals): array
    {
        $result = array_fill_keys($meals, []);
        if ($result === [] || $project->organisationId !== $context->organisationId
            || $this->retention->projectExpiry($project) <= KitchenRetention::today()) {
            return $result;
        }
        $meals = array_keys($result);
        $eaters = $this->configured($context, $project);
        if ($eaters === []) {
            return $result;
        }
        $choices = $this->choices($context, $project, $meals);
        $legacy = $this->legacyAttendance($context, $project, $meals, $eaters);
        $present = [];
        $people = [];
        foreach ($eaters as $index => $entry) {
            $row = self::servicePerson([
                'contactId' => $entry['person']['contactId'], 'name' => '', 'changed' => false,
                'projectInstruction' => $entry['projectInstruction'],
            ] + $entry['details'], $entry['category'] ?? 'ordinary', $entry['vegiChoice']);
            if ($row === null) {
                continue;
            }
            foreach ($meals as $meal) {
                if ($this->present($entry['person'], $meal, $choices, $entry['legacy'], $legacy)) {
                    $present[$index][] = $meal;
                }
            }
            if (isset($present[$index])) {
                $people[$index] = $row;
            }
        }
        if ($people === []) {
            return $result;
        }
        $contacts = $this->contacts->people($context, array_column($people, 'contactId'));
        foreach ($people as $index => $row) {
            $row['name'] = $contacts[$row['contactId']]->displayName ?? 'Contact niet meer beschikbaar';
            foreach ($present[$index] as $meal) {
                $result[$meal][] = $row;
            }
        }

        return $result;
    }

    /**
     * The serving category is exclusive. A separate vegi choice still matters when plating a needs portion.
     *
     * @param array<string,mixed> $details
     * @param 'ordinary'|'vegi'|'needs'|'undecided' $category
     * @return ServicePerson|null
     */
    public static function servicePerson(array $details, string $category, bool $vegiChoice): ?array
    {
        $wishes = $details['wishes'];
        if (($vegiChoice || $category === 'vegi') && array_intersect(['vegetarian', 'vegan'], $wishes) === []) {
            $wishes[] = 'vegetarian';
        }
        if ($category === 'ordinary' && ! ($details['changed'] ?? false) && $wishes === [] && $details['needs'] === []
            && trim((string) ($details['otherWish'] ?? '')) === '' && trim((string) ($details['instruction'] ?? '')) === ''
            && trim((string) ($details['projectInstruction'] ?? '')) === '') {
            return null;
        }

        return [
            'contactId' => $details['contactId'], 'name' => $details['name'], 'mealChoice' => $category,
            'wishes' => $wishes, 'otherWish' => $details['otherWish'] ?? null,
            'needs' => array_map(static fn (array $need): array => [
                'name' => $need['name'], 'type' => $need['type'], 'substance' => $need['substance'],
            ], $details['needs']),
            'instruction' => $details['instruction'] ?? null, 'projectInstruction' => $details['projectInstruction'] ?? null,
            'changed' => $details['changed'],
        ];
    }

    public function savePreference(ExecutionContext $context, ProjectRef $project, string $participant, ?string $category, int $version): void
    {
        $people = array_column($this->participants($context, $project), null, 'id');
        abort_unless(isset($people[$participant]), 404);
        $query = $this->preferences($context, $project)->where('participant_id', $participant);
        $current = $query->first();
        abort_unless((int) ($current->version ?? 0) === $version, 409, 'crew_kitchen_version_conflict');

        if ($category === 'needs' && $this->profiles->read($context, $people[$participant]['contactId'])['details']['needs'] === []) {
            throw ValidationException::withMessages(['category' => 'Leg de intoleranties of allergieën eerst vast op de contactfiche in Connect.']);
        }

        $expiry = $this->retention->capture($project);
        $this->query('preferences', $context, $project->id)->updateOrInsert(
            ['organisation_id' => $context->organisationId, 'project_id' => $project->id, 'participant_id' => $participant],
            ['category' => $category, 'version' => $version + 1, 'expires_on' => $expiry],
        );
        $this->audit->record($context, 'kitchen.crew.preference_saved', $participant, $version + 1, ['meal_preference']);
    }

    public function saveChoice(ExecutionContext $context, ProjectRef $project, string $participant, string $meal, ?bool $present, int $version): void
    {
        abort_unless(in_array($participant, array_column($this->participants($context, $project), 'id'), true), 404);
        $settings = $this->settings($context, $project);
        abort_unless($settings['version'] === $version, 409, 'crew_kitchen_version_conflict');
        $key = ['organisation_id' => $context->organisationId, 'project_id' => $project->id];
        $this->query('settings', $context, $project->id)->updateOrInsert($key, ['version' => $version + 1, 'mode' => 'manual', 'mode_confirmed' => $settings['confirmed']]);
        $slot = $key + ['participant_id' => $participant, 'meal' => $meal];
        $rows = $this->query('attendance', $context, $project->id);
        if ($present === null) {
            $rows->where($slot)->delete();
        } else {
            $rows->updateOrInsert($slot, ['present' => $present]);
        }
        $this->audit->record($context, 'kitchen.crew.attendance_changed', $project->id, $version + 1, ['attendance']);
    }

    public static function slot(ProjectRef $project, ?string $date, ?string $time): string
    {
        if ($date !== null && $time === null) {
            Meal::key($project, $date, 'breakfast');

            return $date;
        }

        return Meal::key($project, $date, $time);
    }

    /** @return list<Person> */
    private function participants(ExecutionContext $context, ProjectRef $project): array
    {
        return $this->crew->participants($context, $project, KitchenAccess::APP);
    }

    /** @return list<array{person:Person,selection:('vegi'|'needs'|null),category:('vegi'|'needs'|null),details:array<string,mixed>,version:int,legacy:?stdClass,automatic:bool,vegiChoice:bool,projectInstruction:?string}> */
    private function configured(ExecutionContext $context, ProjectRef $project): array
    {
        $people = $this->participants($context, $project);
        if ($people === []) {
            return [];
        }
        $prefs = $this->preferences($context, $project)->get()->keyBy('participant_id');
        $legacy = DB::table('kitchen_crew_links as link')->join('kitchen_eaters as eater', function ($join): void {
            $join->on('link.organisation_id', '=', 'eater.organisation_id')->on('link.project_id', '=', 'eater.project_id')
                ->on('link.eater_id', '=', 'eater.id');
        })->where('link.organisation_id', $context->organisationId)->where('link.project_id', $project->id)
            ->where('eater.expires_on', '>', KitchenRetention::today())
            ->get(['link.participant_id', 'eater.*'])->keyBy('participant_id');
        $profiles = $this->profiles->detailsFor($context, array_column($people, 'contactId'));
        $result = [];
        foreach ($people as $person) {
            $pref = $prefs->get($person['id']);
            $old = $legacy->get($person['id']);
            $profile = $profiles[$person['contactId']] ?? DietDetails::EMPTY;
            $confirmed = $old === null ? DietDetails::EMPTY : DietDetails::reveal($old->confirmed);
            $previous = $confirmed['needs'] !== [] ? 'needs'
                : (($old->meal_choice ?? null) === 'vegi' || array_intersect(['vegetarian', 'vegan'], $confirmed['wishes']) !== [] ? 'vegi' : null);
            $profileCategory = $profile['needs'] !== [] ? 'needs'
                : (array_intersect(['vegetarian', 'vegan'], $profile['wishes']) !== [] ? 'vegi' : null);
            $automatic = $profileCategory === 'needs' || ($pref === null && $profileCategory === 'vegi');
            $selection = match (true) {
                $profileCategory === 'needs' => 'needs',
                $pref !== null => $pref->category === 'vegi' ? 'vegi' : null,
                default => $profileCategory === 'vegi' || $previous === 'vegi' ? 'vegi' : null,
            };
            $result[] = ['person' => $person, 'selection' => $selection, 'category' => $selection,
                'vegiChoice' => $pref !== null ? $pref->category === 'vegi' : ($old->meal_choice ?? null) === 'vegi',
                'projectInstruction' => ($old->contact_id ?? null) === $person['contactId'] ? ($confirmed['projectInstruction'] ?? null) : null,
                'details' => $profile, 'version' => (int) ($pref->version ?? 0), 'legacy' => $old, 'automatic' => $automatic];
        }

        return $result;
    }

    /** @param list<string> $meals
     * @param array<array-key,array{legacy:?stdClass}> $eaters
     * @return array<string,array<string,bool>>
     */
    private function legacyAttendance(ExecutionContext $context, ProjectRef $project, array $meals, array $eaters): array
    {
        if (! array_any($eaters, static fn (array $entry): bool => $entry['legacy'] !== null)) {
            return [];
        }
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
     * @param array<string,array<string,bool>> $legacy
     */
    private function present(array $person, string $meal, array $choices, ?stdClass $row, array $legacy): bool
    {
        $day = $meal === 'default' ? null : substr($meal, 0, 10);
        $choice = $choices[$person['id']] ?? [];
        if ($day !== null && (($person['startsOn'] !== null && $day < $person['startsOn'])
            || ($person['endsOn'] !== null && $day > $person['endsOn']) || ($choice[$day] ?? null) === false)) {
            return false;
        }

        return $choice[$meal] ?? ($legacy[$row->id ?? ''][$meal] ?? null) ?? ($day === null ? null : ($choice[$day] ?? null))
            ?? $choice['default'] ?? (bool) ($row->default_present ?? true);
    }

    private function preferences(ExecutionContext $context, ProjectRef $project): Builder
    {
        return $this->query('preferences', $context, $project->id)->where('expires_on', '>', KitchenRetention::today());
    }

    private function query(string $table, ExecutionContext $context, string $project): Builder
    {
        return DB::table('kitchen_crew_'.$table)->where('organisation_id', $context->organisationId)->where('project_id', $project);
    }
}

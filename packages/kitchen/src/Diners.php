<?php

namespace Kampilo\Kitchen;

use Illuminate\Database\Query\Builder;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;
use Kampilo\Contracts\ExecutionContext;
use Kampilo\Contracts\MutationRecorder;
use Kampilo\Contracts\ProjectRef;
use stdClass;

/**
 * @phpstan-import-type ServicePerson from CrewMeals
 * @phpstan-type ServingCounts array{ordinary:?int,special:?int,total:?int,defaultOrdinary:int,override:?int,totalOverride:?int,version:int,expired:bool,vegi:?int,needs:?int,undecided:?int,children:?int,source:string}
 */
final class Diners
{
    public function __construct(
        private KitchenAccess $access,
        private ContactDiets $profiles,
        private DietDetails $details,
        private KitchenRetention $retention,
        private MutationRecorder $audit,
        private CrewMeals $crew,
    ) {}

    /** @return ServingCounts */
    public function servings(ExecutionContext $context, ProjectRef $project, string $meal, bool $previewRoster = false): array
    {
        return $this->servingsFor($context, $project, [$meal], $previewRoster)[$meal];
    }

    /**
     * @param  list<string>  $meals
     * @return array<string,ServingCounts>
     */
    public function servingsFor(ExecutionContext $context, ProjectRef $project, array $meals, bool $previewRoster = false): array
    {
        if ($meals === []) {
            return [];
        }
        $range = [min($meals), max($meals)];
        $counts = $this->counts($context, $project->id)
            ->where(fn (Builder $query) => $query->whereBetween('meal', $range)->orWhere('meal', 'default'))->get()->keyBy('meal');
        $default = (int) ($counts->get('default')->ordinary ?? 0);
        $roster = $previewRoster || $this->usesRoster($context, $project->id);
        $expired = $this->expired($project);
        $base = ['ordinary' => 0, 'vegi' => 0, 'needs' => 0, 'undecided' => 0, 'children' => 0];
        $people = [];
        $overrides = collect();
        $crew = [];
        $usingCrew = false;
        if (! $expired) {
            ['meals' => $crew, 'active' => $usingCrew] = $this->crew->counts($context, $project, $meals);
        }
        if (! $expired && ! $usingCrew) {
            $rows = $this->eaters($context, $project->id);
            if (! $roster) {
                $rows->where('legacy_counted', true);
            }
            foreach ($rows->get() as $person) {
                $defaultPresent = ! $roster || (bool) $person->default_present;
                $category = $this->category($person);
                $child = (int) $person->child;
                $people[(string) $person->id] = [$defaultPresent, $category, $child];
                $base[$category] += (int) $defaultPresent;
                $base['children'] += $defaultPresent ? $child : 0;
            }
            $overrides = DB::table('kitchen_eater_meals')->where('organisation_id', $context->organisationId)
                ->where('project_id', $project->id)->whereBetween('meal', $range)->get()->groupBy('meal');
        }
        $result = [];
        foreach ($meals as $meal) {
            $row = $counts->get($meal);
            $override = $row->ordinary ?? null;
            $totalOverride = ($row->is_total ?? false) ? (int) $override : null;
            $legacy = $roster && ! $usingCrew ? 0 : (int) ($override ?? $default);
            $source = [
                'defaultOrdinary' => $default, 'override' => $meal === 'default' || $override === null ? null : (int) $override,
                'totalOverride' => $totalOverride, 'version' => (int) ($row->version ?? 0), 'source' => $roster ? 'roster' : 'legacy', 'expired' => $expired,
            ];
            if ($expired) {
                $result[$meal] = $source + [
                    'ordinary' => $totalOverride !== null || $roster ? null : $legacy, 'special' => null, 'total' => $totalOverride,
                    'vegi' => null, 'needs' => null, 'undecided' => null, 'children' => null,
                ];

                continue;
            }
            $totals = $base;
            $totals['vegi'] += $crew[$meal]['vegi'] ?? 0;
            $totals['needs'] += $crew[$meal]['needs'] ?? 0;
            foreach ($overrides->get($meal, []) as $presence) {
                if (! isset($people[$presence->eater_id])) {
                    continue;
                }
                [$defaultPresent, $category, $child] = $people[$presence->eater_id];
                $delta = (int) $presence->present - (int) $defaultPresent;
                $totals[$category] += $delta;
                $totals['children'] += $delta * $child;
            }
            $special = $totals['vegi'] + $totals['needs'] + $totals['undecided'];
            // Apply attendance before splitting an inclusive total, regardless of the active roster.
            $ordinary = $totalOverride === null ? $legacy + $totals['ordinary'] : max(0, $totalOverride - $special);
            $result[$meal] = $source + [
                'ordinary' => $ordinary, 'special' => $special, 'total' => $ordinary + $special,
                'vegi' => $totals['vegi'], 'needs' => $totals['needs'], 'undecided' => $totals['undecided'],
                'children' => $totalOverride !== null || $legacy > 0 ? null : $totals['children'],
            ];
        }

        return $result;
    }

    public function expired(ProjectRef $project): bool
    {
        return $this->retention->projectExpiry($project) <= KitchenRetention::today();
    }

    public function usesRoster(ExecutionContext $context, string $project): bool
    {
        return ! $this->crew->settings($context, $project)['confirmed'] && $this->sources($context, $project)->exists();
    }

    public function activateRoster(ExecutionContext $context, string $id): void
    {
        DB::transaction(function () use ($context, $id): void {
            DietDetails::lock($context);
            $project = $this->access->project($context, $id, KitchenAccess::COUNTS);
            $this->access->project($context, $id, KitchenAccess::ROSTER);
            abort_if($this->crew->ownsPortions($context, $project), 409, 'kitchen_diets_managed_in_connect');
            $this->access->project($context, $id, KitchenAccess::ATTENDANCE);
            $this->access->project($context, $id, KitchenAccess::PEOPLE);
            abort_if($this->expired($project), 404);
            abort_if($this->crew->settings($context, $project)['confirmed'], 409, 'crew_kitchen_mode_changed');
            if ($this->usesRoster($context, $id)) {
                return;
            }
            abort_unless($this->eaters($context, $id)->exists(), 422, 'kitchen_roster_empty');
            $this->sources($context, $id)->insert(['organisation_id' => $context->organisationId, 'project_id' => $id, 'confirmed_at' => now()]);
            $this->audit->record($context, 'kitchen.roster.activated', $id, 1, ['calculation_source']);
        });
    }

    /** @return 'ordinary'|'vegi'|'needs'|'undecided' */
    private function category(stdClass $row): string
    {
        return $this->confirmedCategory($row->meal_choice, DietDetails::reveal($row->confirmed));
    }

    /**
     * @param array<string,mixed> $diet
     * @return 'ordinary'|'vegi'|'needs'|'undecided'
     */
    private function confirmedCategory(string $choice, array $diet): string
    {
        if ($diet['needs'] !== []) {
            return 'needs';
        }
        if ($choice === 'vegi' || array_intersect(['vegetarian', 'vegan'], $diet['wishes']) !== []) {
            return 'vegi';
        }

        return $choice === 'ordinary' ? 'ordinary' : 'undecided';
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
        if ($result === [] || $project->organisationId !== $context->organisationId) {
            return $result;
        }
        if ($this->crew->ownsPortions($context, $project)) {
            return $this->crew->servicePeopleFor($context, $project, $meals);
        }
        if ($this->expired($project)) {
            return $result;
        }

        foreach (array_keys($result) as $meal) {
            foreach ($this->legacyNames($context, $project, $meal, true) as $person) {
                $category = $this->confirmedCategory($person['mealChoice'], $person);
                $row = CrewMeals::servicePerson($person, $category, $person['mealChoice'] === 'vegi');
                if ($row !== null) {
                    $result[$meal][] = $row;
                }
            }
        }

        return $result;
    }

    /** @return list<array<string,mixed>> */
    public function names(ExecutionContext $context, ProjectRef $project, string $meal, bool $presentOnly = false, ?string $contact = null): array
    {
        if ($this->expired($project)) {
            return [];
        }
        if ($contact === null && $presentOnly && $this->crew->ownsPortions($context, $project)) {
            return $this->crew->names($context, $project, $meal);
        }
        $legacy = $this->legacyNames($context, $project, $meal, $presentOnly, $contact);

        return $contact === null && $presentOnly ? [...$legacy, ...$this->crew->names($context, $project, $meal)] : $legacy;
    }

    /** @return list<array<string,mixed>> */
    private function legacyNames(ExecutionContext $context, ProjectRef $project, string $meal, bool $presentOnly, ?string $contact = null): array
    {
        $query = $presentOnly ? $this->attending($context, $project->id, $meal, $this->usesRoster($context, $project->id)) : $this->eaters($context, $project->id);
        if ($contact !== null) {
            $query->where('contact_id', $contact);
        }
        $rows = $query->orderBy('id')->get();
        if ($contact === null) {
            $managed = $this->crew->managedContacts($context, $project);
            $rows = $rows->reject(fn (stdClass $row): bool => isset($managed[$row->contact_id]));
        }
        $presence = $this->attendance($context, $project->id, $meal)->pluck('present', 'eater_id')->all();
        $contacts = array_values($rows->map(static fn (stdClass $row): string => (string) $row->contact_id)->all());
        $revisions = $project->archived ? [] : $this->profiles->revisions($context, $contacts);
        $result = [];
        foreach ($rows as $row) {
            $result[] = DietDetails::reveal($row->confirmed) + [
                'projectInstruction' => null,
                'contactId' => $row->contact_id, 'revision' => $row->revision, 'child' => (bool) $row->child,
                'presence' => array_key_exists($row->id, $presence) ? (bool) $presence[$row->id] : null,
                'defaultPresent' => (bool) $row->default_present, 'mealChoice' => $row->meal_choice,
                'changed' => ! $project->archived && ($revisions[$row->contact_id] ?? null) !== $row->profile_revision,
            ];
        }

        return $result;
    }

    /** @return list<array<string,mixed>> */
    public function dayRoster(ExecutionContext $context, ProjectRef $project, string $date): array
    {
        if ($this->expired($project)) {
            return [];
        }
        $meals = array_map(fn (string $time): string => Meal::key($project, $date, $time), array_keys(Meal::DAY_TIMES));
        $overrides = DB::table('kitchen_eater_meals')->where('organisation_id', $context->organisationId)->where('project_id', $project->id)
            ->whereIn('meal', $meals)->get()->groupBy('eater_id');
        $rows = $this->eaters($context, $project->id)->orderBy('id')->get();

        return array_values($rows->map(function (stdClass $row) use ($date, $overrides): array {
            $presence = [];
            foreach ($overrides->get($row->id, collect()) as $override) {
                $presence[substr((string) $override->meal, strlen($date) + 1)] = (bool) $override->present;
            }
            $details = DietDetails::reveal($row->confirmed);

            return [
                'contactId' => (string) $row->contact_id, 'name' => (string) $details['name'], 'revision' => (string) $row->revision,
                'child' => (bool) $row->child, 'defaultPresent' => (bool) $row->default_present,
                'mealChoice' => (string) $row->meal_choice, 'presence' => (object) $presence,
            ];
        })->all());
    }

    /** @return list<array<string,mixed>> */
    public function categoryNames(ExecutionContext $context, ProjectRef $project, string $meal, string $category): array
    {
        if ($this->expired($project)) {
            return [];
        }
        if ($this->crew->ownsPortions($context, $project)) {
            return $this->crew->names($context, $project, $meal, $category);
        }
        $ids = $this->attending($context, $project->id, $meal, $this->usesRoster($context, $project->id))->get()
            ->filter(fn (stdClass $row): bool => match ($category) {
                'children' => (bool) $row->child && $this->category($row) !== 'ordinary',
                default => $this->category($row) === $category,
            })->pluck('contact_id')->all();

        $legacy = array_filter($this->legacyNames($context, $project, $meal, true),
            fn (array $person): bool => in_array($person['contactId'], $ids, true));

        return [...$legacy, ...$this->crew->names($context, $project, $meal, $category)];
    }

    public function ordinaryChildren(ExecutionContext $context, ProjectRef $project, string $meal): ?int
    {
        if ($this->expired($project) || $this->crew->ownsPortions($context, $project)) {
            return null;
        }

        $managed = $this->crew->managedContacts($context, $project);

        return $this->attending($context, $project->id, $meal, $this->usesRoster($context, $project->id))
            ->where('child', true)->get()->filter(fn (stdClass $row): bool => ! isset($managed[$row->contact_id])
                && $this->category($row) === 'ordinary')->count();
    }

    public function setCount(ExecutionContext $context, string $id, ?string $date, ?string $time, ?int $value, int $version): void
    {
        $this->setCounts($context, $id, $date, [['time' => $time, 'ordinary' => $value, 'version' => $version]]);
    }

    /** @param list<array{time:?string,ordinary:?int,version:int}> $changes */
    public function setCounts(ExecutionContext $context, string $id, ?string $date, array $changes, bool $inclusive = false): void
    {
        DB::transaction(function () use ($context, $id, $date, $changes, $inclusive): void {
            DietDetails::lock($context);
            $project = $this->access->project($context, $id, KitchenAccess::COUNTS);
            abort_if(! $inclusive && $this->usesRoster($context, $id), 409, 'kitchen_roster_active');
            abort_if($inclusive && $this->expired($project), 404);
            $meals = array_map(fn (array $change): string => Meal::key($project, $date, $change['time']), $changes);
            $current = $inclusive ? $this->servingsFor($context, $project, $meals) : [];
            $rows = $this->counts($context, $id);
            foreach ($changes as $key => ['ordinary' => $value, 'version' => $version]) {
                $meal = $meals[$key];
                if ($inclusive && $value !== null && $value < ($current[$meal]['special'] ?? 0)) {
                    throw ValidationException::withMessages(['changes.'.$key.'.total' => 'Het totaal kan niet lager zijn dan het aantal speciale porties.']);
                }
                abort_if($value === null && $meal === 'default', 422, 'kitchen_default_count_required');
                $row = (clone $rows)->where('meal', $meal)->first();
                abort_unless((int) ($row->version ?? 0) === $version, 409, 'kitchen_version_conflict');
                (clone $rows)->updateOrInsert(['organisation_id' => $context->organisationId, 'project_id' => $id, 'meal' => $meal],
                    ['ordinary' => $value, 'is_total' => $inclusive && $value !== null, 'version' => $version + 1]);
                $this->audit->record($context, 'kitchen.diners.count_changed', $id, $version + 1, [$inclusive ? 'total_count' : 'ordinary_count']);
            }
        });
    }

    /** @param array<string,mixed> $input */
    public function save(ExecutionContext $context, string $project, string $contact, ?string $revision, bool $child, array $input, bool $roster = false): void
    {
        DB::transaction(function () use ($context, $project, $contact, $revision, $child, $input, $roster): void {
            DietDetails::lock($context);
            $ref = $this->access->project($context, $project, $roster ? KitchenAccess::ROSTER : KitchenAccess::EDIT);
            $this->access->project($context, $project, KitchenAccess::PEOPLE);
            abort_if($this->crew->ownsPortions($context, $ref), 409, 'kitchen_diets_managed_in_connect');
            $rows = $this->eaters($context, $project);
            $existing = (clone $rows)->where('contact_id', $contact)->first();
            abort_unless(($existing->revision ?? null) === $revision, 409, 'kitchen_version_conflict');

            $prior = $existing === null ? DietDetails::EMPTY : DietDetails::reveal($existing->confirmed);
            $profileRevision = $existing->profile_revision ?? null;
            $details = $prior;
            $useContact = $input['useContact'] ?? false;
            $reviewedContact = array_key_exists('contactProfileRevision', $input);
            if (! $roster || array_key_exists('wishes', $input) || $useContact || $reviewedContact || array_key_exists('projectInstruction', $input)) {
                $this->access->project($context, $project, KitchenAccess::NAMES);
                $this->access->project($context, $project, KitchenAccess::EDIT);
                $source = $input;
                if ($useContact || $reviewedContact) {
                    $this->access->organisation($context, KitchenAccess::CONTACT_READ);
                    $profile = $this->profiles->read($context, $contact);
                    abort_if($reviewedContact && $profile['revision'] !== $input['contactProfileRevision'], 409, 'kitchen_version_conflict');
                    $profileRevision = $profile['revision'];
                    $source = $useContact ? $profile['details'] : $input;
                }
                $details = $this->details->validate($context, $source, $prior, ! $roster);
                $details['projectInstruction'] = $input['projectInstruction'] ?? null;
            }
            $details['name'] = $existing === null ? $this->profiles->contact($context, $contact)->label() : (string) $prior['name'];
            $default = $input['defaultPresent'] ?? ($existing->default_present ?? ! $roster);
            if (array_key_exists('defaultPresent', $input) || isset($input['attendance'])) {
                $this->access->project($context, $project, KitchenAccess::ATTENDANCE);
            }
            $expires = $this->retention->capture($ref);
            $values = [
                'confirmed' => DietDetails::seal($details), 'child' => $child,
                'revision' => (string) Str::uuid7(), 'profile_revision' => $profileRevision, 'expires_on' => $expires,
                'default_present' => $default, 'meal_choice' => $input['mealChoice'] ?? ($existing->meal_choice ?? 'unknown'),
                'version' => (int) ($existing->version ?? 0) + 1,
            ];
            $eaterId = $existing->id ?? (string) Str::uuid7();
            if ($existing === null) {
                DB::table('kitchen_eaters')->where('organisation_id', $context->organisationId)->where('project_id', $project)
                    ->where('contact_id', $contact)->where('expires_on', '<=', KitchenRetention::today())->delete();
                DB::table('kitchen_eaters')->insert($values + ['organisation_id' => $context->organisationId, 'project_id' => $project,
                    'id' => $eaterId, 'contact_id' => $contact, 'legacy_counted' => ! $roster]);
            } else {
                $rows->where('id', $existing->id)->update($values);
            }
            if (isset($input['attendance'])) {
                $change = $input['attendance'];
                $meal = Meal::key($ref, $change['date'], $change['time']);
                $this->writeAttendance($context, $project, $eaterId, $meal, $change['present']);
            }
            $this->audit->record($context, 'kitchen.diners.confirmed', $project, (int) $values['version'], ['project_diet']);
        });
    }

    public function presence(ExecutionContext $context, string $project, string $contact, string $date, string $time, ?bool $present, string $revision): void
    {
        DB::transaction(function () use ($context, $project, $contact, $date, $time, $present, $revision): void {
            DietDetails::lock($context);
            $ref = $this->access->project($context, $project, KitchenAccess::EDIT);
            $this->access->project($context, $project, KitchenAccess::NAMES);
            $this->access->project($context, $project, KitchenAccess::PEOPLE);
            $this->access->project($context, $project, KitchenAccess::ATTENDANCE);
            $meal = Meal::key($ref, $date, $time);
            $eaters = $this->eaters($context, $project);
            $row = (clone $eaters)->where('contact_id', $contact)->first();
            abort_if($row === null, 404);
            abort_unless($row->revision === $revision, 409, 'kitchen_version_conflict');
            $this->writeAttendance($context, $project, $row->id, $meal, $present);
            $eaters->where('id', $row->id)->update(['revision' => (string) Str::uuid7(), 'version' => (int) $row->version + 1]);
            $this->audit->record($context, 'kitchen.diners.attendance_changed', $project, (int) $row->version + 1, ['meal_attendance']);
        });
    }

    public function remove(ExecutionContext $context, string $project, string $contact, string $revision): void
    {
        DB::transaction(function () use ($context, $project, $contact, $revision): void {
            DietDetails::lock($context);
            $this->access->project($context, $project, KitchenAccess::EDIT);
            $this->access->project($context, $project, KitchenAccess::NAMES);
            $this->access->project($context, $project, KitchenAccess::PEOPLE);
            $rows = $this->eaters($context, $project)->where('contact_id', $contact);
            $row = $rows->first();
            abort_if($row === null, 404);
            abort_unless($row->revision === $revision, 409, 'kitchen_version_conflict');
            $rows->delete();
            $this->audit->record($context, 'kitchen.diners.removed', $project, (int) $row->version + 1, ['project_diet']);
        });
    }

    /** @param list<array{contact:string,revision:string,time:string,present:?bool}> $changes */
    public function saveAttendance(ExecutionContext $context, string $id, string $date, array $changes): void
    {
        DB::transaction(function () use ($context, $id, $date, $changes): void {
            DietDetails::lock($context);
            $project = $this->access->project($context, $id, KitchenAccess::ATTENDANCE);
            $this->access->project($context, $id, KitchenAccess::PEOPLE);
            abort_if($this->expired($project), 404);
            $rows = $this->eaters($context, $id)->whereIn('contact_id', array_column($changes, 'contact'))->get()->keyBy('contact_id');
            $updated = [];
            foreach ($changes as $change) {
                $row = $rows->get($change['contact']);
                abort_if($row === null, 404);
                abort_unless($row->revision === $change['revision'], 409, 'kitchen_version_conflict');
                $meal = Meal::key($project, $date, $change['time']);
                $this->writeAttendance($context, $id, $row->id, $meal, $change['present']);
                $updated[$row->id] = (int) $row->version + 1;
            }
            foreach ($updated as $eater => $version) {
                $this->eaters($context, $id)->where('id', $eater)->update(['revision' => (string) Str::uuid7(), 'version' => $version]);
            }
            $this->audit->record($context, 'kitchen.diners.attendance_changed', $id, 1, ['meal_attendance']);
        });
    }

    private function writeAttendance(ExecutionContext $context, string $project, string $eater, string $meal, ?bool $present): void
    {
        $rows = $this->attendance($context, $project, $meal);
        if ($present === null) {
            $rows->where('eater_id', $eater)->delete();

            return;
        }
        $rows->updateOrInsert(['organisation_id' => $context->organisationId, 'project_id' => $project, 'eater_id' => $eater, 'meal' => $meal],
            ['present' => $present]);
    }

    private function attending(ExecutionContext $context, string $project, string $meal, bool $roster): Builder
    {
        $absent = $this->attendance($context, $project, $meal)->where('present', false)->select('eater_id');
        $rows = $this->eaters($context, $project)->whereNotIn('id', $absent);
        if (! $roster) {
            return $rows->where('legacy_counted', true);
        }
        $present = $this->attendance($context, $project, $meal)->where('present', true)->select('eater_id');

        return $rows->where(fn (Builder $query) => $query->where('default_present', true)->orWhereIn('id', $present));
    }

    private function sources(ExecutionContext $context, string $project): Builder
    {
        return DB::table('kitchen_roster_sources')->where('organisation_id', $context->organisationId)->where('project_id', $project);
    }

    private function counts(ExecutionContext $context, string $project): Builder
    {
        return DB::table('kitchen_meal_counts')->where('organisation_id', $context->organisationId)->where('project_id', $project);
    }

    private function eaters(ExecutionContext $context, string $project): Builder
    {
        return DB::table('kitchen_eaters')->where('organisation_id', $context->organisationId)->where('project_id', $project)
            ->where('expires_on', '>', KitchenRetention::today());
    }

    private function attendance(ExecutionContext $context, string $project, string $meal): Builder
    {
        return DB::table('kitchen_eater_meals')->where('organisation_id', $context->organisationId)->where('project_id', $project)->where('meal', $meal);
    }
}

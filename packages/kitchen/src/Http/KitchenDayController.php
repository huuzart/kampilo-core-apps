<?php

namespace Kampilo\Kitchen\Http;

use Carbon\CarbonImmutable;
use DateTimeImmutable;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Inertia\Inertia;
use Kampilo\Contracts\Authorization;
use Kampilo\Contracts\ExecutionContext;
use Kampilo\Contracts\ProjectRef;
use Kampilo\Contracts\ProjectWorkspace;
use Kampilo\Kitchen\ContactDiets;
use Kampilo\Kitchen\CrewMeals;
use Kampilo\Kitchen\Diners;
use Kampilo\Kitchen\KitchenAccess;
use Kampilo\Kitchen\Meal;
use Kampilo\Kitchen\Substances;
use Symfony\Component\HttpFoundation\Response;

final class KitchenDayController
{
    public function __construct(
        private KitchenAccess $access,
        private Authorization $authorization,
        private ProjectWorkspace $workspace,
        private Diners $diners,
        private CrewMeals $crew,
        private ContactDiets $profiles,
        private Substances $substances,
    ) {}

    public function index(Request $request, string $organisation, string $project): Response
    {
        $context = $this->context($request);
        $ref = $this->access->project($context, $project, KitchenAccess::TOTALS);
        $input = $request->validate(['date' => ['nullable', 'date_format:Y-m-d'],
            'menuView' => ['nullable', 'in:today,full,meal'], 'menuTime' => ['nullable', 'in:'.implode(',', array_keys(Meal::TIMES))],
            'menuDate' => ['nullable', 'date_format:Y-m-d']]);
        $api = $request->routeIs('kitchen.api.*');
        $date = $input['date'] ?? ($api ? $ref->startsOn : null);
        $people = $this->access->permitsProject($context, $ref, KitchenAccess::PEOPLE);
        $diet = $people && $this->access->permitsProject($context, $ref, KitchenAccess::NAMES);
        $roster = $people && $this->access->permitsProject($context, $ref, KitchenAccess::ROSTER);
        $attendance = $people && $this->access->permitsProject($context, $ref, KitchenAccess::ATTENDANCE);
        $mayCount = $this->access->permitsProject($context, $ref, KitchenAccess::COUNTS);
        $settings = $this->crew->settings($context, $ref);
        $times = $api ? Meal::DAY_TIMES : Meal::TIMES;
        $rows = [];
        $previous = $next = null;
        if ($date !== null && $ref->startsOn !== null && $ref->endsOn !== null) {
            Meal::key($ref, $date, 'breakfast');
            $rows = DB::transaction(function () use ($context, $ref, $date, $api, $roster, $times): array {
                $meals = array_map(fn (string $time): string => Meal::key($ref, $date, $time), array_keys($times));
                $counts = $this->diners->servingsFor($context, $ref, $meals);
                $first = $counts[$meals[0]];
                $preview = $api && $roster && $first['source'] === 'legacy' && ! $first['expired']
                    ? $this->diners->servingsFor($context, $ref, $meals, true) : [];
                $rows = [];
                foreach ($times as $time => $label) {
                    $meal = $date.':'.$time;
                    $mealCounts = $counts[$meal];
                    $rows[] = ['time' => $time, 'label' => $label, 'counts' => $api ? $mealCounts : [
                        'total' => $mealCounts['total'], 'totalOverride' => $mealCounts['totalOverride'],
                        'special' => $mealCounts['special'], 'version' => $mealCounts['version'],
                    ], 'preview' => $preview[$meal]['total'] ?? null];
                }

                return $rows;
            });
            $day = CarbonImmutable::parse($date);
            $previous = $date > $ref->startsOn ? $day->subDay()->toDateString() : null;
            $next = $date < $ref->endsOn ? $day->addDay()->toDateString() : null;
        }
        $data = [
            'project' => ['id' => $ref->id, 'name' => $ref->name, 'startsOn' => $ref->startsOn, 'endsOn' => $ref->endsOn],
            'date' => $date, 'previous' => $previous, 'next' => $next, 'rows' => $rows,
            'crewSettingsUrl' => $diet && ! $this->diners->expired($ref)
                ? route('kitchen.web.crew-meals.index', ['organisation' => $organisation, 'project' => $project], false) : null,
            'rosterActive' => $this->diners->usesRoster($context, $project), 'expired' => $ref->endsOn !== null && $this->diners->expired($ref),
            'canMenu' => $this->access->permitsProject($context, $ref, KitchenAccess::MENU),
        ];
        if ($api) {
            return response()->json($data + [
                'canPeople' => $people, 'canDiet' => $diet, 'canRoster' => $roster, 'canAttend' => $attendance,
                'canEditDiet' => $diet && $this->access->permitsProject($context, $ref, KitchenAccess::EDIT),
                'canFind' => $roster && $this->authorization->allows($context, 'core', 'core.contacts.lookup'),
                'canUseContactDiet' => $diet && $this->access->permitsOrganisation($context, KitchenAccess::CONTACT_READ),
                'substances' => $diet ? array_values($this->substances->catalog($context)) : [],
                'canConvert' => $roster && $attendance && $mayCount && ! $settings['confirmed'],
            ]);
        }
        $canCount = $mayCount && ! $data['expired'];
        Inertia::encryptHistory();

        return Inertia::render('kitchen/day', $data + [
            'times' => $times,
            'days' => fn (): array => $ref->startsOn !== null && $ref->endsOn !== null
                ? $this->calendar($context, $ref, $ref->startsOn, $ref->endsOn) : [],
            'canCount' => $canCount,
            'organisation' => $request->attributes->get('kampilo.organisation'),
            'appWorkspace' => $this->workspace->menu($context, KitchenAccess::APP, $ref, 'kitchen.web.day.index'),
            'menuView' => $input['menuView'] ?? null, 'menuTime' => $input['menuTime'] ?? null, 'menuDate' => $input['menuDate'] ?? null,
        ])->toResponse($request);
    }

    /** @return list<array{date:string,totals:array<string,?int>,groups:array<string,array{ordinary:?int,vegi:?int,needs:?int}>}> */
    private function calendar(ExecutionContext $context, ProjectRef $project, string $first, string $last): array
    {
        return DB::transaction(function () use ($context, $project, $first, $last): array {
            $days = [];
            $meals = [];
            $end = new DateTimeImmutable($last);
            for ($day = new DateTimeImmutable($first); $day <= $end; $day = $day->modify('+1 day')) {
                $date = $day->format('Y-m-d');
                $days[] = $date;
                foreach (array_keys(Meal::TIMES) as $time) {
                    $meals[] = $date.':'.$time;
                }
            }
            $counts = $this->diners->servingsFor($context, $project, $meals);
            $result = [];
            foreach ($days as $date) {
                $totals = [];
                $groups = [];
                foreach (array_keys(Meal::TIMES) as $time) {
                    $meal = $counts[$date.':'.$time];
                    $totals[$time] = $meal['total'];
                    $groups[$time] = ['ordinary' => $meal['ordinary'], 'vegi' => $meal['vegi'], 'needs' => $meal['needs']];
                }
                $result[] = ['date' => $date, 'totals' => $totals, 'groups' => $groups];
            }

            return $result;
        });
    }

    public function counts(Request $request, string $organisation, string $project): Response
    {
        $inclusive = $request->routeIs('kitchen.web.*');
        $field = $inclusive ? 'total' : 'ordinary';
        $times = $inclusive ? Meal::TIMES : Meal::DAY_TIMES;
        $input = $request->validate([
            'date' => ['required', 'date_format:Y-m-d'],
            'changes' => ['required', 'array', 'list', 'min:1', 'max:'.count($times)],
            'changes.*' => ['required', 'array:time,'.$field.',version'],
            'changes.*.time' => ['required', 'distinct', 'in:'.implode(',', array_keys($times))],
            'changes.*.'.$field => ['present', 'nullable', 'integer', 'min:0', 'max:100000'],
            'changes.*.version' => ['required', 'integer', 'min:0'],
        ]);
        $changes = array_map(fn (array $change): array => [
            'time' => (string) $change['time'], 'ordinary' => $change[$field] === null ? null : (int) $change[$field],
            'version' => (int) $change['version'],
        ], array_values($input['changes']));
        $this->diners->setCounts($this->context($request), $project, $input['date'], $changes, $inclusive);

        return response()->noContent();
    }

    public function meal(Request $request, string $organisation, string $project): Response
    {
        $context = $this->context($request);
        $input = $request->validate([
            'date' => ['required', 'date_format:Y-m-d'],
            'time' => ['required', 'in:'.implode(',', array_keys(Meal::TIMES))],
            'scope' => ['required', 'in:all,ordinary,vegi,needs'],
            'archive' => ['sometimes', 'boolean'],
        ]);
        $archive = (bool) ($input['archive'] ?? false);
        $ref = $this->access->project($context, $project, KitchenAccess::TOTALS, $archive);
        $meal = Meal::key($ref, $input['date'], $input['time']);
        $scope = $input['scope'];
        $keys = $scope === 'all' ? ['ordinary', 'vegi', 'needs', 'undecided', 'total'] : [$scope];
        $canReadNames = ! $archive && ($scope === 'all' || $scope === 'vegi' || $scope === 'needs')
            && $this->access->permitsProject($context, $ref, KitchenAccess::PEOPLE)
            && $this->access->permitsProject($context, $ref, KitchenAccess::NAMES);

        return $this->privateJson(DB::transaction(function () use ($context, $ref, $meal, $keys, $canReadNames): array {
            $servings = $this->diners->servings($context, $ref, $meal);
            $counts = array_intersect_key($servings, array_flip($keys));
            $people = null;
            if ($canReadNames && ! $servings['expired']) {
                $people = [];
                foreach (array_intersect(['vegi', 'needs'], $keys) as $group) {
                    $rows = ($servings[$group] ?? 0) > 0 ? $this->diners->categoryNames($context, $ref, $meal, $group) : [];
                    $people[$group] = array_map(fn (array $row): string => (string) $row['name'], $rows);
                }
            }

            return ['counts' => $counts, 'people' => $people];
        }));
    }

    public function roster(Request $request, string $organisation, string $project): Response
    {
        $context = $this->context($request);
        $ref = $this->access->project($context, $project, KitchenAccess::PEOPLE);
        $date = (string) $request->validate(['date' => ['required', 'date_format:Y-m-d']])['date'];
        Meal::key($ref, $date, 'breakfast');

        return $this->privateJson(['people' => $this->diners->dayRoster($context, $ref, $date)]);
    }

    public function details(Request $request, string $organisation, string $project): Response
    {
        $context = $this->context($request);
        $ref = $this->access->project($context, $project, KitchenAccess::TOTALS);
        $this->access->project($context, $project, KitchenAccess::PEOPLE);
        $this->access->project($context, $project, KitchenAccess::NAMES);
        $input = $request->validate([
            'date' => ['required', 'date_format:Y-m-d'], 'time' => ['required', 'in:'.implode(',', array_keys(Meal::TIMES))],
            'category' => ['required', 'in:vegi,needs,children'],
        ]);
        $meal = Meal::key($ref, $input['date'], $input['time']);
        $data = DB::transaction(fn (): array => [
            'people' => $this->diners->categoryNames($context, $ref, $meal, $input['category']),
            'ordinaryChildren' => $input['category'] === 'children' ? $this->diners->ordinaryChildren($context, $ref, $meal) : null,
        ]);

        return $this->privateJson($data);
    }

    public function person(Request $request, string $organisation, string $project, string $contact): Response
    {
        $context = $this->context($request);
        $ref = $this->access->project($context, $project, KitchenAccess::ROSTER);
        $this->access->project($context, $project, KitchenAccess::PEOPLE);
        abort_if($this->diners->expired($ref), 404);
        $existing = $this->diners->names($context, $ref, 'default', false, $contact)[0] ?? null;
        $canDiet = $this->access->permitsProject($context, $ref, KitchenAccess::NAMES);
        if ($request->query('source') === 'contact' && $existing !== null) {
            $this->access->project($context, $project, KitchenAccess::NAMES);
            $this->access->organisation($context, KitchenAccess::CONTACT_READ);

            $profile = $this->profiles->read($context, $contact);

            return $this->privateJson(['contactDiet' => $profile]);
        }
        if ($existing === null) {
            abort_unless($this->authorization->allows($context, 'core', 'core.contacts.lookup'), 403);
            $name = $this->profiles->contact($context, $contact)->label();
            $shared = $canDiet && $this->access->permitsOrganisation($context, KitchenAccess::CONTACT_READ)
                ? $this->profiles->read($context, $contact) : null;

            return $this->privateJson(['person' => null, 'name' => $name, 'contactDiet' => isset($shared['revision']) ? $shared : null]);
        }
        $fields = ['name', 'contactId', 'revision', 'child', 'defaultPresent', 'mealChoice'];
        if ($canDiet) {
            $fields = [...$fields, 'wishes', 'otherWish', 'needs', 'instruction', 'projectInstruction', 'changed'];
        }

        return $this->privateJson(['person' => array_intersect_key($existing, array_flip($fields)), 'name' => $existing['name'], 'contactDiet' => null]);
    }

    public function savePerson(Request $request, string $organisation, string $project, string $contact): Response
    {
        $input = $request->validate([
            'revision' => ['present', 'nullable', 'uuid'], 'child' => ['required', 'boolean'],
            'mealChoice' => ['required', 'in:ordinary,vegi,unknown'], 'defaultPresent' => ['sometimes', 'boolean'],
            'wishes' => ['sometimes', 'array'], 'needs' => ['sometimes', 'array'], 'otherWish' => ['nullable', 'string'],
            'instruction' => ['nullable', 'string'], 'projectInstruction' => ['nullable', 'string', 'max:400'], 'useContact' => ['sometimes', 'boolean'],
            'contactProfileRevision' => ['sometimes', 'nullable', 'uuid'],
            'attendance' => ['sometimes', 'array:date,time,present'],
            'attendance.date' => ['required_with:attendance', 'date_format:Y-m-d'],
            'attendance.time' => ['required_with:attendance', 'in:'.implode(',', array_keys(Meal::TIMES))],
            'attendance.present' => ['present_with:attendance', 'nullable', 'boolean'],
        ]);
        $context = $this->context($request);
        if ($input['revision'] === null) {
            abort_unless($this->authorization->allows($context, 'core', 'core.contacts.lookup'), 403);
        }
        $this->diners->save($context, $project, $contact, $input['revision'], (bool) $input['child'], $input, true);

        return response()->noContent();
    }

    public function attendance(Request $request, string $organisation, string $project): Response
    {
        $input = $request->validate([
            'date' => ['required', 'date_format:Y-m-d'], 'changes' => ['required', 'array', 'list', 'max:1000'],
            'changes.*' => ['required', 'array:contact,revision,time,present'],
            'changes.*.contact' => ['required', 'uuid'], 'changes.*.revision' => ['required', 'uuid'],
            'changes.*.time' => ['required', 'in:'.implode(',', array_keys(Meal::DAY_TIMES))],
            'changes.*.present' => ['present', 'nullable', 'boolean'],
        ]);
        $this->diners->saveAttendance($this->context($request), $project, $input['date'], $input['changes']);

        return response()->noContent();
    }

    public function convert(Request $request, string $organisation, string $project): Response
    {
        $request->validate(['reviewed' => ['accepted']]);
        $this->diners->activateRoster($this->context($request), $project);

        return response()->noContent();
    }

    /** @param array<string,mixed> $data */
    private function privateJson(array $data): Response
    {
        return response()->json($data, 200, ['Cache-Control' => 'private, no-store']);
    }

    private function context(Request $request): ExecutionContext
    {
        $context = $request->attributes->get('kampilo.context');
        abort_unless($context instanceof ExecutionContext, 404);

        return $context;
    }
}

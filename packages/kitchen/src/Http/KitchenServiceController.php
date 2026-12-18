<?php

namespace Kampilo\Kitchen\Http;

use Carbon\CarbonImmutable;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Inertia\Inertia;
use Kampilo\Contracts\ExecutionContext;
use Kampilo\Contracts\ProjectRef;
use Kampilo\Contracts\ProjectWorkspace;
use Kampilo\Kitchen\DietDetails;
use Kampilo\Kitchen\KitchenAccess;
use Kampilo\Kitchen\Meal;
use Kampilo\Kitchen\MealDistribution;
use Kampilo\Kitchen\MenuPlan;
use Symfony\Component\HttpFoundation\Response;

final class KitchenServiceController
{
    public function __construct(
        private KitchenAccess $access,
        private MenuPlan $menu,
        private MealDistribution $distribution,
        private ProjectWorkspace $workspace,
    ) {}

    private function context(Request $request): ExecutionContext
    {
        $context = $request->attributes->get('kampilo.context');
        abort_unless($context instanceof ExecutionContext, 404);

        return $context;
    }

    private function project(ExecutionContext $context, string $project): ProjectRef
    {
        $ref = $this->access->project($context, $project, KitchenAccess::MENU);
        $this->access->project($context, $project, KitchenAccess::TOTALS);

        return $ref;
    }

    /** @return array{?string,string} */
    private function initial(ProjectRef $project): array
    {
        if ($project->startsOn === null || $project->endsOn === null) {
            return [null, 'breakfast'];
        }
        $now = CarbonImmutable::now('Europe/Brussels');
        $today = $now->toDateString();
        $slots = ['breakfast' => '09:30', 'morning-snack' => '11:00', 'lunch' => '13:30',
            'afternoon-snack' => '16:30', 'dinner' => '19:30', 'fifth-meal' => '23:59'];
        $planned = DB::table('kitchen_planned_dishes')->where('organisation_id', $project->organisationId)
            ->where('project_id', $project->id)->whereNull('archived_at')
            ->whereBetween('meal', [$project->startsOn.':', $project->endsOn.':z'])->distinct()->pluck('meal');
        $schedule = [];
        foreach ($planned as $meal) {
            [$day, $time] = explode(':', $meal, 2);
            if (isset($slots[$time])) {
                $schedule[$day.' '.$slots[$time]] = [$day, $time];
            }
        }
        ksort($schedule);
        $fallback = [max($project->startsOn, min($today, $project->endsOn)), 'breakfast'];
        foreach ($schedule as $until => $moment) {
            if ($until >= $now->format('Y-m-d H:i')) {
                return $moment;
            }
            $fallback = $moment;
        }

        return $fallback;
    }

    public function index(Request $request, string $organisation, string $project): Response
    {
        $context = $this->context($request);
        $ref = $this->project($context, $project);
        $input = $request->validate([
            'date' => ['sometimes', 'required', 'date_format:Y-m-d'],
            'time' => ['sometimes', 'required', 'string', 'in:'.implode(',', array_keys(Meal::TIMES))],
            'mode' => ['sometimes', 'in:cook,serve'],
        ]);
        if (isset($input['date']) || isset($input['time'])) {
            Meal::key($ref, $input['date'] ?? null, $input['time'] ?? null);
            [$date, $time] = [$input['date'], $input['time']];
        } else {
            [$date, $time] = $this->initial($ref);
        }

        // Propagate the implicit selection to the counts report on first entry.
        if ($date !== null) {
            $request->attributes->set('kampilo.project.reportQuery', ['date' => $date, 'time' => $time]);
        }

        return Inertia::render('kitchen/menu', [
            'organisation' => $request->attributes->get('kampilo.organisation'),
            'appWorkspace' => $this->workspace->menu($context, KitchenAccess::APP, $ref, 'kitchen.web.service'),
            'project' => ['id' => $ref->id, 'name' => $ref->name, 'startsOn' => $ref->startsOn, 'endsOn' => $ref->endsOn],
            'service' => true, 'date' => $date, 'time' => $time, 'times' => Meal::TIMES, 'mode' => $input['mode'] ?? 'cook',
        ])->toResponse($request);
    }

    public function meal(Request $request, string $organisation, string $project): Response
    {
        return $this->respond($request, $project, false);
    }

    public function save(Request $request, string $organisation, string $project): Response
    {
        return $this->respond($request, $project, true);
    }

    private function respond(Request $request, string $project, bool $write): Response
    {
        abort_unless($request->expectsJson(), 406);
        $context = $this->context($request);
        $data = DB::transaction(function () use ($request, $context, $project, $write): array {
            if ($write) {
                DietDetails::lock($context);
            }
            $ref = $this->project($context, $project);
            if ($write) {
                foreach ([KitchenAccess::PEOPLE, KitchenAccess::NAMES, KitchenAccess::REPORT_NAMES, KitchenAccess::PLAN, KitchenAccess::EDIT] as $action) {
                    $this->access->project($context, $project, $action);
                }
            }
            $input = $request->validate([
                'date' => ['required', 'date_format:Y-m-d'], 'time' => ['required', 'string', 'in:'.implode(',', array_keys(Meal::TIMES))],
            ] + ($write ? [
                'version' => ['required', 'integer', 'min:0'], 'stamp' => ['required', 'string', 'size:64'],
                'assignments' => ['present', 'array', 'list', 'max:100000'], 'assignments.*' => ['required', 'array:key,dish'],
                'assignments.*.key' => ['required', 'string', 'size:64', 'distinct:strict'],
                'assignments.*.dish' => ['required', 'uuid'], 'ordinary' => ['present', 'nullable', 'uuid'],
                'checked' => ['required', 'accepted'],
            ] : []));
            $meal = Meal::key($ref, $input['date'], $input['time']);
            $current = $this->menu->service($context, $ref, $meal);
            if (! $write) {
                return $current;
            }
            $this->distribution->save($context, $ref, $meal, $current, $input);

            return $this->menu->service($context, $ref, $meal);
        });

        return response()->json($data, 200, ['Cache-Control' => 'private, no-store']);
    }
}

<?php

namespace Kampilo\Kitchen\Http;

use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Inertia\Inertia;
use Kampilo\Contracts\ExecutionContext;
use Kampilo\Contracts\ProjectRef;
use Kampilo\Contracts\ProjectWorkspace;
use Kampilo\Kitchen\CrewMeals;
use Kampilo\Kitchen\DietDetails;
use Kampilo\Kitchen\Diners;
use Kampilo\Kitchen\KitchenAccess;
use Kampilo\Kitchen\Meal;
use Symfony\Component\HttpFoundation\Response;

final class KitchenCrewController
{
    public function __construct(
        private KitchenAccess $access,
        private CrewMeals $crew,
        private Diners $diners,
        private ProjectWorkspace $workspace,
    ) {}

    public function index(Request $request, string $organisation, string $project): Response
    {
        $context = $this->context($request);
        $ref = $this->project($context, $project);
        $canAttend = $this->access->permitsProject($context, $ref, KitchenAccess::ATTENDANCE);
        $api = $request->routeIs('kitchen.api.*');
        $people = $api ? $this->crew->people($context, $ref) : $this->crew->attendancePeople($context, $ref);
        $data = [
            'project' => $ref->jsonSerialize() + ['startsOn' => $ref->startsOn, 'endsOn' => $ref->endsOn],
            'people' => $people,
            'canAttend' => $canAttend,
            'attendanceVersion' => $this->crew->settings($context, $ref)['version'],
            'choices' => (object) ($canAttend ? $this->crew->choices($context, $ref) : []),
            'times' => Meal::TIMES,
        ];
        if ($api) {
            return response()->json($data + ['canEdit' => $this->access->permitsProject($context, $ref, KitchenAccess::EDIT)
                && $this->access->permitsOrganisation($context, KitchenAccess::CONTACT_READ)], 200, ['Cache-Control' => 'private, no-store']);
        }
        Inertia::encryptHistory();

        return Inertia::render('kitchen/crew-meals', $data + [
            'organisation' => $request->attributes->get('kampilo.organisation'),
            'path' => route('kitchen.web.crew-meals.index', ['organisation' => $organisation, 'project' => $project], false),
            'appWorkspace' => $this->workspace->menu($context, KitchenAccess::APP, $ref, 'kitchen.web.day.index'),
        ])->toResponse($request);
    }

    public function preference(Request $request, string $organisation, string $project, string $participant): Response
    {
        $context = $this->context($request);
        $input = $request->validate([
            'category' => ['present', 'nullable', 'in:vegi,needs'],
            'version' => ['required', 'integer', 'min:0'],
        ]);
        DB::transaction(function () use ($context, $project, $participant, $input): void {
            $ref = $this->lock($context, $project);
            $this->access->project($context, $project, KitchenAccess::EDIT);
            $this->access->organisation($context, KitchenAccess::CONTACT_READ);
            $this->crew->savePreference($context, $ref, strtolower($participant), $input['category'], (int) $input['version']);
        }, 3);

        return response()->noContent();
    }

    public function attendance(Request $request, string $organisation, string $project): Response
    {
        $context = $this->context($request);
        $input = $request->validate([
            'date' => ['nullable', 'date_format:Y-m-d'],
            'time' => ['nullable', 'in:'.implode(',', array_keys(Meal::TIMES))],
            'version' => ['required', 'integer', 'min:0'],
            'participant' => ['required', 'uuid'],
            'present' => ['present', 'nullable', 'boolean'],
        ]);
        DB::transaction(function () use ($context, $project, $input): void {
            $ref = $this->lock($context, $project);
            $this->access->project($context, $project, KitchenAccess::ATTENDANCE);
            $slot = CrewMeals::slot($ref, $input['date'] ?? null, $input['time'] ?? null);
            $this->crew->saveChoice($context, $ref, strtolower($input['participant']), $slot,
                $input['present'] === null ? null : (bool) $input['present'], (int) $input['version']);
        }, 3);

        return response()->noContent();
    }

    private function project(ExecutionContext $context, string $id): ProjectRef
    {
        $project = $this->access->project($context, $id, KitchenAccess::PEOPLE);
        $this->access->project($context, $id, KitchenAccess::NAMES);
        abort_if($this->diners->expired($project), 404);

        return $project;
    }

    private function lock(ExecutionContext $context, string $id): ProjectRef
    {
        DietDetails::lock($context);
        abort_if(DB::table('projects')->where('organisation_id', $context->organisationId)->where('public_id', $id)->lockForUpdate()->first() === null, 404);

        return $this->project($context, $id);
    }

    private function context(Request $request): ExecutionContext
    {
        $context = $request->attributes->get('kampilo.context');
        abort_unless($context instanceof ExecutionContext, 404);

        return $context;
    }
}

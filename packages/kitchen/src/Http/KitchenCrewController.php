<?php

namespace Kampilo\Kitchen\Http;

use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Inertia\Inertia;
use Kampilo\Contracts\ContactSelection;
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
        private ContactSelection $contacts,
        private ProjectWorkspace $workspace,
    ) {}

    public function index(Request $request, string $organisation, string $project): Response
    {
        $context = $this->context($request);
        $ref = $this->project($context, $project);
        $participants = $this->crew->participants($context, $ref);
        $labels = $this->contacts->people($context, array_column($participants, 'contactId'));
        $canLink = $this->canLink($context, $ref);
        $legacy = $canLink ? $this->crew->legacy($context, $ref) : [];
        $links = $canLink ? $this->crew->links($context, $ref) : [];
        $legacyByContact = array_column($legacy, null, 'contact_id');
        $people = array_map(static function (array $participant) use ($labels, $legacyByContact, $links): array {
            $entry = $legacyByContact[$participant['contactId']] ?? null;

            return $participant + ['name' => $labels[$participant['contactId']]->displayName ?? 'Contact niet meer beschikbaar',
                'eater' => $entry->id ?? null, 'linked' => isset($links[$participant['id']]) && ($entry->id ?? null) === $links[$participant['id']]];
        }, $participants);
        $unmatched = [];
        foreach (array_diff_key($legacyByContact, $labels) as $row) {
            $unmatched[] = (string) (DietDetails::reveal($row->confirmed)['name'] ?? 'Onbekend contact');
        }
        $data = $this->crew->settings($context, $ref) + [
            'project' => $ref->jsonSerialize() + ['startsOn' => $ref->startsOn, 'endsOn' => $ref->endsOn], 'people' => $people,
            'extras' => (object) $this->crew->extras($context, $ref),
            'choices' => (object) $this->crew->choices($context, $ref),
            'times' => Meal::TIMES, 'unmatched' => $unmatched, 'canLink' => $canLink,
        ];
        if ($request->routeIs('kitchen.api.*')) {
            return response()->json($data, 200, ['Cache-Control' => 'private, no-store']);
        }
        Inertia::encryptHistory();

        return Inertia::render('kitchen/crew-meals', $data + [
            'organisation' => $request->attributes->get('kampilo.organisation'),
            'path' => route('kitchen.web.crew-meals.index', ['organisation' => $organisation, 'project' => $project], false),
            'appWorkspace' => $this->workspace->menu($context, KitchenAccess::APP, $ref, 'kitchen.web.day.index'),
        ])->toResponse($request);
    }

    public function preview(Request $request, string $organisation, string $project): Response
    {
        $context = $this->context($request);
        $ref = $this->project($context, $project);
        [$mode, $version, $links] = $this->modeInput($request);

        return response()->json($this->comparison($context, $ref, $mode, $version, $links), 200, ['Cache-Control' => 'private, no-store']);
    }

    public function mode(Request $request, string $organisation, string $project): Response
    {
        $context = $this->context($request);
        [$mode, $version, $links] = $this->modeInput($request);
        $input = $request->validate(['preview' => ['required', 'regex:/\A[a-f0-9]{64}\z/'], 'acknowledgeUnlinked' => ['sometimes', 'boolean']]);
        DB::transaction(function () use ($context, $project, $mode, $version, $links, $input): void {
            $ref = $this->lock($context, $project);
            $preview = $this->comparison($context, $ref, $mode, $version, $links);
            abort_unless(hash_equals($preview['preview'], $input['preview']), 409, 'crew_kitchen_version_conflict');
            $acknowledgement = (bool) ($input['acknowledgeUnlinked'] ?? false);
            abort_if($preview['unlinked'] > 0 && ! $acknowledgement, 422, 'crew_kitchen_unlinked');
            $this->crew->saveMode($context, $ref, $mode, $version, $links === [] ? null : $links);
        }, 3);

        return response()->noContent();
    }

    public function extras(Request $request, string $organisation, string $project): Response
    {
        $context = $this->context($request);
        $input = $request->validate($this->slotRules() + ['amount' => ['present', 'nullable', 'integer', 'min:0', 'max:100000']]);
        DB::transaction(function () use ($context, $project, $input): void {
            $ref = $this->lock($context, $project);
            $slot = CrewMeals::slot($ref, $input['date'] ?? null, $input['time'] ?? null);
            $this->crew->saveExtra($context, $ref, $slot, $input['amount'] === null ? null : (int) $input['amount'], (int) $input['version']);
        }, 3);

        return response()->noContent();
    }

    public function attendance(Request $request, string $organisation, string $project): Response
    {
        $context = $this->context($request);
        $input = $request->validate($this->slotRules() + ['participant' => ['required', 'uuid'], 'present' => ['present', 'nullable', 'boolean']]);
        DB::transaction(function () use ($context, $project, $input): void {
            $ref = $this->lock($context, $project);
            $slot = CrewMeals::slot($ref, $input['date'] ?? null, $input['time'] ?? null);
            $this->crew->saveChoice($context, $ref, strtolower($input['participant']), $slot,
                $input['present'] === null ? null : (bool) $input['present'], (int) $input['version']);
        }, 3);

        return response()->noContent();
    }

    /** @param array<string,string> $links
     * @return array{changed:list<array{meal:string,before:?int,after:?int,conflict:bool}>,unlinked:int,preview:string}
     */
    private function comparison(ExecutionContext $context, ProjectRef $project, string $mode, int $version, array $links): array
    {
        $state = $this->crew->settings($context, $project);
        abort_unless($state['version'] === $version, 409, 'crew_kitchen_version_conflict');
        if ($links !== []) {
            abort_unless($this->canLink($context, $project), 403);
            $this->crew->checkedLinks($context, $project, $links);
        }
        $effectiveLinks = $links + $this->crew->links($context, $project);
        $meals = $this->crew->comparisonSlots($context, $project);
        $before = $this->diners->servingsFor($context, $project, $meals);
        $manual = $this->diners->servingsFor($context, $project, $meals, forceManual: true);
        $after = $mode === 'manual' ? $manual : $this->crew->totals($context, $project, $meals, $mode, false, $effectiveLinks);
        $changed = [];
        foreach ($meals as $meal) {
            $legacyAmounts = $manual[$meal]['override'] ?? $manual[$meal]['defaultOrdinary'];
            $named = ($manual[$meal]['total'] ?? 0) - ($manual[$meal]['source'] === 'legacy' ? $legacyAmounts : 0);
            $conflict = $named > $legacyAmounts;
            if ($before[$meal]['total'] !== $after[$meal]['total'] || $conflict) {
                $changed[] = ['meal' => $meal, 'before' => $before[$meal]['total'], 'after' => $after[$meal]['total'], 'conflict' => $conflict];
            }
        }
        $legacy = $this->crew->legacy($context, $project);
        $unlinked = $mode === 'manual' ? 0 : count(array_diff_key($legacy, array_flip($effectiveLinks)));
        $signature = hash('sha256', json_encode([$project->id, $context->organisationId, $version, $state['mode'], $mode, $effectiveLinks,
            $this->crew->participants($context, $project), array_column($legacy, 'revision', 'id'), $before, $after], JSON_THROW_ON_ERROR));

        return ['changed' => $changed, 'unlinked' => $unlinked, 'preview' => $signature];
    }

    private function canLink(ExecutionContext $context, ProjectRef $project): bool
    {
        return $this->access->permitsProject($context, $project, KitchenAccess::NAMES)
            && $this->access->permitsProject($context, $project, KitchenAccess::EDIT);
    }

    private function project(ExecutionContext $context, string $id): ProjectRef
    {
        $project = $this->access->project($context, $id, KitchenAccess::COUNTS);
        $this->access->project($context, $id, KitchenAccess::PEOPLE);
        $this->access->project($context, $id, KitchenAccess::ROSTER);
        $this->access->project($context, $id, KitchenAccess::ATTENDANCE);
        abort_if($this->diners->expired($project), 404);

        return $project;
    }

    private function lock(ExecutionContext $context, string $id): ProjectRef
    {
        DietDetails::lock($context);
        abort_if(DB::table('projects')->where('organisation_id', $context->organisationId)->where('public_id', $id)->lockForUpdate()->first() === null, 404);

        return $this->project($context, $id);
    }

    /** @return array{string,int,array<string,string>} */
    private function modeInput(Request $request): array
    {
        $input = $request->validate([
            'mode' => ['required', 'in:'.implode(',', CrewMeals::MODES)],
            'version' => ['required', 'integer', 'min:0'],
            'links' => ['present', 'array', 'list', 'max:500'], 'links.*' => ['required', 'array:participant,eater'],
            'links.*.participant' => ['required', 'uuid', 'distinct:ignore_case'], 'links.*.eater' => ['required', 'uuid', 'distinct:ignore_case'],
        ]);
        $links = [];
        foreach ($input['links'] as $link) {
            $links[strtolower($link['participant'])] = strtolower($link['eater']);
        }
        ksort($links);

        return [$input['mode'], (int) $input['version'], $links];
    }

    /** @return array<string,list<string>> */
    private function slotRules(): array
    {
        return ['date' => ['nullable', 'date_format:Y-m-d'], 'time' => ['nullable', 'in:'.implode(',', array_keys(Meal::TIMES))],
            'version' => ['required', 'integer', 'min:0']];
    }

    private function context(Request $request): ExecutionContext
    {
        $context = $request->attributes->get('kampilo.context');
        abort_unless($context instanceof ExecutionContext, 404);

        return $context;
    }
}

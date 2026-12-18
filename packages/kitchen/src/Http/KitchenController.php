<?php

namespace Kampilo\Kitchen\Http;

use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Inertia\Inertia;
use Kampilo\Contracts\Authorization;
use Kampilo\Contracts\ExecutionContext;
use Kampilo\Contracts\ProjectRef;
use Kampilo\Contracts\ProjectWorkspace;
use Kampilo\Kitchen\ContactDiets;
use Kampilo\Kitchen\Diners;
use Kampilo\Kitchen\KitchenAccess;
use Kampilo\Kitchen\Meal;
use Kampilo\Kitchen\Substances;
use Symfony\Component\HttpFoundation\Response;

final class KitchenController
{
    public function __construct(
        private KitchenAccess $access,
        private Authorization $authorization,
        private ProjectWorkspace $workspace,
        private Diners $diners,
        private ContactDiets $profiles,
        private Substances $substances,
    ) {}

    public function home(Request $request, string $organisation): Response
    {
        $this->access->enter($this->context($request));

        return redirect()->route('project-workspace.index', ['organisation' => $organisation, 'app' => 'kitchen']);
    }

    public function show(Request $request, string $organisation, string $project): Response
    {
        if ($request->routeIs('kitchen.web.*')) {
            $input = $request->validate($this->mealRules() + ['archive' => ['nullable', 'boolean']]);
            if ($input['archive'] ?? false) {
                return redirect()->route('kitchen.web.reports.servings', ['organisation' => $organisation, 'project' => $project] + $input);
            }
            $this->access->project($this->context($request), $project, KitchenAccess::TOTALS);

            return redirect()->route('kitchen.web.day.index', array_filter(['organisation' => $organisation, 'project' => $project, 'date' => $input['date'] ?? null]));
        }

        return $this->mealPage($request, $project, 'diners');
    }

    public function servings(Request $request, string $organisation, string $project): Response
    {
        return $this->mealPage($request, $project, 'servings');
    }

    public function named(Request $request, string $organisation, string $project): Response
    {
        return $this->mealPage($request, $project, 'named');
    }

    private function mealPage(Request $request, string $id, string $mode): Response
    {
        $context = $this->context($request);
        $input = $request->validate($this->mealRules() + ['archive' => ['nullable', 'boolean']]);
        $archive = (bool) ($input['archive'] ?? false);
        $project = $this->access->project($context, $id, KitchenAccess::TOTALS, $archive);
        $meal = Meal::key($project, $input['date'] ?? null, $input['time'] ?? null);
        if ($mode === 'named') {
            $this->access->project($context, $id, KitchenAccess::REPORT_NAMES, $archive);
            $this->access->project($context, $id, KitchenAccess::NAMES, $archive);
            $this->access->project($context, $id, KitchenAccess::PEOPLE, $archive);
        }
        $canReadNames = $mode === 'diners' && $this->access->permitsProject($context, $project, KitchenAccess::NAMES)
            && $this->access->permitsProject($context, $project, KitchenAccess::PEOPLE);
        $editing = $mode === 'diners' && ! $archive;
        $canEdit = $editing && $canReadNames && $this->access->permitsProject($context, $project, KitchenAccess::EDIT);
        $canCount = $editing && $this->access->permitsProject($context, $project, KitchenAccess::COUNTS);
        $data = DB::transaction(function () use ($context, $project, $meal, $mode, $canReadNames): array {
            $counts = $this->diners->servings($context, $project, $meal);

            return ['counts' => $counts, 'people' => ! $counts['expired'] && ($canReadNames || $mode === 'named')
                ? $this->diners->names($context, $project, $meal, $mode === 'named') : null];
        });

        if ($mode === 'servings' && $request->routeIs('kitchen.web.*')) {
            $data['canMenu'] = ! $archive && $this->access->permitsProject($context, $project, KitchenAccess::MENU);
        }

        return $this->screen($request, 'index', $data + [
            'project' => ['id' => $project->id, 'name' => $project->name, 'startsOn' => $project->startsOn, 'endsOn' => $project->endsOn, 'archived' => $archive],
            'mode' => $mode, 'date' => $input['date'] ?? null, 'time' => $input['time'] ?? null, 'times' => Meal::TIMES,
            'canCount' => $canCount && $data['counts']['source'] === 'legacy', 'canEdit' => $canEdit && ! $data['counts']['expired'] && ! str_starts_with($data['counts']['source'], 'crew'),
            'canLookup' => $canEdit && $this->authorization->allows($context, 'core', 'core.contacts.lookup'),
            'substances' => $canEdit ? array_values($this->substances->catalog($context)) : [],
        ], $project);
    }

    public function count(Request $request, string $organisation, string $project): Response
    {
        $input = $this->writeInput($request, $this->mealRules() + ['ordinary' => ['present', 'nullable', 'integer', 'min:0', 'max:100000'], 'version' => ['required', 'integer', 'min:0']]);
        $this->diners->setCount($this->context($request), $project, $input['date'] ?? null, $input['time'] ?? null,
            $input['ordinary'] === null ? null : (int) $input['ordinary'], (int) $input['version']);

        return response()->noContent();
    }

    public function save(Request $request, string $organisation, string $project, string $contact): Response
    {
        $input = $this->writeInput($request, [
            'revision' => ['present', 'nullable', 'uuid'], 'child' => ['required', 'boolean'], 'useContact' => ['required', 'boolean'],
            'projectInstruction' => ['nullable', 'string', 'max:400'],
        ]);
        $context = $this->context($request);
        if ($input['revision'] === null) {
            abort_unless($this->authorization->allows($context, 'core', 'core.contacts.lookup'), 403);
        }
        $this->diners->save($context, $project, $contact, $input['revision'], (bool) $input['child'], $input + $request->only(['wishes', 'otherWish', 'needs', 'instruction']));

        return response()->noContent();
    }

    public function presence(Request $request, string $organisation, string $project, string $contact): Response
    {
        $input = $this->writeInput($request, [
            'revision' => ['required', 'uuid'], 'date' => ['required', 'date_format:Y-m-d'], 'time' => ['required', 'string'],
            'present' => ['present', 'nullable', 'boolean'],
        ]);
        $this->diners->presence($this->context($request), $project, $contact, $input['date'], $input['time'],
            $input['present'] === null ? null : (bool) $input['present'], $input['revision']);

        return response()->noContent();
    }

    public function remove(Request $request, string $organisation, string $project, string $contact): Response
    {
        $input = $this->writeInput($request, ['revision' => ['required', 'uuid']]);
        $this->diners->remove($this->context($request), $project, $contact, $input['revision']);

        return response()->noContent();
    }

    public function contact(Request $request, string $organisation, string $contact): Response
    {
        $context = $this->context($request);
        $this->access->organisation($context, KitchenAccess::CONTACT_READ);
        $person = $this->profiles->contact($context, $contact);
        $canEdit = $this->access->permitsOrganisation($context, KitchenAccess::CONTACT_WRITE);

        return $this->screen($request, 'contact-diet', [
            'person' => ['id' => $person->id, 'name' => $person->label()],
            'profile' => $this->profiles->read($context, $person->id), 'canEdit' => $canEdit,
            'substances' => $canEdit ? array_values($this->substances->catalog($context)) : [],
        ]);
    }

    public function saveContact(Request $request, string $organisation, string $contact): Response
    {
        $input = $this->writeInput($request, ['revision' => ['present', 'nullable', 'uuid']]);
        $this->profiles->save($this->context($request), $contact, $input['revision'], $request->only(['wishes', 'otherWish', 'needs', 'instruction']));

        return response()->noContent();
    }

    public function catalogue(Request $request): Response
    {
        return $this->screen($request, 'substances', ['substances' => $this->substances->listing($this->context($request))]);
    }

    public function createSubstance(Request $request): Response
    {
        $input = $this->writeInput($request, ['name' => ['required', 'string', 'max:100']]);
        $id = $this->substances->create($this->context($request), $input['name']);

        return response()->json(['id' => $id], 201);
    }

    public function archiveSubstance(Request $request, string $organisation, string $substance): Response
    {
        $input = $this->writeInput($request, ['archived' => ['required', 'boolean'], 'version' => ['required', 'integer', 'min:0']]);
        $this->substances->setArchived($this->context($request), $substance, (bool) $input['archived'], (int) $input['version']);

        return response()->noContent();
    }

    /** @param array<string,mixed> $data */
    private function screen(Request $request, string $component, array $data, ?ProjectRef $project = null): Response
    {
        if ($request->routeIs('kitchen.api.*') || $request->expectsJson()) {
            return response()->json($data, 200, ['Cache-Control' => 'private, no-store']);
        }
        if ($component !== 'substances') {
            Inertia::encryptHistory();
        }
        $context = $this->context($request);

        return Inertia::render('kitchen/'.$component, $data + [
            'organisation' => $request->attributes->get('kampilo.organisation'),
            'appWorkspace' => $project === null ? null : $this->workspace->menu($context, KitchenAccess::APP, $project, (string) $request->route()?->getName()),
            'pageUrl' => '/'.$request->path(),
        ])->toResponse($request);
    }

    /** @return array<string,list<string>> */
    private function mealRules(): array
    {
        return ['date' => ['nullable', 'date_format:Y-m-d'], 'time' => ['nullable', 'string']];
    }

    /** @param array<string,list<string>> $rules
     * @return array<string,mixed>
     */
    private function writeInput(Request $request, array $rules): array
    {
        abort_unless($request->expectsJson() || $request->routeIs('kitchen.api.*'), 406);

        return $request->validate($rules);
    }

    private function context(Request $request): ExecutionContext
    {
        $context = $request->attributes->get('kampilo.context');
        abort_unless($context instanceof ExecutionContext, 404);

        return $context;
    }
}

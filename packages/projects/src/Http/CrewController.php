<?php

namespace Kampilo\Projects\Http;

use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Inertia\Inertia;
use Kampilo\Contracts\Authorization;
use Kampilo\Contracts\ContactSelection;
use Kampilo\Contracts\ExecutionContext;
use Kampilo\Projects\Crew;
use Kampilo\Projects\CrewAccess;
use Kampilo\Projects\CrewSelection;
use Kampilo\Projects\Workspace;
use Symfony\Component\HttpFoundation\Response;

final class CrewController
{
    public function __construct(
        private Crew $crew,
        private CrewAccess $access,
        private CrewSelection $selection,
        private ContactSelection $contacts,
        private Authorization $authorization,
        private Workspace $workspace,
    ) {}

    public function index(Request $request): Response
    {
        [$context, $id, $source] = $this->location($request);
        $project = $this->access->open($context, $id, $source);
        $filters = $request->validate([
            'search' => ['nullable', 'string', 'max:100'], 'app' => ['nullable', 'string', 'max:100'],
            'participation' => ['nullable', 'in:all,in,out'], 'date' => ['nullable', 'date_format:Y-m-d'],
            'after' => ['nullable', 'uuid'], 'archived' => ['nullable', 'boolean'],
        ]);
        $data = $this->crew->listing($context, $project, $source, $filters);
        if ($request->routeIs('api.*')) {
            return $this->json($data);
        }
        $app = $this->access->appId($source);
        $path = $this->workspace->crewUrl($context, $id, $source);
        $return = 'projects.show';
        $parameters = ['organisation' => $context->organisationId, 'project' => $id];
        if ($app !== null) {
            $return = $project->archived ? 'project-workspace.index' : 'project-workspace.show';
            $parameters['app'] = $source;
            if ($project->archived) {
                unset($parameters['project']);
            }
        }
        $canViewContacts = $this->authorization->allows($context, 'core', 'core.contacts.view');
        if ($canViewContacts) {
            foreach ($data['items'] as $index => $person) {
                if ($person['available']) {
                    $data['items'][$index]['contactHref'] = route('contacts.web.show', [
                        'organisation' => $context->organisationId, 'resource' => $person['contactId'],
                    ], false);
                }
            }
        }
        Inertia::encryptHistory();

        $response = Inertia::render('projects/crew', $data + [
            'organisation' => $request->attributes->get('kampilo.organisation'),
            'project' => $project->jsonSerialize() + ['startsOn' => $project->startsOn, 'endsOn' => $project->endsOn],
            'path' => $path, 'filters' => $filters, 'sourceApp' => $app,
            'returnHref' => route($return, $parameters, false),
            'returnName' => $app === null ? 'Kompas' : (array_column($data['apps'], 'name', 'id')[$app] ?? $source),
            'canLookup' => $data['canAdd'] && $this->authorization->allows($context, 'core', 'core.contacts.lookup'),
            'canGroups' => $data['canAdd'] && $this->authorization->allows($context, 'core', 'core.groups.view'),
            'contactUrl' => $data['canAdd'] && $this->authorization->allows($context, 'core', 'core.contacts.create')
                && $canViewContacts
                ? route('catalog.web.create', ['organisation' => $context->organisationId], false) : null,
            'appWorkspace' => $app === null ? $this->workspace->recordsMenu($context, $project, 'projects.crew', $project->archived)
                : $this->workspace->menu($context, $app, $project, 'project-workspace.crew'),
        ])->toResponse($request);
        $response->headers->set('Cache-Control', 'private, no-store');

        return $response;
    }

    public function candidates(Request $request): JsonResponse
    {
        [$context, $id, $source] = $this->location($request);
        $project = $this->access->open($context, $id, $source, true);
        $query = $request->validate(['search' => ['nullable', 'string', 'max:100'], 'after' => ['nullable', 'uuid'],
            'group' => ['nullable', 'uuid'], 'previous' => ['nullable', 'uuid'], 'kind' => ['nullable', 'in:people,groups,projects'],
            'page' => ['nullable', 'integer', 'min:1', 'max:100000']]);
        $this->authorization->require($context, 'core', 'core.contacts.lookup');
        if (($query['kind'] ?? null) === 'projects') {
            return $this->json($this->selection->previousProjects($context, $project, $source, $query['after'] ?? null, (int) ($query['page'] ?? 1)));
        }
        if (isset($query['group'])) {
            return $this->json(['items' => array_map($this->selection->card(...), $this->contacts->groupPeople($context, $query['group'])), 'next' => null]);
        }
        if (isset($query['previous'])) {
            abort_if($query['previous'] === $id, 422);
            $items = $this->selection->previous($context, $query['previous'], $source, $query['after'] ?? null);

            return $this->json(['items' => array_slice($items, 0, 25), 'next' => count($items) > 25 ? $items[24]['id'] : null]);
        }
        $search = $query['search'] ?? '';
        $after = $query['after'] ?? null;

        return $this->json(($query['kind'] ?? null) === 'groups'
            ? $this->contacts->groups($context, $search, $after) : $this->selection->lookup($context, $search, $after));
    }

    public function preview(Request $request): JsonResponse
    {
        [$context, $id, $source] = $this->location($request);
        $project = $this->access->open($context, $id, $source, true);
        $input = $request->validate([...$this->rowRules(), ...$this->appsRules()]);

        return $this->json(['rows' => $this->selection->preview($context, $project, $source, $input['rows'], $input['apps'])]);
    }

    public function add(Request $request): Response
    {
        [$context, $id, $source] = $this->location($request);
        $this->access->open($context, $id, $source, true);
        $this->authorization->require($context, 'core', 'core.contacts.lookup');
        $input = $request->validate(['contacts' => ['required', 'array', 'list', 'max:500'],
            'contacts.*' => ['required', 'uuid'], ...$this->appsRules(), ...$this->rowRules(true)]);
        $contacts = array_map(strtolower(...), $input['contacts']);
        $added = $this->crew->add($context, $id, $source, $contacts, $input['apps'], $input['rows'] ?? null);

        // Existing direct-ID API clients do not send file rows.
        return isset($input['rows']) ? $this->json(['added' => $added]) : response()->noContent();
    }

    /** @return array<string,list<string>> */
    private function rowRules(bool $optional = false): array
    {
        return [
            'rows' => $optional ? ['sometimes', 'required', 'array', 'list', 'max:500'] : ['required', 'array', 'list', 'max:500'],
            'rows.*' => ['array:contactId,name,line'],
            'rows.*.contactId' => ['nullable', 'string', 'max:100'],
            'rows.*.name' => ['nullable', 'string', 'max:201'],
            'rows.*.line' => ['sometimes', 'integer', 'min:1', 'max:2097152'],
        ];
    }

    public function participation(Request $request): Response
    {
        [$context, $id, $source] = $this->location($request);
        $this->access->open($context, $id, $source);
        $input = $request->validate([
            'app' => ['required', 'string', 'max:100'], 'enabled' => ['required', 'boolean'],
            'items' => ['required', 'array', 'list', 'max:250'], 'items.*' => ['required', 'array:id,version'],
            'items.*.id' => ['required', 'uuid', 'distinct:ignore_case'], 'items.*.version' => ['required', 'integer', 'min:1'],
        ]);
        $items = array_map(static fn (array $item): array => ['id' => strtolower($item['id']), 'version' => (int) $item['version']], $input['items']);
        $this->crew->participation($context, $id, $source, $input['app'], (bool) $input['enabled'], $items);

        return response()->noContent();
    }

    public function archive(Request $request): Response
    {
        [$context, $id, $source] = $this->location($request);
        $this->access->projectManage($context, $this->access->open($context, $id, $source));
        $input = $request->validate(['version' => ['required', 'integer', 'min:1'], 'archived' => ['required', 'boolean']]);
        $this->crew->archive($context, $id, $source, $request->route('participant'), (int) $input['version'], (bool) $input['archived']);

        return response()->noContent();
    }

    public function period(Request $request): Response
    {
        [$context, $id, $source] = $this->location($request);
        $this->access->projectManage($context, $this->access->open($context, $id, $source));
        $input = $request->validate(['version' => ['required', 'integer', 'min:1'],
            'startsOn' => ['present', 'nullable', 'date_format:Y-m-d'], 'endsOn' => ['present', 'nullable', 'date_format:Y-m-d']]);
        $this->crew->period($context, $id, $source, $request->route('participant'), (int) $input['version'], $input['startsOn'], $input['endsOn']);

        return response()->noContent();
    }

    /** @return array{ExecutionContext,string,string} */
    private function location(Request $request): array
    {
        $context = $request->attributes->get('kampilo.context');
        $id = $request->route('project');
        $source = $request->route('source') ?? CrewAccess::KOMPAS;
        abort_unless($context instanceof ExecutionContext && is_string($id) && is_string($source), 404);

        return [$context, $id, $source];
    }

    /** @return array<string,list<string>> */
    private function appsRules(): array
    {
        return ['apps' => ['present', 'array', 'list', 'max:50'], 'apps.*' => ['required', 'string', 'max:100', 'distinct:strict']];
    }

    /** @param array<string,mixed> $data */
    private function json(array $data): JsonResponse
    {
        return response()->json($data)->header('Cache-Control', 'private, no-store');
    }
}

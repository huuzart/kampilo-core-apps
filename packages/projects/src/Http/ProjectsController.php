<?php

namespace Kampilo\Projects\Http;

use Closure;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Str;
use Inertia\Inertia;
use Inertia\Response;
use Kampilo\Contracts\ExecutionContext;
use Kampilo\Contracts\ProjectPanelRegistry;
use Kampilo\Projects\ProjectApps;
use Kampilo\Projects\ProjectRecords;
use Kampilo\Projects\Workspace;
use Symfony\Component\HttpKernel\Exception\HttpExceptionInterface;

final class ProjectsController
{
    public function __construct(private ProjectRecords $records, private ProjectApps $appOptions, private Workspace $workspace) {}

    public function index(Request $request): JsonResponse|Response
    {
        $query = $request->validate(['page' => ['sometimes', 'integer', 'min:1', 'max:100000'], 'view' => ['sometimes', 'in:current,archive']]);
        $page = (int) ($query['page'] ?? 1);
        $view = $query['view'] ?? 'current';
        $data = $this->records->listing($this->context($request), $page, $view === 'archive') + ['page' => $page, 'view' => $view];

        return $this->read($request, 'index', $data);
    }

    public function show(Request $request, string $organisation, string $project): JsonResponse|Response
    {
        return $this->projectPage($request, $project, 'overview');
    }

    public function apps(Request $request, string $organisation, string $project): Response|JsonResponse
    {
        return $this->projectPage($request, $project, 'apps');
    }

    private function projectPage(Request $request, string $project, string $tab): JsonResponse|Response
    {
        $record = $this->records->detail($this->context($request), $project);

        return $this->read($request, 'show', ['project' => $record, 'tab' => $tab]);
    }

    public function create(Request $request): Response
    {
        $context = $this->context($request);
        $this->records->authorize($context, ProjectRecords::MANAGE);

        return $this->screen($request, 'form', [
            'project' => null, 'types' => $this->records->types($context), 'submissionId' => (string) Str::uuid7(),
        ]);
    }

    public function edit(Request $request, string $organisation, string $project): Response
    {
        $context = $this->context($request);
        $this->records->authorize($context, ProjectRecords::MANAGE);
        $record = $this->records->detail($context, $project);
        abort_if($record['archived'], 409, 'project_archive_state_conflict');

        return $this->screen($request, 'form', ['project' => $record, 'types' => $this->records->types($context), 'submissionId' => null]);
    }

    public function store(Request $request): JsonResponse|RedirectResponse
    {
        return $this->write($request, fn (): string => $this->records->create($this->context($request), $this->input($request)), status: 201);
    }

    public function checkPeriod(Request $request, string $organisation, string $project): JsonResponse
    {
        $result = $this->records->checkPeriod($this->context($request), $project, $this->input($request));
        $result['errors'] = (object) $result['errors'];

        return response()->json($result)->header('Cache-Control', 'private, no-store');
    }

    public function update(Request $request, string $organisation, string $project): JsonResponse|RedirectResponse
    {
        return $this->modify($request, $project, function (ExecutionContext $context, int $version) use ($request, $project): void {
            $this->records->update($context, $project, $this->input($request), $version);
        });
    }

    public function updateApps(Request $request, string $organisation, string $project): JsonResponse|RedirectResponse
    {
        return $this->modify($request, $project, function (ExecutionContext $context, int $version) use ($request, $project): void {
            $this->records->updateApps($context, $project, $this->input($request), $version);
        }, 'apps');
    }

    public function archive(Request $request, string $organisation, string $project): JsonResponse|RedirectResponse
    {
        return $this->archiveState($request, $project, true);
    }

    public function reactivate(Request $request, string $organisation, string $project): JsonResponse|RedirectResponse
    {
        return $this->archiveState($request, $project, false);
    }

    private function archiveState(Request $request, string $project, bool $archive): JsonResponse|RedirectResponse
    {
        abort_unless($this->input($request) === [], 422);

        return $this->modify($request, $project, function (ExecutionContext $context, int $version) use ($project, $archive): void {
            $this->records->setArchived($context, $project, $version, $archive);
        });
    }

    public function types(Request $request): JsonResponse|Response
    {
        return $this->read($request, 'types-list', ['types' => $this->records->types($this->context($request))]);
    }

    public function type(Request $request, string $organisation, string $type): JsonResponse|Response
    {
        $context = $this->context($request);
        if (! $request->routeIs('api.*')) {
            $this->records->authorize($context, ProjectRecords::MANAGE_TYPES);
        }

        return $this->read($request, 'type-form', ['type' => $this->records->type($context, $type)]);
    }

    public function createType(Request $request): Response
    {
        $this->records->authorize($this->context($request), ProjectRecords::MANAGE_TYPES);

        return $this->screen($request, 'type-form', ['type' => null]);
    }

    public function storeType(Request $request): JsonResponse|RedirectResponse
    {
        return $this->write($request, fn (): string => $this->records->saveType($this->context($request), $this->input($request)), 'types', 201);
    }

    public function updateType(Request $request, string $organisation, string $type): JsonResponse|RedirectResponse
    {
        return $this->write($request, fn (): string => $this->records->saveType($this->context($request), $this->input($request), $type, $this->version($request)), 'types');
    }

    /** @param Closure(ExecutionContext,int):void $operation */
    private function modify(Request $request, string $id, Closure $operation, string $target = 'show'): JsonResponse|RedirectResponse
    {
        return $this->write($request, function () use ($request, $id, $operation): string {
            $operation($this->context($request), $this->version($request));

            return $id;
        }, $target);
    }

    /** @param Closure():string $operation */
    private function write(Request $request, Closure $operation, string $target = 'show', int $status = 200): JsonResponse|RedirectResponse
    {
        try {
            $id = $operation();
        } catch (HttpExceptionInterface $error) {
            if ($request->routeIs('api.*') || $error->getStatusCode() !== 409) {
                throw $error;
            }

            return back()->withErrors(['version' => 'Dit scherm is intussen gewijzigd. Vernieuw de pagina en probeer opnieuw.']);
        }
        $context = $this->context($request);
        if ($request->routeIs('api.*')) {
            $record = $target === 'types' ? $this->records->type($context, $id) : $this->records->detail($context, $id);

            return response()->json(['data' => $record], $status, ['ETag' => '"'.$record['version'].'"']);
        }

        $parameters = ['organisation' => $context->organisationId];
        if ($target !== 'types') {
            $parameters['project'] = $id;
        }

        return redirect()->route('projects.'.$target, $parameters);
    }

    /** @param array<string,mixed> $data */
    private function read(Request $request, string $page, array $data): JsonResponse|Response
    {
        if (! $request->routeIs('api.*')) {
            return $this->screen($request, $page, $data);
        }
        if (isset($data['project']) || isset($data['type'])) {
            $record = $data['project'] ?? $data['type'];

            return response()->json(['data' => $record], 200, ['ETag' => '"'.$record['version'].'"']);
        }

        return response()->json($data);
    }

    /** @param array<string,mixed> $data */
    private function screen(Request $request, string $page, array $data): Response
    {
        $context = $this->context($request);
        $organisation = $request->attributes->get('kampilo.organisation');
        abort_unless(is_array($organisation) && ($organisation['id'] ?? null) === $context->organisationId && is_string($organisation['name'] ?? null), 404);
        $id = $request->route('project');
        $project = is_string($id) ? $this->records->find($context, $id) : null;
        $panels = $project !== null && ($data['tab'] ?? null) === 'overview'
            ? app(ProjectPanelRegistry::class)->forProject($context, $project) : [];
        if ($panels !== []) {
            Inertia::encryptHistory();
        }

        return Inertia::render('projects/'.$page, $data + [
            'organisation' => ['id' => $context->organisationId, 'name' => $organisation['name']],
            'permissions' => $this->records->capabilities($context),
            'appOptions' => $this->appOptions->options(),
            'registeredApps' => $this->appOptions->registered(),
            'appWorkspace' => $this->workspace->recordsMenu($context, $project, (string) $request->route()?->getName(), ($data['view'] ?? null) === 'archive'),
            'projectPanels' => $panels,
        ]);
    }

    private function context(Request $request): ExecutionContext
    {
        $context = $request->attributes->get('kampilo.context');
        abort_unless($context instanceof ExecutionContext, 404);

        return $context;
    }

    /** @return array<string,mixed> */
    private function input(Request $request): array
    {
        return $request->except($request->routeIs('api.*') ? [] : ['_token', '_method', 'version']);
    }

    private function version(Request $request): int
    {
        if (! $request->routeIs('api.*')) {
            return (int) $request->validate(['version' => ['required', 'integer', 'min:1', 'max:999999999']])['version'];
        }
        $value = $request->header('If-Match');
        if (! is_string($value) || preg_match('/\A"([1-9][0-9]{0,8})"\z/', $value, $matches) !== 1) {
            abort(428, 'project_version_required');
        }

        return (int) $matches[1];
    }
}

<?php

namespace Kampilo\Projects\Http;

use Illuminate\Http\Request;
use Inertia\Inertia;
use Kampilo\Contracts\ExecutionContext;
use Kampilo\Contracts\ProjectApp;
use Kampilo\Contracts\ProjectAppAccess;
use Kampilo\Contracts\ProjectAppRegistry;
use Kampilo\Contracts\ProjectRoleDefinitions;
use Kampilo\Projects\ProjectRecords;
use Kampilo\Projects\ProjectRoles;
use Kampilo\Projects\Workspace;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Exception\HttpExceptionInterface;

final class ProjectRolesController
{
    public function __construct(private ProjectAppRegistry $registry, private ProjectRoles $roles, private ProjectAppAccess $access, private Workspace $workspace, private ProjectRoleDefinitions $definitions) {}

    public function configuration(Request $request, string $organisation, string $app, ?string $project = null): Response
    {
        $definition = $this->app($app);
        $context = $this->context($request);
        $query = $request->validate([
            'kind' => ['nullable', 'in:user,group'], 'subject' => ['nullable', 'uuid'], 'after' => ['nullable', 'uuid'],
            'subjectsAfter' => ['nullable', 'uuid'], 'rolesAfter' => ['nullable', 'uuid'],
        ]);
        $kind = $query['kind'] ?? 'user';
        $data = [
            'app' => ['slug' => $definition->slug, 'name' => $definition->name],
            'organisation' => $request->attributes->get('kampilo.organisation'),
            'kind' => $kind, 'selected' => null, 'configuration' => null, 'candidates' => null,
        ];
        if ($project === null) {
            $data['projects'] = $this->roles->manageable($context, $definition, $query['after'] ?? null);
        } else {
            $data['configuration'] = $this->roles->configuration($context, $definition, $project, $query['rolesAfter'] ?? null);
            $data['candidates'] = $this->access->candidates($context, $definition, $kind, $query['subjectsAfter'] ?? null);
            if (isset($query['subject'])) {
                $data['selected'] = $this->roles->selectSubject($context, $definition, $project, $kind, $query['subject']);
            }
        }

        if ($request->is('api/*')) {
            return response()->json($data);
        }
        $data['rolesUrl'] = $this->definitions->managementUrl($context, $definition);
        $data['appWorkspace'] = $this->workspace->menu($context, $definition->id, $data['configuration']['project'] ?? null, $project === null ? 'project-roles.web.projects' : 'project-roles.web.configuration');

        return Inertia::render('projects/project-roles', $data)->toResponse($request);
    }

    public function update(Request $request, string $organisation, string $app, string $project): Response
    {
        $input = $request->validate([
            'kind' => ['required', 'in:user,group'], 'subject' => ['required', 'uuid'],
            'role' => ['present', 'nullable', 'string', 'max:100'], 'version' => ['required', 'integer', 'min:0'],
        ]);
        $api = $request->is('api/*');
        try {
            $this->roles->set($this->context($request), $this->app($app), $project, $input['kind'], $input['subject'], $input['role'], (int) $input['version']);
        } catch (HttpExceptionInterface $error) {
            if ($api || $error->getStatusCode() !== 409) {
                throw $error;
            }

            return back()->withErrors(['version' => 'De toekenning is intussen gewijzigd. Vernieuw de pagina.']);
        }

        return $api ? response()->noContent() : redirect()->route('project-roles.web.configuration', [
            'organisation' => $organisation, 'app' => $app, 'project' => $project, 'kind' => $input['kind'], 'subject' => $input['subject'],
        ]);
    }

    public function team(Request $request, string $organisation, string $project): Response
    {
        $query = $request->validate(['after' => ['nullable', 'uuid']]);
        $context = $this->context($request);
        $data = $this->roles->team($context, $project, $query['after'] ?? null);
        if ($request->is('api/*')) {
            return response()->json($data);
        }
        $records = app(ProjectRecords::class);

        return Inertia::render('projects/team', $data + [
            'organisation' => $request->attributes->get('kampilo.organisation'),
            'project' => $records->detail($context, $project),
            'appWorkspace' => $this->workspace->recordsMenu($context, $records->find($context, $project), 'project-roles.web.team', false),
        ])->toResponse($request);
    }

    private function app(string $slug): ProjectApp
    {
        $app = $this->registry->bySlug($slug);
        abort_if($app === null, 404);

        return $app;
    }

    private function context(Request $request): ExecutionContext
    {
        $context = $request->attributes->get('kampilo.context');
        abort_unless($context instanceof ExecutionContext, 404);

        return $context;
    }
}

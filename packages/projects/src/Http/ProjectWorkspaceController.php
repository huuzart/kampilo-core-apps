<?php

namespace Kampilo\Projects\Http;

use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;
use Inertia\Inertia;
use Inertia\Response;
use Kampilo\Contracts\ExecutionContext;
use Kampilo\Contracts\ProjectAppRegistry;
use Kampilo\Projects\Workspace;

final class ProjectWorkspaceController
{
    public function __invoke(Request $request, string $organisation, string $app, ProjectAppRegistry $registry, Workspace $workspace, ?string $project = null): Response|RedirectResponse
    {
        $context = $request->attributes->get('kampilo.context');
        $definition = $registry->bySlug($app);
        abort_unless($context instanceof ExecutionContext && $definition !== null, 404);
        $query = $request->validate(['after' => ['nullable', 'uuid']]);
        $selected = null;
        if ($project !== null) {
            ['project' => $selected, 'redirect' => $redirect] = $workspace->open($context, $definition, $project);
            if ($redirect !== null) {
                return redirect()->to($redirect);
            }
        }

        $projects = $selected === null ? $workspace->projects($context, $definition, $query['after'] ?? null) : null;

        return Inertia::render('projects/workspace', [
            'organisation' => $request->attributes->get('kampilo.organisation'),
            'app' => ['name' => $definition->name, 'slug' => $definition->slug],
            'selectedProject' => $selected,
            'projects' => $projects,
            'empty' => $projects !== null && $projects['items'] === [] ? $workspace->emptyProjects($context, $definition, $query['after'] ?? null) : null,
            'appWorkspace' => $workspace->menu($context, $definition->id, $selected, $project === null ? 'project-workspace.index' : 'project-workspace.show'),
        ]);
    }
}

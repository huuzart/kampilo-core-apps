<?php

namespace Kampilo\Projects;

use Illuminate\Support\Facades\Route;
use Kampilo\Contracts\Authorization;
use Kampilo\Contracts\ExecutionContext;
use Kampilo\Contracts\ProjectApp;
use Kampilo\Contracts\ProjectAppAccess;
use Kampilo\Contracts\ProjectAppRegistry;
use Kampilo\Contracts\ProjectRef;
use Kampilo\Contracts\ProjectRoleDefinitions;
use Kampilo\Contracts\ProjectWorkspace;
use Symfony\Component\HttpKernel\Exception\HttpExceptionInterface;

final class Workspace implements ProjectWorkspace
{
    public function __construct(
        private ProjectAppRegistry $registry,
        private ProjectAppAccess $access,
        private Authorization $authorization,
        private ProjectRoles $roles,
        private ProjectRecords $records,
        private ProjectRoleDefinitions $definitions,
        private CrewAccess $crew,
    ) {}

    /** @return array{items:list<ProjectRef>,next:?string} */
    public function projects(ExecutionContext $context, ProjectApp $app, ?string $after = null): array
    {
        $actions = array_column($this->routes($app), 'action');
        if ($app->crew !== null) {
            $actions[] = $app->crew['read'];
        }

        return $this->roles->navigationProjects($context, $app, array_values(array_unique($actions)), $after);
    }

    /** @return array{reason:'role'|'empty'|'page',assignmentUrl:?string} */
    public function emptyProjects(ExecutionContext $context, ProjectApp $app, ?string $after): array
    {
        if ($after !== null) {
            return ['reason' => 'page', 'assignmentUrl' => null];
        }
        if ($this->roles->canConfigure($context, $app, null)) {
            foreach ($this->roles->manageable($context, $app)['items'] as $project) {
                if ($this->roles->canConfigure($context, $app, $project)) {
                    return ['reason' => 'role', 'assignmentUrl' => $this->assignmentUrl($context, $app, $project)];
                }
            }

            return ['reason' => 'empty', 'assignmentUrl' => null];
        }

        return ['reason' => 'role', 'assignmentUrl' => null];
    }

    /** @return array{project:ProjectRef,redirect:?string} */
    public function open(ExecutionContext $context, ProjectApp $app, string $project): array
    {
        $this->access->enter($context, $app, $app->open);
        $direct = $this->hasLandingPage($app);
        foreach ($this->routes($app) as $name => $destination) {
            $reference = $this->allowedProject($context, $app, $project, $destination['action']);
            if ($reference !== null && $this->hasDestinationRights($context, $app, $reference, $destination['requires'] ?? [])) {
                return ['project' => $reference, 'redirect' => $direct && ! $reference->archived
                    ? route($name, ['organisation' => $context->organisationId, 'project' => $project], false) : null];
            }
        }

        if ($app->crew !== null) {
            $reference = $this->crew->open($context, $project, $app->slug);

            return ['project' => $reference, 'redirect' => $direct && ! $reference->archived
                ? $this->crewUrl($context, $project, $app->slug) : null];
        }

        abort(403, 'project_action_forbidden');
    }

    /** @return array<string,mixed> */
    public function menu(ExecutionContext $context, string $appId, ?ProjectRef $project, string $route): array
    {
        abort_if($project !== null && $project->organisationId !== $context->organisationId, 404);
        $app = $this->registry->get($appId);
        abort_if($app === null, 404);
        $parameters = ['organisation' => $context->organisationId, 'app' => $app->slug];
        $index = route('project-workspace.index', $parameters, false);
        $projectParameters = $project === null ? $parameters : $parameters + ['project' => $project->id];
        $home = $project === null || $project->archived ? $index : route('project-workspace.show', $projectParameters, false);
        $configuration = [];
        $groups = array_fill_keys([...array_keys($app->menuGroups), 'reports'], []);
        $links = [];
        $destinations = [];
        $landing = null;
        if ($project !== null && ! $project->archived) {
            ['links' => $destinations, 'landing' => $landing] = $this->destinations($context, $app, $project->id, $route);
            $home = $landing ?? $home;
        }
        if ($project !== null && $project->archived && $app->crew !== null
            && $this->crew->permits(fn () => $this->crew->open($context, $project->id, $app->slug))) {
            $destinations[] = $this->link('Crew', $this->crewUrl($context, $project->id, $app->slug), $route === 'project-workspace.crew') + ['group' => isset($app->menuGroups['planning']) ? 'planning' : 'work'];
        }
        if ($project === null || ($destinations !== [] && $landing === null)) {
            $links[] = $this->link($project === null ? 'Projecten' : 'Overzicht', $home,
                in_array($route, ['project-workspace.index', 'project-workspace.show'], true));
        }
        foreach ($destinations as $link) {
            if (array_key_exists($link['group'], $groups)) {
                $groups[$link['group']][] = $link;
            } else {
                $links[] = $link;
            }
        }
        if ($this->roles->canConfigure($context, $app, $project)) {
            $configuration[] = $this->link('Rol toewijzen', route($project === null ? 'project-roles.web.projects' : 'project-roles.web.configuration', $projectParameters, false),
                in_array($route, ['project-roles.web.projects', 'project-roles.web.configuration'], true));
        }
        $rolesUrl = $this->definitions->managementUrl($context, $app);
        if ($rolesUrl !== null) {
            $configuration[] = $this->link('Rollen beheren', $rolesUrl);
        }
        foreach ($app->settings as $name => $setting) {
            if (! Route::has($name) || ! $this->authorization->allows($context, $app->id, $setting['action'])) {
                continue;
            }
            $settingParameters = ['organisation' => $context->organisationId];
            $group = $setting['group'] ?? null;
            if ($group !== null && array_key_exists($group, $groups)) {
                if ($project !== null && ! $project->archived) {
                    $settingParameters['project'] = $project->id;
                }
                $groups[$group][] = $this->link($setting['label'], route($name, $settingParameters, false), $route === $name);
            } else {
                $configuration[] = $this->link($setting['label'], route($name, $settingParameters, false), $route === $name);
            }
        }
        $sections = [];
        foreach ($app->menuGroups + ['reports' => 'Rapporten'] as $group => $label) {
            $sections[] = ['label' => $label, 'items' => $groups[$group]];
        }
        $switches = [];
        if ($project !== null) {
            foreach ($this->projects($context, $app)['items'] as $candidate) {
                $url = $route === 'project-workspace.crew' && $this->crew->permits(fn () => $this->crew->open($context, $candidate->id, $app->slug))
                    ? $this->crewUrl($context, $candidate->id, $app->slug)
                    : route('project-workspace.show', $parameters + ['project' => $candidate->id], false);
                $switches[] = $this->link($candidate->name, $url, $candidate->id === $project->id);
            }
        }

        return [
            'name' => $app->name, 'links' => $links, 'configuration' => $configuration, 'reports' => $groups['reports'],
            'projectHome' => $destinations === [] || $home === $index ? null : $home,
            ...($app->menuGroups === [] ? [] : ['sections' => $sections]),
            ...$this->selection($context, $project, $switches, $index),
        ];
    }

    /** @return array<string,mixed> */
    public function recordsMenu(ExecutionContext $context, ?ProjectRef $project, string $route, bool $archive): array
    {
        $parameters = ['organisation' => $context->organisationId];
        $index = route('projects.index', $parameters, false);
        $switches = [];
        if ($project !== null) {
            $target = match ($route) {
                'projects.apps', 'projects.crew' => $route,
                default => 'projects.show',
            };
            foreach ($this->records->listing($context, 1, false)['items'] as $candidate) {
                $switches[] = $this->link((string) $candidate['name'], route($target, $parameters + ['project' => $candidate['public_id']], false), $candidate['public_id'] === $project->id);
            }
        }

        $links = [];
        $sections = [['label' => 'Projecten', 'items' => [
            $this->link('Alle projecten', $index, $route === 'projects.index' && ! $archive),
            $this->link('Archief', route('projects.index', $parameters + ['view' => 'archive'], false), $route === 'projects.index' && $archive),
        ]]];
        $home = null;
        if ($project !== null) {
            $projectParameters = $parameters + ['project' => $project->id];
            $home = route('projects.show', $projectParameters, false);
            $links[] = $this->link('Overzicht', $home, $route === 'projects.show');
            if ($this->crew->permits(fn () => $this->crew->open($context, $project->id, CrewAccess::KOMPAS))) {
                $links[] = $this->link('Crew', $this->crewUrl($context, $project->id, CrewAccess::KOMPAS), $route === 'projects.crew');
            }
            $management = [$this->link('Apps', route('projects.apps', $projectParameters, false), $route === 'projects.apps')];
            if ($this->authorization->allows($context, ProjectRecords::APP, ProjectRecords::MANAGE)) {
                $management[] = $this->link('Team & toegang', route('project-roles.web.team', $projectParameters, false), $route === 'project-roles.web.team');
            }
            $sections[] = ['label' => 'Projectbeheer', 'items' => $management];
        }

        return [
            'name' => 'Kompas',
            'projectHome' => $home,
            'links' => $links,
            'sections' => $sections,
            'configuration' => [$this->link('Projectsoorten', route('projects.types', $parameters, false), in_array($route, ['projects.types', 'projects.create-type', 'projects.edit-type'], true))],
            'reports' => [],
            ...$this->selection($context, $project, $switches, $index),
        ];
    }

    /**
     * @param  list<array{label:string,href:string,current:bool}>  $switches
     * @return array<string,mixed>
     */
    private function selection(ExecutionContext $context, ?ProjectRef $project, array $switches, string $index): array
    {
        $apps = [];
        $help = [];
        if ($project !== null && ! $project->archived) {
            foreach ($this->registry->all() as $app) {
                $available = $this->destinations($context, $app, $project->id, '');
                if ($available['links'] !== []) {
                    $apps[] = $this->link($app->name, $available['landing'] ?? route('project-workspace.show', [
                        'organisation' => $context->organisationId, 'app' => $app->slug, 'project' => $project->id,
                    ], false));

                    continue;
                }
                $canAssign = $this->roles->canConfigure($context, $app, $project);
                if ($canAssign || $this->roles->missingRole($context, $app, $project)) {
                    $help[] = ['app' => $app->name, 'assignmentUrl' => $canAssign ? $this->assignmentUrl($context, $app, $project) : null];
                }
            }
        }

        return ['project' => $project, 'switches' => $switches, 'projectIndex' => $index, 'projectApps' => $apps, 'projectAccessHelp' => $help];
    }

    public function crewUrl(ExecutionContext $context, string $project, string $source): string
    {
        $parameters = ['organisation' => $context->organisationId, 'project' => $project];

        return $source === CrewAccess::KOMPAS
            ? route('projects.crew', $parameters, false)
            : route('project-workspace.crew', $parameters + ['source' => $source], false);
    }

    private function assignmentUrl(ExecutionContext $context, ProjectApp $app, ProjectRef $project): string
    {
        return route('project-roles.web.configuration', [
            'organisation' => $context->organisationId, 'app' => $app->slug, 'project' => $project->id,
        ], false);
    }

    /** @return array{links:list<array{label:string,href:string,current:bool,group:string}>,landing:?string} */
    private function destinations(ExecutionContext $context, ProjectApp $app, string $project, string $currentRoute): array
    {
        try {
            $this->access->enter($context, $app, $app->open);
        } catch (HttpExceptionInterface $error) {
            if (! in_array($error->getStatusCode(), [403, 404], true)) {
                throw $error;
            }

            return ['links' => [], 'landing' => null];
        }
        $links = [];
        $reports = [];
        $parameters = ['organisation' => $context->organisationId, 'project' => $project];
        foreach ($this->routes($app) as $route => $destination) {
            $reference = $this->allowedProject($context, $app, $project, $destination['action']);
            if ($reference === null || ! $this->hasDestinationRights($context, $app, $reference, $destination['requires'] ?? [])) {
                continue;
            }
            $preserved = $this->preservedQuery($project, $destination['preserve'] ?? [], $destination['group'] === 'reports');
            $current = $route === $currentRoute;
            foreach ($currentRoute === '' ? [] : ($destination['reports'] ?? []) as $report) {
                $target = $report['route'] ?? $route;
                if (($target !== $route && ! $this->isProjectRoute($target))
                    || ! $this->hasDestinationRights($context, $app, $reference, $report['requires'] ?? [])) {
                    continue;
                }
                $active = $current && request()->routeIs($target)
                    && array_all(array_keys($report['query']), fn (string $key): bool => request()->query($key) === $report['query'][$key]);
                $reports[] = $this->link($report['label'], route($target, $parameters + $report['query'] + $preserved, false), $active)
                    + ['group' => 'reports'];
                if ($active) {
                    $current = false;
                }
            }
            $links[] = $this->link($destination['label'], route($route, $parameters + $preserved, false), $current)
                + ['group' => $destination['group']];
            if ($currentRoute === '') {
                // The app switcher only needs the first accessible link.
                return ['links' => $links, 'landing' => $this->hasLandingPage($app) ? $links[0]['href'] : null];
            }
        }

        $landing = $links[0]['href'] ?? null;
        if ($app->crew !== null && $this->allowedProject($context, $app, $project, $app->crew['read']) !== null) {
            $crew = $this->link('Crew', $this->crewUrl($context, $project, $app->slug), $currentRoute === 'project-workspace.crew')
                + ['group' => isset($app->menuGroups['planning']) ? 'planning' : 'work'];
            $landing ??= $crew['href'];
            $links = $crew['group'] === 'planning' ? [$crew, ...$links] : [...$links, $crew];
        }

        return ['links' => [...$links, ...$reports], 'landing' => $this->hasLandingPage($app) ? $landing : null];
    }

    /**
     * @param  list<string>  $keys
     * @return array<string,string>
     */
    private function preservedQuery(string $project, array $keys, bool $report): array
    {
        if ($keys === [] || request()->route('project') !== $project) {
            return [];
        }
        $query = [];
        $defaults = $report ? request()->attributes->get('kampilo.project.reportQuery', []) : [];
        foreach ($keys as $key) {
            $value = request()->query($key, $defaults[$key] ?? null);
            if (! is_string($value) || $value === '') {
                return [];
            }
            $query[$key] = $value;
        }

        return $query;
    }

    private function allowedProject(ExecutionContext $context, ProjectApp $app, string $project, string $action): ?ProjectRef
    {
        try {
            return $this->roles->requireProject($context, $app->id, $project, $action);
        } catch (HttpExceptionInterface $error) {
            if (! in_array($error->getStatusCode(), [403, 404], true)) {
                throw $error;
            }

            return null;
        }
    }

    /** @param list<string> $actions */
    private function hasDestinationRights(ExecutionContext $context, ProjectApp $app, ProjectRef $project, array $actions): bool
    {
        return array_all($actions, fn (string $action): bool => $this->allowedProject($context, $app, $project->id, $action) !== null);
    }

    // Apps opt in to a direct project entry. The first permitted route is the fallback.
    private function hasLandingPage(ProjectApp $app): bool
    {
        return array_any($app->destinations, static fn (array $destination): bool => $destination['landing'] ?? false);
    }

    /**
     * @return array<string,array{label:string,action:string,group:string,requires?:list<string>,landing?:bool,preserve?:list<string>,
     *     reports?:list<array{label:string,route?:string,query:array<string,string>,requires?:list<string>}>}>
     */
    private function routes(ProjectApp $app): array
    {
        $routes = array_filter($app->destinations, $this->isProjectRoute(...), ARRAY_FILTER_USE_KEY);

        return array_filter($routes, static fn (array $destination): bool => $destination['landing'] ?? false) + $routes;
    }

    private function isProjectRoute(string $name): bool
    {
        $route = Route::getRoutes()->getByName($name);

        return $route !== null && in_array('GET', $route->methods(), true)
            && count($route->parameterNames()) === 2
            && array_diff(['organisation', 'project'], $route->parameterNames()) === [];
    }

    /** @return array{label:string,href:string,current:bool} */
    private function link(string $label, string $href, bool $current = false): array
    {
        return ['label' => $label, 'href' => $href, 'current' => $current];
    }
}

<?php

namespace Kampilo\Projects;

use Illuminate\Database\Query\Builder;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Kampilo\Contracts\Authorization;
use Kampilo\Contracts\ExecutionContext;
use Kampilo\Contracts\MutationRecorder;
use Kampilo\Contracts\ProjectActor;
use Kampilo\Contracts\ProjectApp;
use Kampilo\Contracts\ProjectAppAccess;
use Kampilo\Contracts\ProjectAppRegistry;
use Kampilo\Contracts\ProjectAuthorization;
use Kampilo\Contracts\ProjectRef;
use Kampilo\Contracts\ProjectRoleAssignments;
use Kampilo\Contracts\ProjectRoleDefinitions;
use stdClass;
use Symfony\Component\HttpKernel\Exception\HttpExceptionInterface;

final class ProjectRoles implements ProjectAuthorization, ProjectRoleAssignments
{
    public function __construct(
        private ProjectAppRegistry $registry,
        private ProjectAppAccess $access,
        private Authorization $authorization,
        private MutationRecorder $audit,
        private ProjectRecords $records,
        private ProjectRoleDefinitions $definitions,
    ) {}

    public function requireProject(ExecutionContext $context, string $appId, string $projectId, string $action, bool $archive = false): ProjectRef
    {
        $app = $this->app($appId);
        $actor = $this->actionActor($context, $app, $action, $archive);
        $project = $this->project($context, $projectId);
        abort_unless(($project->archived_at !== null) === $archive && $this->selected($context, $projectId, $appId), 403);
        abort_unless($this->actorRoles($context, $app, $actor)->where('project_id', $projectId)
            ->whereIn('role_key', $this->rolesFor($this->definitions->roles($context, $app), $app, $action, $archive))->exists(), 403, 'project_action_forbidden');

        return $this->reference($context, $project);
    }

    /** @return array{items:list<ProjectRef>,next:?string} */
    public function projects(ExecutionContext $context, string $appId, string $action, ?string $after = null, bool $archive = false): array
    {
        $app = $this->app($appId);
        $actor = $this->actionActor($context, $app, $action, $archive);
        $roles = $this->actorRoles($context, $app, $actor)->whereIn('role_key', $this->rolesFor($this->definitions->roles($context, $app), $app, $action, $archive));
        $query = $this->participating($context, $app, $archive)->whereIn('p.public_id', $roles->select('project_id'));

        return $this->page($context, $query, $after);
    }

    /**
     * @param  list<string>  $actions
     * @return array{items:list<ProjectRef>,next:?string}
     */
    public function navigationProjects(ExecutionContext $context, ProjectApp $app, array $actions, ?string $after = null): array
    {
        $actor = $this->access->enter($context, $app, $app->open);
        $keys = [];
        $definitions = $this->definitions->roles($context, $app);
        foreach ($actions as $action) {
            try {
                $this->actionActor($context, $app, $action, false);
                $keys = array_merge($keys, $this->rolesFor($definitions, $app, $action, false));
            } catch (HttpExceptionInterface $error) {
                if (! in_array($error->getStatusCode(), [403, 404], true)) {
                    throw $error;
                }
            }
        }
        $roles = $this->actorRoles($context, $app, $actor)->whereIn('role_key', array_unique($keys));
        $query = $this->participating($context, $app)->whereIn('p.public_id', $roles->select('project_id'));

        return $this->page($context, $query, $after);
    }

    public function missingRole(ExecutionContext $context, ProjectApp $app, ProjectRef $project): bool
    {
        if ($project->archived || ! $this->selected($context, $project->id, $app->id)) {
            return false;
        }
        try {
            $actor = $this->access->enter($context, $app, $app->open);

            return ! $this->actorRoles($context, $app, $actor)->where('project_id', $project->id)->exists();
        } catch (HttpExceptionInterface $error) {
            if (! in_array($error->getStatusCode(), [403, 404], true)) {
                throw $error;
            }

            return false;
        }
    }

    public function canConfigure(ExecutionContext $context, ProjectApp $app, ?ProjectRef $project): bool
    {
        try {
            $actor = $this->manager($context, $app);

            return $project === null || (! $project->archived
                && $this->selected($context, $project->id, $app->id)
                && $this->roleOptions($context, $app, $project->id, $actor) !== []);
        } catch (HttpExceptionInterface $error) {
            if (! in_array($error->getStatusCode(), [403, 404], true)) {
                throw $error;
            }

            return false;
        }
    }

    /** @return array{items:list<ProjectRef>,next:?string} */
    public function manageable(ExecutionContext $context, ProjectApp $app, ?string $after = null): array
    {
        $actor = $this->manager($context, $app);
        $query = $this->participating($context, $app);
        if (! $this->authorization->allows($context, $app->id, $app->delegateAll)) {
            $roles = $this->actorRoles($context, $app, $actor)->whereIn('role_key', array_keys($this->definitions->roles($context, $app)));
            $query->whereIn('p.public_id', $roles->select('project_id'));
        }

        return $this->page($context, $query, $after);
    }

    /** @return array{assignments:list<array<string,mixed>>,roleOptions:array<string,array{label:string,actions:array<string,string>}>,project:ProjectRef,next:?string} */
    public function configuration(ExecutionContext $context, ProjectApp $app, string $id, ?string $after = null): array
    {
        $actor = $this->manager($context, $app);
        $project = $this->project($context, $id);
        abort_unless($project->archived_at === null && $this->selected($context, $id, $app->id), 403);
        $options = $this->roleOptions($context, $app, $id, $actor);
        abort_if($options === [], 403, 'project_delegation_forbidden');
        $assignments = $this->assignmentPage($context, $id, $app->id, $after);

        return ['project' => $this->reference($context, $project), 'roleOptions' => $options, ...$assignments];
    }

    /** @return array{subject:array{id:string,kind:string,label:string},role:?string,version:int,eligible:bool} */
    public function selectSubject(ExecutionContext $context, ProjectApp $app, string $id, string $kind, string $subject): array
    {
        $this->configuration($context, $app, $id);
        $row = $this->assignments($context)->where('project_id', $id)->where('app_id', $app->id)->where('subject_kind', $kind)->where('subject_id', $subject)->first();
        $eligible = $this->access->eligible($context->organisationId, $app->id, $kind, $subject);
        abort_unless($row !== null || $eligible, 404);

        return [
            'subject' => $this->access->subject($context->organisationId, $kind, $subject) ?? ['id' => $subject, 'kind' => $kind, 'label' => 'Inactieve gebruiker of groep'],
            'role' => $row !== null && $row->enabled ? $row->role_key : null,
            'version' => (int) ($row->version ?? 0), 'eligible' => $eligible,
        ];
    }

    public function set(ExecutionContext $context, ProjectApp $app, string $id, string $kind, string $subject, ?string $role, int $version): void
    {
        $this->manager($context, $app);
        DB::transaction(function () use ($context, $app, $id, $kind, $subject, $role, $version): void {
            DB::table('organisations')->where('id', $context->organisationId)->lockForUpdate()->first();
            $actor = $this->manager($context, $app);
            $project = $this->project($context, $id);
            abort_unless($project->archived_at === null && $this->selected($context, $id, $app->id), 403);
            $options = $this->roleOptions($context, $app, $id, $actor);
            abort_if($options === [], 403, 'project_delegation_forbidden');
            $query = $this->assignments($context)->where('project_id', $id)->where('app_id', $app->id)->where('subject_kind', $kind)->where('subject_id', $subject);
            $current = $query->first();
            abort_unless($version === (int) ($current->version ?? 0), 409, 'project_role_version_conflict');
            if ($current !== null && $current->enabled && isset($options[$current->role_key]) === false) {
                abort_unless($this->authorization->allows($context, $app->id, $app->delegateAll), 403, 'project_delegation_forbidden');
            }
            if ($role !== null) {
                abort_unless(isset($options[$role]), 403, 'project_delegation_forbidden');
                abort_unless($this->access->eligible($context->organisationId, $app->id, $kind, $subject), 404);
            }
            if ($role === ($current !== null && $current->enabled ? $current->role_key : null)) {
                return;
            }
            if ($role !== null) {
                $this->definitions->retainPreset($context, $app, $role);
            }
            $publicId = $current->public_id ?? (string) Str::uuid7();
            $values = ['enabled' => $role !== null, 'role_key' => $role ?? ($current->role_key ?? ''), 'version' => $version + 1, 'updated_at' => now()];
            if ($current === null) {
                $query->insert($values + ['public_id' => $publicId, 'organisation_id' => $context->organisationId, 'project_id' => $id,
                    'app_id' => $app->id, 'subject_kind' => $kind, 'subject_id' => $subject, 'created_at' => now()]);
            } else {
                $query->update($values);
            }
            $this->audit->record($context, 'projects.roles.changed', $publicId, $version + 1, ['role_key', 'enabled']);
        });
    }

    /** @return array{assignments:list<array<string,mixed>>,next:?string,roleManagement:list<array{app:string,href:string}>} */
    public function team(ExecutionContext $context, string $id, ?string $after = null): array
    {
        $this->records->authorize($context, ProjectRecords::MANAGE);
        $project = $this->project($context, $id);
        $page = $this->assignmentPage($context, $id, null, $after, includeRevoked: false);
        foreach ($page['assignments'] as &$assignment) {
            $app = $this->registry->get($assignment['appId']);
            $assignment['editUrl'] = null;
            if ($app === null || $project->archived_at !== null || ! $this->selected($context, $id, $app->id)) {
                continue;
            }
            try {
                $actor = $this->manager($context, $app);
                if (isset($this->roleOptions($context, $app, $id, $actor)[$assignment['roleKey']])) {
                    $assignment['editUrl'] = '/organisations/'.$context->organisationId.'/'.$app->slug.'/configuration/project-roles/'.$id
                        .'?kind='.$assignment['kind'].'&subject='.$assignment['subjectId'];
                }
            } catch (HttpExceptionInterface) {
                // A project manager can see the grant without receiving app administration rights.
            }
        }

        $management = [];
        foreach ($this->registry->all() as $app) {
            if ($this->selected($context, $id, $app->id)) {
                $url = $this->definitions->managementUrl($context, $app);
                if ($url !== null) {
                    $management[] = ['app' => $app->name, 'href' => $url];
                }
            }
        }

        return $page + ['roleManagement' => $management];
    }

    private function manager(ExecutionContext $context, ProjectApp $app): ProjectActor
    {
        $this->authorization->require($context, $app->id, $app->manageRoles);

        return $this->access->enter($context, $app, $app->open);
    }

    /** @return array<string,array{label:string,actions:array<string,string>}> */
    private function roleOptions(ExecutionContext $context, ProjectApp $app, string $id, ProjectActor $actor): array
    {
        $definitions = $this->definitions->roles($context, $app);
        if ($this->authorization->allows($context, $app->id, $app->delegateAll)) {
            return $definitions;
        }
        $actions = [];
        foreach ($this->actorRoles($context, $app, $actor)->where('project_id', $id)->pluck('role_key') as $key) {
            foreach (array_keys($definitions[$key]['actions'] ?? []) as $permission) {
                try {
                    $this->access->enter($context, $app, $permission);
                    $actions[$permission] = true;
                } catch (HttpExceptionInterface) {
                    // A central deny or narrower credential is also a delegation ceiling.
                }
            }
        }

        return array_filter($definitions, fn (array $role): bool => array_diff_key($role['actions'], $actions) === []);
    }

    private function actionActor(ExecutionContext $context, ProjectApp $app, string $action, bool $archive): ProjectActor
    {
        abort_unless(isset($app->rolePermissions()[$action]), 403);
        $actor = $this->access->enter($context, $app, $action);
        if ($archive) {
            abort_unless(in_array($action, $app->archiveActions, true), 403);
            $this->access->enter($context, $app, $app->archiveRead);
        }

        return $actor;
    }

    /** @param array<string,array{label:string,actions:array<string,string>}> $definitions
     * @return list<string>
     */
    private function rolesFor(array $definitions, ProjectApp $app, string $action, bool $archive): array
    {
        return array_keys(array_filter($definitions, fn (array $role): bool => isset($role['actions'][$action]) && ($archive === false || isset($role['actions'][$app->archiveRead]))));
    }

    private function actorRoles(ExecutionContext $context, ProjectApp $app, ProjectActor $actor): Builder
    {
        return $this->assignments($context)->where('app_id', $app->id)->where('enabled', true)
            ->where(fn (Builder $query) => $query
                ->where(fn (Builder $direct) => $direct->where('subject_kind', 'user')->where('subject_id', $actor->member))
                ->orWhere(fn (Builder $group) => $group->where('subject_kind', 'group')->whereIn('subject_id', $actor->groups)));
    }

    private function app(string $id): ProjectApp
    {
        $app = $this->registry->get($id);
        abort_if($app === null, 404);

        return $app;
    }

    private function project(ExecutionContext $context, string $id): stdClass
    {
        $project = DB::table('projects')->where('organisation_id', $context->organisationId)->where('public_id', $id)->first(['public_id', 'name', 'archived_at', 'starts_on', 'ends_on']);
        abort_if($project === null, 404);

        return $project;
    }

    private function participating(ExecutionContext $context, ProjectApp $app, bool $archive = false): Builder
    {
        return DB::table('projects as p')->join('project_apps as a', fn ($j) => $j->on('a.organisation_id', '=', 'p.organisation_id')->on('a.project_id', '=', 'p.public_id'))
            ->where('p.organisation_id', $context->organisationId)->where('a.app_id', $app->id)->where('a.enabled', true)
            ->when($archive, fn (Builder $q) => $q->whereNotNull('p.archived_at'), fn (Builder $q) => $q->whereNull('p.archived_at'));
    }

    private function selected(ExecutionContext $context, string $project, string $app): bool
    {
        return DB::table('project_apps')->where('organisation_id', $context->organisationId)->where('project_id', $project)
            ->where('app_id', $app)->where('enabled', true)->exists();
    }

    private function assignments(ExecutionContext $context): Builder
    {
        return DB::table('project_role_assignments')->where('organisation_id', $context->organisationId);
    }

    public function hasEnabledAssignments(ExecutionContext $context, ProjectApp $app, string $key): bool
    {
        return $this->assignments($context)->where('app_id', $app->id)->where('role_key', $key)->where('enabled', true)->exists();
    }

    /** @return array{assignments:list<array<string,mixed>>,next:?string} */
    private function assignmentPage(ExecutionContext $context, string $id, ?string $appId, ?string $after, bool $includeRevoked = true): array
    {
        $query = $this->assignments($context)->where('project_id', $id);
        if ($appId !== null) {
            $query->where('app_id', $appId);
        }
        if ($after !== null) {
            $query->where('public_id', '>', $after);
        }
        if ($includeRevoked === false) {
            $query->where('enabled', true);
        }
        $rows = $query->orderBy('public_id')->limit(51)->get();
        $assignments = [];
        $definitions = [];
        foreach ($rows->take(50) as $row) {
            $subject = $this->access->subject($context->organisationId, $row->subject_kind, $row->subject_id);
            $app = $this->registry->get($row->app_id);
            $definitions[$row->app_id] ??= $app === null ? [] : $this->definitions->labels($context, $app);
            $assignments[] = [
                'id' => $row->public_id, 'kind' => $row->subject_kind, 'subjectId' => $row->subject_id,
                'subjectLabel' => $subject['label'] ?? 'Inactieve gebruiker of groep',
                'appId' => $row->app_id, 'appName' => $app->name ?? $row->app_id,
                'roleKey' => $row->role_key, 'roleLabel' => $definitions[$row->app_id][$row->role_key] ?? ($app === null ? $row->role_key : 'Verwijderde rol'),
                'enabled' => (bool) $row->enabled, 'version' => (int) $row->version,
                'centralAccess' => $subject !== null && $this->access->eligible($context->organisationId, $row->app_id, $row->subject_kind, $row->subject_id),
            ];
        }

        return ['assignments' => $assignments, 'next' => $rows->count() > 50 ? $rows[49]->public_id : null];
    }

    /** @return array{items:list<ProjectRef>,next:?string} */
    private function page(ExecutionContext $context, Builder $query, ?string $after): array
    {
        if ($after !== null) {
            $query->where('p.public_id', '>', $after);
        }
        $rows = $query->orderBy('p.public_id')->limit(51)->get(['p.public_id', 'p.name', 'p.archived_at', 'p.starts_on', 'p.ends_on']);

        return [
            'items' => array_values($rows->take(50)->map(fn (stdClass $row): ProjectRef => $this->reference($context, $row))->all()),
            'next' => $rows->count() > 50 ? $rows[49]->public_id : null,
        ];
    }

    private function reference(ExecutionContext $context, stdClass $project): ProjectRef
    {
        return new ProjectRef($project->public_id, $context->organisationId, $project->name, $project->archived_at !== null, $project->starts_on, $project->ends_on);
    }
}

<?php

namespace Kampilo\Projects;

use Illuminate\Support\Facades\DB;
use Kampilo\Contracts\Authorization;
use Kampilo\Contracts\ExecutionContext;
use Kampilo\Contracts\ProjectApp;
use Kampilo\Contracts\ProjectAppAccess;
use Kampilo\Contracts\ProjectAppRegistry;
use Kampilo\Contracts\ProjectRef;
use Symfony\Component\HttpKernel\Exception\HttpExceptionInterface;

final class CrewAccess
{
    public const READ = 'projects.crew.read';

    public const MANAGE = 'projects.crew.manage';

    public const KOMPAS = 'projects';

    public function __construct(
        private ProjectRecords $records,
        private ProjectAppRegistry $registry,
        private ProjectRoles $roles,
        private ProjectAppAccess $appAccess,
        private Authorization $authorization,
    ) {}

    public function open(ExecutionContext $context, string $project, string $source, bool $write = false): ProjectRef
    {
        if ($source === self::KOMPAS) {
            $ref = $this->records->find($context, $project);
            $this->authorization->require($context, ProjectRecords::APP, self::READ);
            if ($write) {
                $this->authorization->require($context, ProjectRecords::APP, self::MANAGE);
                abort_if($ref->archived, 409, 'crew_project_archived');
            }

            return $ref;
        }
        $app = $this->registry->bySlug($source);
        abort_if($app === null || $app->crew === null, 404);
        $this->appAccess->enter($context, $app, $app->open);
        $row = DB::table('projects')->where('organisation_id', $context->organisationId)->where('public_id', $project)->first(['archived_at']);
        abort_if($row === null, 404);
        $ref = $this->roles->requireProject($context, $app->id, $project, $app->crew['read'], $row->archived_at !== null);
        if ($write) {
            abort_if($ref->archived, 409, 'crew_project_archived');
            $this->roles->requireProject($context, $app->id, $project, $app->crew['add']);
        }

        return $ref;
    }

    public function projectManage(ExecutionContext $context, ProjectRef $project): void
    {
        $this->records->authorize($context, ProjectRecords::MANAGE);
        $this->authorization->require($context, ProjectRecords::APP, self::MANAGE);
        abort_if($project->archived, 409, 'crew_project_archived');
    }

    /** @return array<string,array{id:string,name:string,change:bool}> */
    public function apps(ExecutionContext $context, ProjectRef $project): array
    {
        $available = [];
        foreach ($this->registry->all() as $app) {
            if ($app->crew === null || ! $this->appAction($context, $project, $app, $app->crew['read'])) {
                continue;
            }
            $available[$app->id] = ['id' => $app->id, 'name' => $app->name,
                'change' => ! $project->archived && $this->appAction($context, $project, $app, $app->crew['participation'])];
        }

        return $available;
    }

    public function appId(string $source): ?string
    {
        return $this->registry->bySlug($source)?->id;
    }

    public function change(ExecutionContext $context, ProjectRef $project, string $appId): void
    {
        $app = $this->registry->get($appId);
        abort_if($app === null || $app->crew === null, 404);
        abort_if($project->archived, 409, 'crew_project_archived');
        $this->roles->requireProject($context, $app->id, $project->id, $app->crew['read']);
        $this->roles->requireProject($context, $app->id, $project->id, $app->crew['participation']);
    }

    private function appAction(ExecutionContext $context, ProjectRef $project, ProjectApp $app, string $action): bool
    {
        return $this->permits(fn () => $this->roles->requireProject($context, $app->id, $project->id, $action, $project->archived));
    }

    public function permits(callable $operation): bool
    {
        try {
            $operation();

            return true;
        } catch (HttpExceptionInterface $error) {
            if (! in_array($error->getStatusCode(), [403, 404, 409], true)) {
                throw $error;
            }

            return false;
        }
    }
}

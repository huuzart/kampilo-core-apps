<?php

namespace Kampilo\Kitchen;

use Kampilo\Contracts\Authorization;
use Kampilo\Contracts\ExecutionContext;
use Kampilo\Contracts\ProjectApp;
use Kampilo\Contracts\ProjectAppAccess;
use Kampilo\Contracts\ProjectAppRegistry;
use Kampilo\Contracts\ProjectAuthorization;
use Kampilo\Contracts\ProjectRef;
use Symfony\Component\HttpKernel\Exception\HttpExceptionInterface;

final class KitchenAccess
{
    public const APP = 'kampilo.kitchen';

    public const OPEN = 'kitchen.workspace.open';

    public const ROLES = 'kitchen.roles.manage';

    public const DELEGATE = 'kitchen.roles.delegate';

    public const ARCHIVE = 'kitchen.archive.read';

    public const TOTALS = 'kitchen.servings.read';

    public const COUNTS = 'kitchen.counts.manage';

    public const NAMES = 'kitchen.needs.read';

    public const EDIT = 'kitchen.needs.manage';

    public const REPORT_NAMES = 'kitchen.reports.names';

    public const PEOPLE = 'kitchen.people.read';

    public const ROSTER = 'kitchen.roster.manage';

    public const CREW_PARTICIPATION = 'kitchen.crew.participation';

    public const ATTENDANCE = 'kitchen.attendance.manage';

    public const MENU = 'kitchen.menu.read';

    public const PLAN = 'kitchen.menu.plan';

    public const RECIPES = 'kitchen.recipes.manage';

    public const PURCHASES = 'kitchen.purchases.manage';

    public const PURCHASE_STANDARDS = 'kitchen.purchases.standards.manage';

    public const CONTACT_READ = 'kitchen.contacts.read';

    public const CONTACT_WRITE = 'kitchen.contacts.manage';

    public const SUBSTANCES = 'kitchen.substances.manage';

    public const RETENTION = 'kitchen.retention.manage';

    public function __construct(
        private ProjectAppRegistry $registry,
        private ProjectAppAccess $access,
        private ProjectAuthorization $projects,
        private Authorization $authorization,
    ) {}

    public function enter(ExecutionContext $context): void
    {
        $app = $this->registry->get(self::APP);
        abort_unless($app instanceof ProjectApp, 404);
        $this->access->enter($context, $app, self::OPEN);
    }

    public function organisation(ExecutionContext $context, string $action): void
    {
        $this->enter($context);
        $this->authorization->require($context, self::APP, $action);
    }

    public function project(ExecutionContext $context, string $id, string $action, bool $archive = false): ProjectRef
    {
        $this->enter($context);

        return $this->projects->requireProject($context, self::APP, $id, $action, $archive);
    }

    public function permitsProject(ExecutionContext $context, ProjectRef $project, string $action): bool
    {
        try {
            $this->project($context, $project->id, $action, $project->archived);

            return true;
        } catch (HttpExceptionInterface $error) {
            if (! in_array($error->getStatusCode(), [403, 404], true)) {
                throw $error;
            }

            return false;
        }
    }

    public function permitsOrganisation(ExecutionContext $context, string $action): bool
    {
        try {
            $this->organisation($context, $action);

            return true;
        } catch (HttpExceptionInterface $error) {
            if (! in_array($error->getStatusCode(), [403, 404], true)) {
                throw $error;
            }

            return false;
        }
    }
}

<?php

namespace Kampilo\Kitchen;

use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Kampilo\Contracts\Authorization;
use Kampilo\Contracts\ExecutionContext;
use Kampilo\Contracts\MutationRecorder;
use Kampilo\Contracts\ProjectRef;
use Kampilo\Contracts\WorkspaceNoticeProvider;
use Symfony\Component\HttpKernel\Exception\HttpExceptionInterface;

final class RetentionReview implements WorkspaceNoticeProvider
{
    public function __construct(
        private KitchenAccess $access,
        private Authorization $authorization,
        private ContactDiets $profiles,
        private KitchenRetention $retention,
        private MutationRecorder $audit,
    ) {}

    /** @return array{title:string,href:string}|null */
    public function notice(ExecutionContext $context): ?array
    {
        try {
            $this->access->organisation($context, KitchenAccess::RETENTION);
        } catch (HttpExceptionInterface $error) {
            if (! in_array($error->getStatusCode(), [401, 403, 404, 409], true)) {
                throw $error;
            }

            return null;
        }
        foreach (['contact', 'project'] as $kind) {
            if ($this->due($context, $kind, 1) !== []) {
                return [
                    'title' => 'Voedingsgegevens bereiken binnenkort hun wisdatum',
                    'href' => route('kitchen.web.retention.index', ['organisation' => $context->organisationId, 'view' => $kind], false),
                ];
            }
        }

        return null;
    }

    /** @return array{items:list<array{id:string,name:string,expiresOn:string,href:string}>,next:?string} */
    public function listing(ExecutionContext $context, string $kind, ?string $after): array
    {
        $this->access->organisation($context, KitchenAccess::RETENTION);
        $items = $this->due($context, $kind, 26, $after);

        return ['items' => array_slice($items, 0, 25), 'next' => count($items) > 25 ? $items[24]['id'] : null];
    }

    public function renew(ExecutionContext $context, string $kind, string $resource, string $expected): void
    {
        DB::transaction(function () use ($context, $kind, $resource, $expected): void {
            DietDetails::lock($context);
            $this->access->organisation($context, KitchenAccess::RETENTION);
            if ($kind === 'contact') {
                $this->access->organisation($context, KitchenAccess::CONTACT_READ);
                $this->access->organisation($context, KitchenAccess::CONTACT_WRITE);
                $this->profiles->contact($context, $resource);
                $this->retention->renewContact($context->organisationId, $resource, $expected);
            } else {
                $project = $this->visibleProject($context, $resource);
                abort_unless($project !== null, 404);
                $this->retention->renewProject($project, $expected);
            }
            $this->audit->record($context, 'kitchen.retention.reconfirmed', (string) Str::uuid7(), 1, ['retention']);
        });
    }

    /** @return list<array{id:string,name:string,expiresOn:string,href:string}> */
    private function due(ExecutionContext $context, string $kind, int $limit, ?string $after = null): array
    {
        if ($kind === 'contact' && (! $this->access->permitsOrganisation($context, KitchenAccess::CONTACT_READ)
            || ! $this->access->permitsOrganisation($context, KitchenAccess::CONTACT_WRITE)
            || ! $this->authorization->allows($context, 'core', 'core.contacts.lookup'))) {
            return [];
        }
        $items = [];
        $column = $kind === 'contact' ? 'contact_id' : 'project_id';
        $query = $this->retention->due($context->organisationId, $kind)->select([$column, 'expires_on']);
        if ($after !== null) {
            $query->where($column, '>', $after);
        }
        foreach ($query->lazyById(50, $column) as $row) {
            $id = (string) $row->$column;
            $resource = $this->describe($context, $kind, $id);
            if ($resource === null) {
                continue;
            }
            $items[] = $resource + ['id' => $id, 'expiresOn' => (string) $row->expires_on];
            if (count($items) === $limit) {
                break;
            }
        }

        return $items;
    }

    /** @return array{name:string,href:string}|null */
    private function describe(ExecutionContext $context, string $kind, string $id): ?array
    {
        if ($kind === 'project') {
            $project = $this->visibleProject($context, $id);

            return $project === null ? null : ['name' => $project->name, 'href' => route('kitchen.web.diners.show', [
                'organisation' => $context->organisationId, 'project' => $id, ...($project->archived ? ['archive' => '1'] : []),
            ], false)];
        }
        try {
            $contact = $this->profiles->contact($context, $id);

            return ['name' => $contact->label(), 'href' => route('kitchen.web.contacts.show', ['organisation' => $context->organisationId, 'contact' => $id], false)];
        } catch (HttpExceptionInterface $error) {
            if (! in_array($error->getStatusCode(), [403, 404], true)) {
                throw $error;
            }

            return null;
        }
    }

    private function visibleProject(ExecutionContext $context, string $id): ?ProjectRef
    {
        foreach ([false, true] as $archived) {
            try {
                $project = $this->access->project($context, $id, KitchenAccess::NAMES, $archived);
                $this->access->project($context, $id, KitchenAccess::TOTALS, $archived);
                $this->access->project($context, $id, KitchenAccess::PEOPLE, $archived);

                return $project;
            } catch (HttpExceptionInterface $error) {
                if (! in_array($error->getStatusCode(), [403, 404], true)) {
                    throw $error;
                }
            }
        }

        return null;
    }
}

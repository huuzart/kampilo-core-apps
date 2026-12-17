<?php

namespace Kampilo\Projects;

use Kampilo\Contracts\Authorization;
use Kampilo\Contracts\ContactDirectory;
use Kampilo\Contracts\ContactRef;
use Kampilo\Contracts\ContactSelection;
use Kampilo\Contracts\ExecutionContext;
use Kampilo\Contracts\ProjectAppRegistry;
use Kampilo\Contracts\ProjectRef;

final class CrewSelection
{
    public function __construct(
        private ContactDirectory $directory,
        private ContactSelection $contacts,
        private CrewImport $import,
        private Authorization $authorization,
        private CrewAccess $access,
        private Crew $crew,
        private Workspace $workspace,
        private ProjectRecords $records,
        private ProjectAppRegistry $registry,
    ) {}

    /** @return array{items:list<array{id:string,name:string}>,next:?string} */
    public function lookup(ExecutionContext $context, string $search, ?string $after): array
    {
        $page = $this->directory->listing($context, $search, $after);

        return ['items' => array_values(array_map($this->card(...), array_filter($page['contacts'],
            static fn (ContactRef $person): bool => $person->kind === 'person'))), 'next' => $page['nextCursor']];
    }

    /** @return array{items:list<array{id:string,name:string}>,next:?string,nextPage:?int} */
    public function previousProjects(ExecutionContext $context, ProjectRef $current, string $source, ?string $after, int $page): array
    {
        $app = $this->registry->bySlug($source);
        if ($app !== null) {
            $result = $this->workspace->projects($context, $app, $after);
            $projects = [];
            foreach ($result['items'] as $candidate) {
                if ($candidate->id !== $current->id && $this->access->permits(fn () => $this->access->open($context, $candidate->id, $source))) {
                    $projects[] = ['id' => $candidate->id, 'name' => $candidate->name];
                }
            }

            return ['items' => $projects, 'next' => $result['next'], 'nextPage' => null];
        }
        $result = $this->records->listing($context, $page, false);
        $items = [];
        foreach ($result['items'] as $candidate) {
            if ($candidate['public_id'] !== $current->id) {
                $items[] = ['id' => (string) $candidate['public_id'], 'name' => (string) $candidate['name']];
            }
        }

        return ['items' => $items, 'next' => null, 'nextPage' => $result['has_more'] ? $page + 1 : null];
    }

    /** @return list<array{id:string,name:string}> */
    public function previous(ExecutionContext $context, string $previous, string $source, ?string $after): array
    {
        $project = $this->access->open($context, $previous, $source);
        $app = $this->access->appId($source);
        if ($app !== null) {
            $ids = array_column($this->crew->participants($context, $project, $app), 'contactId');
            sort($ids);
            $ids = array_slice(array_values(array_filter($ids, static fn (string $id): bool => $after === null || $id > $after)), 0, 26);
        } else {
            $ids = $this->crew->rows($context, $project->id)->whereNull('archived_at')
                ->when($after !== null, static fn ($query) => $query->where('contact_id', '>', $after))
                ->orderBy('contact_id')->limit(26)->pluck('contact_id')->values()->all();
        }

        return array_values(array_map($this->card(...), $this->contacts->people($context, $ids)));
    }

    /**
     * @param list<array{contactId?:?string,name?:?string,line?:int}> $rows
     * @param list<string> $apps
     * @return list<array{row:int,line:?int,sourceName:string,status:string,name:string,contactId:?string,archive?:array{id:string,version:int,startsOn:?string,endsOn:?string},matches:list<array{id:string,name:string}>}>
     */
    public function preview(ExecutionContext $context, ProjectRef $project, string $source, array $rows, array $apps): array
    {
        $this->authorization->require($context, 'core', 'core.contacts.lookup');
        $this->crew->checkAppSelection($context, $project, $source, $apps);
        $result = $this->import->resolve($context, $rows);
        $ids = array_filter(array_column($result, 'contactId'));
        $participants = $this->crew->rows($context, $project->id)->whereIn('contact_id', $ids)
            ->get(['contact_id', 'public_id', 'version', 'archived_at', 'starts_on', 'ends_on'])->keyBy('contact_id');
        $canRestore = $this->access->permits(fn () => $this->access->projectManage($context, $project));
        foreach ($result as $index => $item) {
            if ($item['status'] !== 'new' || $item['contactId'] === null) {
                continue;
            }
            $person = $participants->get($item['contactId']);
            if ($person === null) {
                continue;
            }
            $result[$index]['status'] = $person->archived_at === null ? 'existing' : 'archived';
            if ($canRestore && $person->archived_at !== null) {
                $result[$index]['archive'] = ['id' => (string) $person->public_id, 'version' => (int) $person->version,
                    'startsOn' => $person->starts_on, 'endsOn' => $person->ends_on];
            }
        }

        return $result;
    }

    /** @return array{id:string,name:string} */
    public function card(ContactRef $person): array
    {
        return ['id' => $person->id, 'name' => $person->label()];
    }
}

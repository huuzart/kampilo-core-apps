<?php

namespace Kampilo\Projects;

use Illuminate\Support\Str;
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
     * @param list<array{contactId?:?string,name?:?string}> $rows
     * @param list<string> $apps
     * @return list<array{row:int,status:string,name:string,contactId:?string,matches:list<array{id:string,name:string}>}>
     */
    public function preview(ExecutionContext $context, ProjectRef $project, string $source, array $rows, array $apps): array
    {
        $this->authorization->require($context, 'core', 'core.contacts.lookup');
        $this->crew->checkAppSelection($context, $project, $source, $apps);
        $ids = array_values(array_filter(array_column($rows, 'contactId'), static fn (?string $id): bool => $id !== null && Str::isUuid($id)));
        $references = $this->contacts->people($context, array_map(mb_strtolower(...), $ids));
        $existing = array_flip($this->crew->rows($context, $project->id)->pluck('contact_id')->all());
        $seen = [];
        $result = [];
        $byName = [];
        foreach ($rows as $offset => $row) {
            $id = mb_strtolower($row['contactId'] ?? '');
            $name = trim($row['name'] ?? '');
            $options = [];
            $contact = null;
            if ($id !== '') {
                $contact = $references[$id] ?? null;
            } elseif ($name !== '') {
                $key = mb_strtolower($name);
                $matches = $byName[$key] ??= $this->contacts->matches($context, $name);
                if (count($matches) === 1) {
                    $contact = $matches[0];
                } else {
                    $options = array_map($this->card(...), $matches);
                }
            }
            $status = 'invalid';
            if ($contact !== null) {
                $status = isset($seen[$contact->id]) ? 'duplicate' : (isset($existing[$contact->id]) ? 'existing' : 'new');
                $seen[$contact->id] = true;
            }
            $result[] = ['row' => $offset + 1, 'status' => $status, 'name' => $contact?->label() ?? $name,
                'contactId' => $contact?->id, 'matches' => $options];
        }

        return $result;
    }

    /** @return array{id:string,name:string} */
    public function card(ContactRef $person): array
    {
        return ['id' => $person->id, 'name' => $person->label()];
    }
}

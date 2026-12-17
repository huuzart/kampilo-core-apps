<?php

namespace Kampilo\Projects;

use Illuminate\Support\Str;
use Kampilo\Contracts\Authorization;
use Kampilo\Contracts\ContactRef;
use Kampilo\Contracts\ContactSelection;
use Kampilo\Contracts\ExecutionContext;

final class CrewImport
{
    public function __construct(private ContactSelection $contacts, private Authorization $authorization) {}

    /**
     * @param list<array{contactId?:?string,name?:?string,line?:int}> $rows
     * @param array<string,int> $existing
     * @return list<array{row:int,line:?int,sourceName:string,status:string,name:string,contactId:?string,matches:list<array{id:string,name:string}>}>
     */
    public function resolve(ExecutionContext $context, array $rows, array $existing = []): array
    {
        $this->authorization->require($context, 'core', 'core.contacts.lookup');
        $ids = array_values(array_filter(array_column($rows, 'contactId'), static fn (?string $id): bool => $id !== null && Str::isUuid($id)));
        $references = $this->contacts->people($context, array_map(mb_strtolower(...), $ids));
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
                    $options = array_map(static fn (ContactRef $person) => ['id' => $person->id, 'name' => $person->label()], $matches);
                }
            }
            $status = 'invalid';
            if ($contact !== null && $id !== '' && $name !== '' && mb_strtolower($contact->label()) !== mb_strtolower($name)) {
                // A stale export and a mismatched column both require an explicit choice.
                $status = 'conflict';
            } elseif ($contact !== null) {
                $status = isset($seen[$contact->id]) ? 'duplicate' : (isset($existing[$contact->id]) ? 'existing' : 'new');
                $seen[$contact->id] = true;
            }
            $result[] = ['row' => $offset + 1, 'line' => $row['line'] ?? null, 'sourceName' => $name, 'status' => $status, 'name' => $contact?->label() ?? $name,
                'contactId' => $contact?->id, 'matches' => $options];
        }

        return $result;
    }
}

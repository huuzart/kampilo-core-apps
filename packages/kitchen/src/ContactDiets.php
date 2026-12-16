<?php

namespace Kampilo\Kitchen;

use Illuminate\Database\Query\Builder;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Kampilo\Contracts\ContactDirectory;
use Kampilo\Contracts\ContactRef;
use Kampilo\Contracts\ExecutionContext;
use Kampilo\Contracts\MutationRecorder;

final class ContactDiets
{
    public function __construct(
        private KitchenAccess $access,
        private ContactDirectory $contacts,
        private DietDetails $details,
        private MutationRecorder $audit,
    ) {}

    public function contact(ExecutionContext $context, string $id): ContactRef
    {
        $contact = $this->contacts->find($context, $id);
        abort_unless($contact->kind === 'person' && $contact->organisationId === $context->organisationId, 404);

        return $contact;
    }

    /** @return array{details:array<string,mixed>,revision:?string,expiresOn:?string} */
    public function read(ExecutionContext $context, string $contact): array
    {
        $row = $this->current($context)->where('contact_id', $contact)->first();

        return $row === null ? ['details' => DietDetails::EMPTY, 'revision' => null, 'expiresOn' => null]
            : ['details' => DietDetails::reveal($row->details), 'revision' => $row->revision, 'expiresOn' => $row->expires_on];
    }

    /** @param list<string> $contacts
     * @return array<string,array<string,mixed>>
     */
    public function detailsFor(ExecutionContext $context, array $contacts): array
    {
        $details = [];
        foreach (array_chunk($contacts, 250) as $chunk) {
            foreach ($this->current($context)->whereIn('contact_id', $chunk)->pluck('details', 'contact_id') as $id => $encrypted) {
                $details[$id] = DietDetails::reveal($encrypted);
            }
        }

        return $details;
    }

    /** @param list<string> $contacts
     * @return array<string,string>
     */
    public function revisions(ExecutionContext $context, array $contacts): array
    {
        return $this->current($context)->whereIn('contact_id', $contacts)->pluck('revision', 'contact_id')->all();
    }

    /** @param array<string,mixed> $input */
    public function save(ExecutionContext $context, string $contact, ?string $revision, array $input): void
    {
        DB::transaction(function () use ($context, $contact, $revision, $input): void {
            DietDetails::lock($context);
            $this->access->organisation($context, KitchenAccess::CONTACT_READ);
            $this->access->organisation($context, KitchenAccess::CONTACT_WRITE);
            $ref = $this->contact($context, $contact);
            $old = $this->read($context, $ref->id);
            abort_unless($old['revision'] === $revision, 409, 'kitchen_version_conflict');
            $data = $this->details->validate($context, $input, $old['details'], false);
            $next = (string) Str::uuid7();
            DB::table('kitchen_contact_diets')->updateOrInsert(['organisation_id' => $context->organisationId, 'contact_id' => $ref->id], [
                'details' => DietDetails::seal($data), 'revision' => $next,
                'expires_on' => KitchenRetention::expiresAfter(KitchenRetention::today()),
            ]);
            $this->audit->record($context, 'kitchen.contacts.diet_confirmed', $next, 1, ['diet_profile']);
        });
    }

    private function current(ExecutionContext $context): Builder
    {
        return DB::table('kitchen_contact_diets')->where('organisation_id', $context->organisationId)->where('expires_on', '>', KitchenRetention::today());
    }
}

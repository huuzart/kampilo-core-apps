<?php

namespace Kampilo\Kitchen;

use Kampilo\Contracts\ContactExtensionProvider;
use Kampilo\Contracts\ContactExtensionResult;
use Kampilo\Contracts\ContactRef;
use Kampilo\Contracts\ExecutionContext;

final class ContactDietPanel implements ContactExtensionProvider
{
    public function __construct(private KitchenAccess $access, private ContactDiets $profiles) {}

    public function read(ExecutionContext $context, ContactRef $contact): ContactExtensionResult
    {
        $this->access->organisation($context, KitchenAccess::CONTACT_READ);
        abort_unless($contact->organisationId === $context->organisationId && $contact->kind === 'person', 404);
        $current = $this->profiles->read($context, $contact->id);

        return new ContactExtensionResult([
            'diet' => $current['details'],
            'expiresOn' => $current['expiresOn'],
            'editHref' => $this->access->permitsOrganisation($context, KitchenAccess::CONTACT_WRITE) ? route('kitchen.web.contacts.show', [
                'organisation' => $context->organisationId, 'contact' => $contact->id,
            ], false) : null,
        ]);
    }
}

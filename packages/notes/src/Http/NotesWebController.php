<?php

namespace Kampilo\Notes\Http;

use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;
use Kampilo\Contracts\Authorization;
use Kampilo\Notes\NotesRecords;

final class NotesWebController
{
    use NotesHttp;

    public function retired(Request $request, Authorization $auth): RedirectResponse
    {
        $context = $this->context($request);
        $auth->require($context, NotesRecords::APP, 'notes.records.read');

        return redirect()->route('notes.knowledge', ['organisation' => $context->organisationId]);
    }
}

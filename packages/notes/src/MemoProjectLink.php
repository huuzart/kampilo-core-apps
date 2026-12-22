<?php

namespace Kampilo\Notes;

use Kampilo\Contracts\Authorization;
use Kampilo\Contracts\ExecutionContext;
use Kampilo\Contracts\ProjectPanel;
use Kampilo\Contracts\ProjectRef;

final class MemoProjectLink implements ProjectPanel
{
    public function __construct(private readonly Authorization $authorization) {}

    /** @return array{title:string,href:string,items:list<string>,linkOnly:true}|null */
    public function panel(ExecutionContext $context, ProjectRef $project): ?array
    {
        if ($project->organisationId !== $context->organisationId
            || ! $this->authorization->allows($context, NotesRecords::APP, 'notes.records.read')
            || ! $this->authorization->allows($context, 'kampilo.projects', 'projects.records.read')) {
            return null;
        }

        return [
            'title' => 'Memo openen',
            'href' => '/organisations/'.$context->organisationId.'/notes/knowledge?project='.rawurlencode($project->id),
            'items' => [],
            'linkOnly' => true,
        ];
    }
}

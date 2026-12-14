<?php

namespace Kampilo\Kitchen;

use Kampilo\Contracts\ExecutionContext;
use Kampilo\Contracts\ProjectPanel;
use Kampilo\Contracts\ProjectRef;

final class KitchenProjectPanel implements ProjectPanel
{
    public function __construct(private KitchenAccess $access, private Diners $diners, private KitchenRetention $retention) {}

    public function panel(ExecutionContext $context, ProjectRef $project): ?array
    {
        if (! $this->access->permitsProject($context, $project, KitchenAccess::NAMES)
            || ! $this->access->permitsProject($context, $project, KitchenAccess::PEOPLE)
            || ! $this->access->permitsProject($context, $project, KitchenAccess::TOTALS)
            || $this->retention->projectExpiry($project) <= KitchenRetention::today()) {
            return null;
        }
        $items = [];
        foreach ($this->diners->names($context, $project, 'default') as $record) {
            if ($record['child'] && ($record['wishes'] !== [] || $record['needs'] !== [])) {
                $items[] = (string) $record['name'];
            }
        }

        return [
            'title' => 'Kinderen met speciale nood',
            'items' => array_slice($items, 0, 15),
            'href' => route('kitchen.web.diners.show', ['organisation' => $context->organisationId, 'project' => $project->id,
                ...($project->archived ? ['archive' => '1'] : [])], false),
        ];
    }
}

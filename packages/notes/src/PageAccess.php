<?php

namespace Kampilo\Notes;

use Kampilo\Contracts\Authorization;
use Kampilo\Contracts\ExecutionContext;
use Kampilo\Contracts\GroupDirectory;

final class PageAccess
{
    public function __construct(private Authorization $auth, private GroupDirectory $directory) {}

    public function actor(ExecutionContext $c): array
    {
        $groups = $this->directory->memberships($c, NotesRecords::APP, 'notes.records.read');
        $can = fn ($key) => $this->auth->allows($c, NotesRecords::APP, 'notes.records.'.$key);
        $edit = $can('pages.edit');
        $manage = $edit && $can('pages.manage');

        return [
            'groups' => $groups, 'level' => $manage ? 3 : ($edit ? 2 : 1),
            'create' => $edit && $can('create'), 'publish' => $edit && $can('pages.publish'),
            'archive' => $manage && $can('archive'),
            'options' => $manage ? $this->directory->options($c, NotesRecords::APP, 'notes.records.pages.manage') : [],
        ];
    }

    public static function level(array $layers, array $actor): int
    {
        $level = $actor['level'];
        foreach ($layers as $rules) {
            $matches = array_values(array_intersect_key($rules, array_flip($actor['groups'])));
            if (! $matches || in_array(0, $matches, true)) {
                return 0;
            }
            $level = min($level, max($matches));
        }

        return $level;
    }

    /** Walk root first. An unpublished ancestor hides its entire branch from ordinary readers. */
    public static function inspect(array $tree, ?string $id, array $actor): array
    {
        $path = [];
        while ($id !== null) {
            abort_unless(isset($tree[$id]) && !isset($path[$id]), 404);
            $path[$id] = $tree[$id];
            $id = $tree[$id]->parent;
        }
        $layers = [];
        $live = true;
        $level = $actor['level'];
        foreach (array_reverse($path) as $page) {
            $layers = array_merge($layers, $page->rules);
            $level = self::level($layers, $actor);
            $live = $live && $page->published !== null;
            if (!$live && $level < 2) {
                $level = 0;
                break;
            }
        }

        return [$level, $layers, $live, array_keys($path)];
    }
}

<?php

namespace Kampilo\Notes;

use Illuminate\Support\Facades\DB;
use Kampilo\Contracts\ExecutionContext;
use Kampilo\Contracts\ProjectLinkOptions;
use Symfony\Component\HttpKernel\Exception\HttpExceptionInterface;

final class RevisionProjects
{
    /** Null when Kompas is absent or not readable. The directory enforces tenant and token scopes. */
    public function options(ExecutionContext $context): ?array
    {
        if (!app()->bound(ProjectLinkOptions::class)) {
            return null;
        }
        try {
            $choices = app(ProjectLinkOptions::class)->forLinks($context);
        } catch (HttpExceptionInterface $error) {
            if (!in_array($error->getStatusCode(), [403, 404], true)) {
                throw $error;
            }
            return null;
        }

        return array_column($choices, null, 'id');
    }

    /** An inaccessible direct link blocks fallback without disclosing its project. */
    public function visible(ExecutionContext $context, ?array $options, array $revisions): array
    {
        $links = [];
        if ($options) {
            foreach (array_chunk(array_unique(array_filter($revisions)), 400) as $chunk) {
                $rows = DB::table('notes_revision_projects')->where('organisation_id', $context->organisationId)
                    ->whereIn('revision', $chunk)->get(['page', 'revision', 'project_id']);
                foreach ($rows as $row) {
                    $links[$row->page][$row->revision] = isset($options[$row->project_id]) ? $row->project_id : null;
                }
            }
        }

        return $links;
    }

    /** PageAccess has checked the ancestry. Follow the closest direct link within this revision view. */
    public function resolve(string $page, array $items, array $revisions, array $links): array
    {
        $cursor = $page;
        while ($links && isset($items[$cursor], $revisions[$cursor])) {
            $revision = $revisions[$cursor];
            if (array_key_exists($revision, $links[$cursor] ?? [])) {
                $project = $links[$cursor][$revision];
                return $project === null ? [] : ['projectId' => $project] + ($cursor === $page ? [] : ['projectInherited' => true]);
            }
            $cursor = $items[$cursor]['parent'];
        }

        return [];
    }

    /** Missing fields preserve links, including when a writer cannot see Kompas. */
    public function attach(ExecutionContext $context, object $page, string $revision, array $input): void
    {
        $key = ['organisation_id' => $context->organisationId, 'page' => $page->id];
        $find = static fn (?string $id) => $id === null ? null : DB::table('notes_revision_projects')
            ->where($key)->where('revision', $id)->value('project_id');
        $current = $find($page->draft ?? $page->published);
        $next = $current;
        if ($input['action'] === 'revert') {
            $previous = $find($input['revision']);
            if ($previous !== $current) {
                $options = $this->options($context);
                if (($current === null || isset($options[$current])) &&
                    ($previous === null || (isset($options[$previous]) && !$options[$previous]['archived']))) {
                    $next = $previous;
                }
            }
        } elseif (array_key_exists('projectId', $input)) {
            $options = $this->options($context);
            abort_unless($options !== null && ($current === null || isset($options[$current])), 403);
            $next = $input['projectId'];
            abort_unless($next === null || (is_string($next) && isset($options[$next])
                && ($current === $next || !$options[$next]['archived'])), 422, 'Kies een beschikbaar project.');
        }
        if ($next !== null) {
            DB::table('notes_revision_projects')->insert($key + ['revision' => $revision, 'project_id' => $next]);
        }
    }
}

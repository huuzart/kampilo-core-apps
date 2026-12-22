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

    /** Fetch links only for the already authorised revisions and visible projects. */
    public function visible(ExecutionContext $context, ?array $options, array $revisions): array
    {
        $links = [];
        if ($options) {
            foreach (array_chunk(array_unique(array_filter($revisions)), 400) as $chunk) {
                $rows = DB::table('notes_revision_projects')->where('organisation_id', $context->organisationId)
                    ->whereIn('revision', $chunk)->get(['page', 'revision', 'project_id']);
                foreach ($rows as $row) {
                    if (isset($options[$row->project_id])) {
                        $links[$row->page][$row->revision] = $row->project_id;
                    }
                }
            }
        }

        return $links;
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

<?php

namespace Kampilo\Projects;

use Illuminate\Database\Query\Builder;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;
use Kampilo\Contracts\Authorization;
use Kampilo\Contracts\ContactSelection;
use Kampilo\Contracts\ExecutionContext;
use Kampilo\Contracts\MutationRecorder;
use Kampilo\Contracts\ProjectAppRegistry;
use Kampilo\Contracts\ProjectCrew;
use Kampilo\Contracts\ProjectRef;
use stdClass;

final class Crew implements ProjectCrew
{
    public function __construct(
        private CrewAccess $access,
        private Authorization $authorization,
        private CrewImport $import,
        private ContactSelection $contacts,
        private ProjectAppRegistry $registry,
        private MutationRecorder $audit,
    ) {}

    public function participants(ExecutionContext $context, ProjectRef $project, string $appId): array
    {
        abort_unless($project->organisationId === $context->organisationId && $this->registry->get($appId)?->crew !== null, 404);
        if (! DB::table('project_apps')->where('organisation_id', $context->organisationId)->where('project_id', $project->id)
            ->where('app_id', $appId)->where('enabled', true)->exists()) {
            return [];
        }
        $rows = $this->rows($context, $project->id)->whereNull('archived_at')
            ->whereIn('public_id', $this->appRows($context, $project->id)->where('app_id', $appId)->where('enabled', true)->select('participant_id'))
            ->orderBy('public_id')->get();
        $people = $this->contacts->people($context, $rows->pluck('contact_id')->values()->all());
        $participants = [];
        foreach ($rows as $row) {
            if (isset($people[$row->contact_id])) {
                $participants[] = ['id' => $row->public_id, 'contactId' => $row->contact_id, 'startsOn' => $row->starts_on, 'endsOn' => $row->ends_on];
            }
        }

        return $participants;
    }

    /** @param array{search?:?string,app?:?string,participation?:?string,date?:?string,after?:?string,archived?:?bool} $filter
     * @return array<string,mixed>
     */
    public function listing(ExecutionContext $context, ProjectRef $project, string $source, array $filter): array
    {
        $apps = $this->access->apps($context, $project);
        $active = $filter['app'] ?? $this->access->appId($source);
        abort_if($active !== null && ! isset($apps[$active]), 403);
        abort_if(isset($filter['participation']) && $filter['participation'] !== 'all' && $active === null, 422);
        $base = $this->rows($context, $project->id);
        $current = (clone $base)->whereNull('archived_at');
        $total = (clone $current)->count();
        $selected = $active === null ? null : $this->appRows($context, $project->id)->where('app_id', $active)->where('enabled', true)->select('participant_id');
        $appTotal = $selected === null ? null : (clone $current)->whereIn('public_id', clone $selected)->count();
        $plannedTotal = null;
        $rows = ($filter['archived'] ?? false) ? $base->whereNotNull('archived_at') : $current;
        if ($selected !== null && ($filter['participation'] ?? null) === 'in') {
            $rows->whereIn('public_id', $selected);
        } elseif ($selected !== null && ($filter['participation'] ?? null) === 'out') {
            $rows->whereNotIn('public_id', $selected);
        }
        if (isset($filter['date'])) {
            abort_if(($project->startsOn !== null && $filter['date'] < $project->startsOn)
                || ($project->endsOn !== null && $filter['date'] > $project->endsOn), 422, 'crew_invalid_date');
            $planned = static fn (Builder $q) => $q
                ->where(fn (Builder $q) => $q->whereNull('starts_on')->orWhere('starts_on', '<=', $filter['date']))
                ->where(fn (Builder $q) => $q->whereNull('ends_on')->orWhere('ends_on', '>=', $filter['date']));
            if (! ($filter['archived'] ?? false)) {
                $plannedTotal = $planned($this->rows($context, $project->id)->whereNull('archived_at'))->count();
            }
            $planned($rows);
        }
        if (isset($filter['after'])) {
            $rows->where('public_id', '>', $filter['after']);
        }
        $search = mb_strtolower($filter['search'] ?? '');
        $items = [];
        $after = null;
        $canProject = $this->access->permits(fn () => $this->access->projectManage($context, $project));
        $add = $this->access->permits(fn () => $this->access->open($context, $project->id, $source, true));
        $rows->chunkById(100, function ($chunk) use ($context, $search, &$items): bool {
            $people = $this->contacts->people($context, $chunk->pluck('contact_id')->values()->all());
            foreach ($chunk as $row) {
                $person = $people[$row->contact_id] ?? null;
                if ($search !== '' && ($person === null || ! str_contains(mb_strtolower($person->label()), $search))) {
                    continue;
                }
                $items[] = ['id' => $row->public_id, 'contactId' => $row->contact_id,
                    'name' => $person?->label() ?? 'Contact niet meer beschikbaar', 'available' => $person !== null,
                    'startsOn' => $row->starts_on, 'endsOn' => $row->ends_on,
                    'archived' => $row->archived_at !== null, 'version' => (int) $row->version];
                if (count($items) === 26) {
                    return false;
                }
            }

            return true;
        }, 'public_id');
        if (count($items) > 25) {
            array_pop($items);
            $after = $items[24]['id'];
        }
        $participation = $apps === [] ? collect() : $this->appRows($context, $project->id)
            ->whereIn('participant_id', array_column($items, 'id'))->where('enabled', true)->whereIn('app_id', array_keys($apps))
            ->get(['participant_id', 'app_id'])->groupBy('participant_id');
        foreach ($items as &$item) {
            $item['apps'] = $participation->get($item['id'], collect())->pluck('app_id')->values()->all();
        }
        unset($item);

        return ['items' => $items, 'next' => $after, 'total' => $total, 'plannedTotal' => $plannedTotal, 'appTotal' => $appTotal,
            'activeApp' => $active, 'apps' => array_values($apps), 'canAdd' => $add && ($source === CrewAccess::KOMPAS || ($apps[$this->access->appId($source)]['change'] ?? false)),
            'canProject' => $canProject];
    }

    /** @param list<string> $contacts
     * @param list<string> $apps
     * @param list<array{contactId?:?string,name?:?string,line?:int}>|null $rows
     */
    public function add(ExecutionContext $context, string $id, string $source, array $contacts, array $apps, ?array $rows = null): int
    {
        return DB::transaction(function () use ($context, $id, $source, $contacts, $apps, $rows): int {
            $this->lock($context, $id);
            $project = $this->access->open($context, $id, $source, true);
            $this->authorization->require($context, 'core', 'core.contacts.lookup');
            $this->checkAppSelection($context, $project, $source, $apps);
            if ($rows !== null) {
                // Compare every source row, including duplicates, before deduplicating the write.
                $checked = $this->import->resolve($context, $rows);
                if (array_column($checked, 'contactId') !== $contacts || in_array('conflict', array_column($checked, 'status'), true)) {
                    throw ValidationException::withMessages(['rows' => 'De selectie stemt niet meer overeen met Connect. Controleer de namen opnieuw.']);
                }
            }
            $contacts = array_values(array_unique($contacts));
            if ($rows === null) {
                $refs = $this->contacts->people($context, $contacts);
                abort_unless(count($refs) === count($contacts), 422, 'crew_contact_unavailable');
            }
            $existing = $this->rows($context, $id)->whereIn('contact_id', $contacts)->pluck('contact_id')->all();
            $new = array_diff($contacts, $existing);
            foreach ($new as $contact) {
                $participant = (string) Str::uuid7();
                $now = now();
                $this->rows($context, $id)->insert(['public_id' => $participant, 'organisation_id' => $context->organisationId,
                    'project_id' => $id, 'contact_id' => $contact, 'created_at' => $now, 'updated_at' => $now]);
                foreach ($apps as $app) {
                    $this->setApp($context, $id, $participant, $app, true);
                }
                $this->audit->record($context, 'projects.crew.added', $participant, 1, ['contact_id', 'apps']);
            }

            return count($new);
        }, 3);
    }

    /** @param list<string> $apps */
    public function checkAppSelection(ExecutionContext $context, ProjectRef $project, string $source, array $apps): void
    {
        $active = $this->access->appId($source);
        abort_if($active !== null && ! in_array($active, $apps, true), 422, 'crew_source_app_required');
        foreach ($apps as $app) {
            $this->access->change($context, $project, $app);
        }
    }

    /** @param list<array{id:string,version:int}> $items */
    public function participation(ExecutionContext $context, string $projectId, string $source, string $app, bool $enabled, array $items): void
    {
        DB::transaction(function () use ($context, $projectId, $source, $app, $enabled, $items): void {
            $this->lock($context, $projectId);
            $project = $this->access->open($context, $projectId, $source);
            $this->access->change($context, $project, $app);
            foreach ($items as $item) {
                $row = $this->versioned($context, $projectId, $item['id'], $item['version']);
                abort_if($row->archived_at !== null, 409, 'crew_participant_archived');
                $query = $this->appRows($context, $projectId)->where('participant_id', $item['id'])->where('app_id', $app);
                if ((bool) $query->value('enabled') === $enabled) {
                    continue;
                }
                if ($enabled) {
                    abort_unless(isset($this->contacts->people($context, [$row->contact_id])[$row->contact_id]), 422, 'crew_contact_unavailable');
                }
                $this->setApp($context, $projectId, $item['id'], $app, $enabled);
                $this->update($context, $projectId, $row, [], 'app_participation', ['apps']);
            }
        }, 3);
    }

    public function archive(ExecutionContext $context, string $id, string $source, string $participant, int $version, bool $archive): void
    {
        DB::transaction(function () use ($context, $id, $source, $participant, $version, $archive): void {
            $this->lock($context, $id);
            $project = $this->access->open($context, $id, $source);
            $this->access->projectManage($context, $project);
            $row = $this->versioned($context, $id, $participant, $version);
            if (($row->archived_at !== null) === $archive) {
                return;
            }
            if (! $archive) {
                CrewPeriods::check($project, $row->starts_on, $row->ends_on);
                abort_unless(isset($this->contacts->people($context, [$row->contact_id])[$row->contact_id]), 422, 'crew_contact_unavailable');
            }
            $this->update($context, $id, $row, ['archived_at' => $archive ? now() : null], $archive ? 'archived' : 'restored', ['archived_at']);
        }, 3);
    }

    public function period(ExecutionContext $context, string $id, string $source, string $participant, int $version, ?string $start, ?string $end): void
    {
        DB::transaction(function () use ($context, $id, $source, $participant, $version, $start, $end): void {
            $this->lock($context, $id);
            $project = $this->access->open($context, $id, $source);
            $this->access->projectManage($context, $project);
            $row = $this->versioned($context, $id, $participant, $version);
            abort_if($row->archived_at !== null, 409, 'crew_participant_archived');
            CrewPeriods::check($project, $start, $end);
            $this->update($context, $id, $row, ['starts_on' => $start, 'ends_on' => $end], 'period_changed', ['starts_on', 'ends_on']);
        }, 3);
    }

    public function rows(ExecutionContext $context, string $project): Builder
    {
        return DB::table('project_crew')->where('organisation_id', $context->organisationId)->where('project_id', $project);
    }

    private function appRows(ExecutionContext $context, string $project): Builder
    {
        return DB::table('project_crew_apps')->where('organisation_id', $context->organisationId)->where('project_id', $project);
    }

    private function lock(ExecutionContext $context, string $project): void
    {
        abort_if(DB::table('organisations')->where('id', $context->organisationId)->where('status', 'active')->lockForUpdate()->first() === null, 404);
        abort_if(DB::table('projects')->where('organisation_id', $context->organisationId)->where('public_id', $project)->lockForUpdate()->first() === null, 404);
    }

    private function versioned(ExecutionContext $context, string $project, string $id, int $version): stdClass
    {
        $row = $this->rows($context, $project)->where('public_id', $id)->first();
        abort_if($row === null, 404);
        abort_unless((int) $row->version === $version, 409, 'crew_version_conflict');

        return $row;
    }

    /** @param array<string,mixed> $values
     * @param list<string> $fields
     */
    private function update(ExecutionContext $context, string $project, stdClass $row, array $values, string $event, array $fields): void
    {
        $version = (int) $row->version + 1;
        $this->rows($context, $project)->where('public_id', $row->public_id)->update($values + ['version' => $version, 'updated_at' => now()]);
        $this->audit->record($context, 'projects.crew.'.$event, $row->public_id, $version, $fields);
    }

    private function setApp(ExecutionContext $context, string $project, string $id, string $app, bool $enabled): void
    {
        DB::table('project_crew_apps')->upsert([['organisation_id' => $context->organisationId, 'project_id' => $project,
            'participant_id' => $id, 'app_id' => $app, 'enabled' => $enabled, 'created_at' => now(), 'updated_at' => now()]],
            ['organisation_id', 'project_id', 'participant_id', 'app_id'], ['enabled', 'updated_at']);
    }
}

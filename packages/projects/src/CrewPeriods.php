<?php

namespace Kampilo\Projects;

use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;
use Kampilo\Contracts\Authorization;
use Kampilo\Contracts\ContactSelection;
use Kampilo\Contracts\ExecutionContext;
use Kampilo\Contracts\ProjectRef;

final class CrewPeriods
{
    public function __construct(private Authorization $authorization, private ContactSelection $contacts) {}

    /** A null endpoint follows the corresponding project date. Fixed dates never move. */
    private static function conflict(?string $from, ?string $until, ?string $start, ?string $end): ?string
    {
        $effectiveStart = $start ?? $from;
        $effectiveEnd = $end ?? $until;
        if ($from !== null && ($effectiveStart < $from || ($effectiveEnd !== null && $effectiveEnd < $from))) {
            return 'starts_on';
        }
        if ($until !== null && ($effectiveEnd > $until || ($effectiveStart !== null && $effectiveStart > $until))) {
            return 'ends_on';
        }

        return $effectiveStart !== null && $effectiveEnd !== null && $effectiveStart > $effectiveEnd ? 'ends_on' : null;
    }

    public static function check(ProjectRef $project, ?string $start, ?string $end): void
    {
        if ($start !== null && $end !== null && $start > $end) {
            throw ValidationException::withMessages(['endsOn' => 'De einddatum moet op of na de startdatum liggen.']);
        }
        $conflict = self::conflict($project->startsOn, $project->endsOn, $start, $end);
        if ($conflict !== null) {
            throw ValidationException::withMessages([
                ($conflict === 'starts_on' ? 'startsOn' : 'endsOn') => 'De deelname valt buiten de projectperiode. Controleer de begin- en einddatum.',
            ]);
        }
    }

    /** @return array<string,string> */
    public function conflicts(ExecutionContext $context, string $project, string $from, string $until): array
    {
        $issues = [];
        $rows = DB::table('project_crew')->where('organisation_id', $context->organisationId)
            ->where('project_id', $project)->whereNull('archived_at')
            ->where(fn ($query) => $query->whereNotNull('starts_on')->orWhereNotNull('ends_on'))
            ->select(['public_id', 'contact_id', 'starts_on', 'ends_on'])->lazyById(250, 'public_id');
        foreach ($rows as $row) {
            $field = self::conflict($from, $until, $row->starts_on, $row->ends_on);
            if ($field !== null && count($issues[$field] ?? []) < 6) {
                $issues[$field][] = $row;
            }
        }
        if ($issues === []) {
            return [];
        }
        if (! $this->authorization->allows($context, ProjectRecords::APP, CrewAccess::READ)) {
            return array_fill_keys(array_keys($issues), 'Deze datums zijn niet mogelijk. Behoud de projectperiode of neem contact op met een Crew-beheerder.');
        }

        $errors = [];
        foreach ($issues as $field => $examples) {
            $people = $this->contacts->people($context, array_column($examples, 'contact_id'));
            $labels = [];
            foreach (array_slice($examples, 0, 5) as $row) {
                $label = isset($people[$row->contact_id]) ? $people[$row->contact_id]->label() : 'Niet-beschikbaar contact';
                $labels[] = $label.' ('.($row->starts_on ?? 'projectstart').' t/m '.($row->ends_on ?? 'projecteinde').')';
            }
            $errors[$field] = 'Buiten de nieuwe projectperiode vallen '.implode(', ', $labels).(count($examples) > 5 ? ' en andere deelnemers.' : '.');
        }

        return $errors;
    }
}

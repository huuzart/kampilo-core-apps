<?php

namespace Kampilo\Kitchen;

use Carbon\CarbonImmutable;
use Illuminate\Database\Query\Builder;
use Illuminate\Support\Facades\DB;
use Kampilo\Contracts\ProjectDatesChanged;
use Kampilo\Contracts\ProjectRef;

final class KitchenRetention
{
    public static function today(): string
    {
        return CarbonImmutable::today('Europe/Brussels')->toDateString();
    }

    public static function expiresAfter(string $date): string
    {
        return CarbonImmutable::parse($date, 'Europe/Brussels')->addYearsNoOverflow(2)->toDateString();
    }

    public static function warningCeiling(): string
    {
        return CarbonImmutable::today('Europe/Brussels')->addDays(30)->toDateString();
    }

    public function projectExpiry(ProjectRef $project): string
    {
        abort_unless($project->endsOn !== null, 409);

        $stored = $this->projects($project->organisationId)->where('project_id', $project->id)->value('expires_on');

        return is_string($stored) ? $stored : self::expiresAfter($project->endsOn);
    }

    public function capture(ProjectRef $project): string
    {
        $expiry = $this->projectExpiry($project);
        abort_unless($expiry > self::today(), 409, 'kitchen_retention_expired');
        $this->projects($project->organisationId)->insertOrIgnore(['organisation_id' => $project->organisationId, 'project_id' => $project->id, 'expires_on' => $expiry]);

        return $expiry;
    }

    public function projectDatesChanged(ProjectDatesChanged $event): void
    {
        $expiry = self::expiresAfter($event->endsOn);
        $changed = $this->projects($event->organisationId)->where('project_id', $event->projectId)->whereNull('renewed_on')
            ->where('expires_on', '>', self::today())->update(['expires_on' => $expiry]);
        if ($changed > 0) {
            $this->reDatePeople($event->organisationId, $event->projectId, $expiry);
        }
    }

    public function renewProject(ProjectRef $project, string $expected): void
    {
        $today = self::today();
        $expiry = self::expiresAfter($today);
        $updated = $this->due($project->organisationId, 'project')->where('project_id', $project->id)
            ->where('expires_on', $expected)->update(['expires_on' => $expiry, 'renewed_on' => $today]);
        abort_unless($updated === 1, 409, 'kitchen_retention_due_changed');
        $this->reDatePeople($project->organisationId, $project->id, $expiry);
    }

    public function renewContact(string $organisation, string $contact, string $expected): void
    {
        $updated = $this->due($organisation, 'contact')->where('contact_id', $contact)
            ->where('expires_on', $expected)->update(['expires_on' => self::expiresAfter(self::today())]);
        abort_unless($updated === 1, 409, 'kitchen_retention_due_changed');
    }

    public function due(string $organisation, string $kind): Builder
    {
        $rows = $kind === 'project' ? $this->projects($organisation)
            : DB::table('kitchen_contact_diets')->where('organisation_id', $organisation);
        if ($kind === 'project') {
            $rows->where(fn (Builder $projects) => $projects
                ->whereExists(fn (Builder $eaters) => $eaters->from('kitchen_eaters')
                    ->whereColumn('kitchen_eaters.organisation_id', 'kitchen_project_retention.organisation_id')
                    ->whereColumn('kitchen_eaters.project_id', 'kitchen_project_retention.project_id')
                    ->where('kitchen_eaters.expires_on', '>', self::today()))
                ->orWhereExists(fn (Builder $preferences) => $preferences->from('kitchen_crew_preferences')
                    ->whereColumn('kitchen_crew_preferences.organisation_id', 'kitchen_project_retention.organisation_id')
                    ->whereColumn('kitchen_crew_preferences.project_id', 'kitchen_project_retention.project_id')
                    ->whereNotNull('kitchen_crew_preferences.category')
                    ->where('kitchen_crew_preferences.expires_on', '>', self::today()))
                ->orWhereExists(fn (Builder $plans) => $plans->from('kitchen_service_plans')
                    ->whereColumn('kitchen_service_plans.organisation_id', 'kitchen_project_retention.organisation_id')
                    ->whereColumn('kitchen_service_plans.project_id', 'kitchen_project_retention.project_id')
                    ->where('kitchen_service_plans.expires_on', '>', self::today())));
        }

        return $rows->where('expires_on', '>', self::today())->where('expires_on', '<=', self::warningCeiling());
    }

    private function reDatePeople(string $organisation, string $project, string $expiry): void
    {
        foreach (['kitchen_eaters', 'kitchen_crew_preferences', 'kitchen_service_plans'] as $table) {
            DB::table($table)->where('organisation_id', $organisation)->where('project_id', $project)
                ->where('expires_on', '>', self::today())->update(['expires_on' => $expiry]);
        }
    }

    private function projects(string $organisation): Builder
    {
        return DB::table('kitchen_project_retention')->where('organisation_id', $organisation);
    }

    /** Bounded expiry-only maintenance. No tenant IDs or user data are accepted or emitted. */
    public function purge(): int
    {
        $today = self::today();
        $contact = DB::table('kitchen_contact_diets')->where('expires_on', '<=', $today)->orderBy('expires_on')->limit(1000)->delete();
        $eaters = DB::table('kitchen_eaters')->where('expires_on', '<=', $today)->orderBy('expires_on')->limit(1000)->delete();

        $preferences = DB::table('kitchen_crew_preferences')->where('expires_on', '<=', $today)->orderBy('expires_on')->limit(1000)->delete();

        $plans = DB::table('kitchen_service_plans')->where('expires_on', '<=', $today)->orderBy('expires_on')->limit(1000)->delete();

        return $contact + $eaters + $preferences + $plans;
    }
}

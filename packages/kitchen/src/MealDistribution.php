<?php

namespace Kampilo\Kitchen;

use Illuminate\Database\Query\Builder;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;
use Kampilo\Contracts\ExecutionContext;
use Kampilo\Contracts\MutationRecorder;
use Kampilo\Contracts\ProjectRef;
use stdClass;

/**
 * One checked allocation per meal. Only opaque, meal-specific keys and planned
 * dish IDs are persisted. Names and dietary details always come from the roster.
 *
 * @phpstan-import-type ServingCounts from Diners
 * @phpstan-import-type ServicePerson from CrewMeals
 */
final class MealDistribution
{
    public function __construct(
        private Diners $diners,
        private KitchenRetention $retention,
        private MutationRecorder $audit,
    ) {}

    private function plans(ExecutionContext $context, ProjectRef $project): Builder
    {
        return DB::table('kitchen_service_plans')->where('organisation_id', $context->organisationId)
            ->where('project_id', $project->id)->where('expires_on', '>', KitchenRetention::today());
    }

    private static function signature(mixed $value): string
    {
        return hash_hmac('sha256', json_encode($value, JSON_THROW_ON_ERROR), (string) config('app.key'));
    }

    /**
     * @param  ServingCounts  $counts
     * @param  iterable<stdClass>  $rows
     * @param  list<ServicePerson>  $profiles
     * @return array{people:list<array<string,mixed>>,stamp:string}
     */
    private function snapshot(ExecutionContext $context, ProjectRef $project, string $meal, array $counts, iterable $rows, array $profiles): array
    {
        $scope = [$context->organisationId, $project->id, $meal];
        $people = [];
        foreach ($profiles as $person) {
            $person['key'] = self::signature([$scope, $person['contactId']]);
            unset($person['contactId']);
            $people[] = $person;
        }
        usort($people, static fn (array $a, array $b): int => [$a['name'], $a['key']] <=> [$b['name'], $b['key']]);
        $versions = [];
        foreach ($rows as $row) {
            $versions[$row->id] = [(int) $row->version, (int) $row->current_recipe_version];
        }
        ksort($versions);

        return ['people' => $people, 'stamp' => self::signature([$scope, $counts, $versions, $people])];
    }

    /**
     * Bulk read for menu, print and shopping. Never expose personal assignments.
     *
     * @param  array<string,ServingCounts>  $counts
     * @param  callable(list<string>):iterable<stdClass>  $planning
     * @return array<string,array<string,int>|null>
     */
    public function portions(ExecutionContext $context, ProjectRef $project, array $counts, callable $planning): array
    {
        if ($counts === []) {
            return [];
        }
        $keys = array_keys($counts);
        $saved = $this->plans($context, $project)->whereBetween('meal', [min($keys), max($keys)])->get()->keyBy('meal')->all();
        $saved = array_intersect_key($saved, $counts);
        if ($saved === []) {
            return [];
        }
        $rows = [];
        foreach ($planning(array_keys($saved)) as $row) {
            $rows[$row->meal][] = $row;
        }
        $profiles = $this->diners->servicePeopleFor($context, $project, array_keys($saved));
        $result = [];
        foreach ($saved as $meal => $record) {
            if ($counts[$meal]['expired']) {
                continue;
            }
            $plan = DietDetails::reveal($record->sealed);
            $snapshot = $this->snapshot($context, $project, $meal, $counts[$meal], $rows[$meal] ?? [], $profiles[$meal]);
            $result[$meal] = hash_equals($plan['stamp'], $snapshot['stamp']) ? $plan['portions'] : null;
        }

        return $result;
    }

    /**
     * A literal mention is a warning, never a certification of suitability.
     *
     * @param  list<array<string,mixed>>  $needs
     * @param  list<array<string,mixed>>  $dishes
     * @return array<string,list<string>>
     */
    private static function conflicts(array $needs, array $dishes): array
    {
        $matches = [];
        foreach ($dishes as $dish) {
            $text = implode(' | ', [$dish['name'], ...array_column($dish['ingredients'], 'name')]);
            foreach ($needs as $need) {
                $word = match ($need['substance']) {
                    'peanuts' => '(?:pinda|aardnoot|aardnoten)',
                    'milk' => '(?:(?:koe|geiten|schapen|volle|halfvolle)?)melk',
                    'gluten-grains' => 'gluten',
                    'eggs' => 'ei(?:eren|wit|geel)?\b',
                    'celery' => 'selder',
                    default => preg_quote($need['name'], '~'),
                };
                if ($word !== '' && preg_match('~(?<!zonder )(?<!geen )(?<![\p{L}])(?:'.$word.')(?![ -]?vrij)~iu', $text) === 1) {
                    $matches[$dish['id']][] = $need['name'];
                }
            }
        }

        return $matches;
    }

    /**
     * Only called with verified personal reporting rights.
     *
     * @param  ServingCounts  $counts
     * @param  iterable<stdClass>  $rows
     * @param  list<array<string,mixed>>  $dishes
     * @return array<string,mixed>
     */
    public function details(ExecutionContext $context, ProjectRef $project, string $meal, array $counts, iterable $rows, array $dishes): array
    {
        $snapshot = $this->snapshot($context, $project, $meal, $counts, $rows, $this->diners->servicePeople($context, $project, $meal));
        $row = $this->plans($context, $project)->where('meal', $meal)->first();
        $plan = $row === null ? null : DietDetails::reveal($row->sealed);
        $confirmed = $plan !== null && hash_equals($plan['stamp'], $snapshot['stamp']);
        foreach ($snapshot['people'] as $i => $person) {
            $snapshot['people'][$i]['conflicts'] = self::conflicts($person['needs'], $dishes);
        }

        return $snapshot + [
            'version' => (int) ($row->version ?? 0), 'confirmed' => $confirmed, 'stale' => $plan !== null && ! $confirmed,
            'assignments' => $confirmed ? $plan['assignments'] : [], 'ordinary' => $confirmed ? $plan['ordinary'] : null,
        ];
    }

    /**
     * Caller holds the organisation lock and has refreshed permissions and the meal.
     *
     * @param  array<string,mixed>  $current
     * @param  array<string,mixed>  $input
     */
    public function save(ExecutionContext $context, ProjectRef $project, string $meal, array $current, array $input): void
    {
        abort_unless($current['canSave'] && $current['people'] !== null, 403);
        abort_unless((int) $input['version'] === $current['version'] && hash_equals($current['stamp'], $input['stamp']), 409, 'kitchen_version_conflict');
        $dishes = $current['sheet']['dishes'];
        $mains = array_filter($dishes, static fn (array $dish): bool => $dish['course'] === 'main');
        if ($mains === []) {
            $mains = array_filter($dishes, static fn (array $dish): bool => $dish['course'] === null);
        }
        $byId = array_column($mains, null, 'id');
        $portions = array_fill_keys(array_keys($byId), 0);
        $pending = array_column($current['people'], null, 'key');
        $remaining = $current['sheet']['total'] - count($current['people']);
        if ($current['sheet']['total'] === null || $remaining < 0 || count($pending) !== count($current['people'])
            || $remaining > $current['sheet']['groups']['ordinary'] || $byId === []
            || ($current['people'] === [] && ! $current['stale'] && ! $current['confirmed'] && ! $current['sheet']['review'])
            || array_any($current['people'], static fn (array $person): bool => $person['changed'])) {
            throw ValidationException::withMessages(['assignments' => 'Controleer eerst de eters en de hoofdgerechten.']);
        }
        $ordinary = $input['ordinary'];
        if ($remaining > 0) {
            if (! isset($byId[$ordinary]) || ! in_array($byId[$ordinary]['group'], [null, 'ordinary'], true)) {
                throw ValidationException::withMessages(['ordinary' => 'Kies een hoofdgerecht voor de overige eters.']);
            }
            $portions[$ordinary] = $remaining;
        } elseif ($ordinary !== null) {
            throw ValidationException::withMessages(['ordinary' => 'Alle eters zijn individueel ingedeeld.']);
        }
        foreach ($input['assignments'] as $choice) {
            $key = $choice['key'];
            $dish = $choice['dish'];
            if (! isset($pending[$key], $byId[$dish]) || isset($pending[$key]['conflicts'][$dish])) {
                throw ValidationException::withMessages(['assignments' => 'Controleer elke persoon, het gekozen gerecht en de vermelde stoffen.']);
            }
            $portions[$dish]++;
            unset($pending[$key]);
        }
        if ($pending !== []) {
            throw ValidationException::withMessages(['assignments' => 'Kies voor elke persoon één hoofdgerecht.']);
        }
        foreach ($byId as $id => $dish) {
            if ($dish['fixed'] !== null && $dish['fixed'] !== $portions[$id]) {
                throw ValidationException::withMessages(['assignments' => 'Pas eerst de vaste porties in Menu aan.']);
            }
        }
        $version = $current['version'] + 1;
        $sealed = DietDetails::seal(['stamp' => $current['stamp'], 'portions' => $portions,
            'assignments' => $input['assignments'], 'ordinary' => $ordinary]);
        DB::table('kitchen_service_plans')->updateOrInsert([
            'organisation_id' => $context->organisationId, 'project_id' => $project->id, 'meal' => $meal,
        ], ['version' => $version, 'sealed' => $sealed, 'expires_on' => $this->retention->capture($project)]);
        $this->audit->record($context, 'kitchen.menu.service_saved', $project->id, $version, ['meal_distribution']);
    }
}

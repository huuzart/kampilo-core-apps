<?php

namespace Kampilo\Kitchen;

use DateTimeImmutable;
use Illuminate\Database\Query\Builder;
use Illuminate\Database\Query\JoinClause;
use Illuminate\Support\Facades\DB;
use Kampilo\Contracts\ExecutionContext;
use Kampilo\Contracts\MutationRecorder;
use Kampilo\Contracts\ProjectRef;
use stdClass;

/** @phpstan-import-type ServingCounts from Diners */
final class MenuPlan
{
    public const GROUPS = ['ordinary' => 'Gewoon', 'vegi' => 'Vegi', 'needs' => 'Intoleranties'];

    public const COURSES = ['starter' => 'Voorgerecht', 'main' => 'Hoofdgerecht', 'dessert' => 'Nagerecht', 'other' => 'Andere gang'];

    public function __construct(
        private KitchenAccess $access,
        private Cookbook $cookbook,
        private Diners $diners,
        private MutationRecorder $audit,
    ) {}

    /** @return array<string,mixed> */
    public function sheet(ExecutionContext $context, ProjectRef $project, string $meal): array
    {
        return DB::transaction(function () use ($context, $project, $meal): array {
            $counts = $this->diners->servings($context, $project, $meal);
            $dishes = [];
            foreach ($this->planning($context, $project->id)->where('meal', $meal)->get() as $row) {
                $recipe = $this->cookbook->version($context, $row->recipe_id, (int) $row->recipe_version);
                $card = $this->card($row, $counts, $recipe['name'], $recipe['baseServings']);
                $portions = $card['portions'];
                $dishes[] = $card + [
                    'preparation' => $recipe['preparation'], 'preparationRichText' => $recipe['preparationRichText'],
                    'equipment' => $recipe['equipment'],
                    'ingredients' => array_map(static fn (array $ingredient): array => [
                        'id' => $ingredient['id'], 'name' => $ingredient['name'], 'unit' => $ingredient['unit'],
                        'baseQuantity' => (float) $ingredient['amount'],
                        'quantity' => $portions === null ? null : self::scale($ingredient['amount'], $portions, $recipe['baseServings']),
                    ], $recipe['ingredients']),
                ];
            }

            return ['total' => $counts['total'], 'children' => $counts['children'], 'dishes' => $dishes,
                'groups' => array_intersect_key($counts, self::GROUPS)];
        });
    }

    /** @return list<array<string,mixed>> */
    public function overview(ExecutionContext $context, ProjectRef $project, string $first, string $last): array
    {
        return DB::transaction(function () use ($context, $project, $first, $last): array {
            $days = [];
            $meals = [];
            $end = new DateTimeImmutable($last);
            for ($day = new DateTimeImmutable($first); $day <= $end; $day = $day->modify('+1 day')) {
                $date = $day->format('Y-m-d');
                $days[] = $date;
                foreach (array_keys(Meal::DAY_TIMES) as $time) {
                    $meals[] = $date.':'.$time;
                }
            }
            $counts = $this->diners->servingsFor($context, $project, $meals);
            $plans = $this->planning($context, $project->id)
                ->whereBetween('meal', [$first.':', $last.':z'])
                ->join('kitchen_recipe_versions as rv', fn (JoinClause $join) => $join
                    ->on('rv.organisation_id', '=', 'kitchen_planned_dishes.organisation_id')
                    ->on('rv.recipe_id', '=', 'kitchen_planned_dishes.recipe_id')
                    ->on('rv.version', '=', 'kitchen_planned_dishes.recipe_version'))
                ->get(['kitchen_planned_dishes.*', 'rv.name', 'rv.base_servings'])->groupBy('meal');
            $result = [];
            foreach ($days as $date) {
                $moments = [];
                foreach (array_keys(Meal::DAY_TIMES) as $time) {
                    $meal = $date.':'.$time;
                    $servings = $counts[$meal];
                    $cards = [];
                    foreach ($plans->get($meal, []) as $row) {
                        $cards[] = $this->card($row, $servings, (string) $row->name, (int) $row->base_servings);
                    }
                    $moments[] = [
                        'time' => $time, 'total' => $servings['total'], 'children' => $servings['children'],
                        'groups' => array_intersect_key($servings, self::GROUPS),
                        'dishes' => $cards, 'advice' => $this->advice($cards, $servings),
                    ];
                }
                $result[] = ['date' => $date, 'moments' => $moments];
            }

            return $result;
        });
    }

    /**
     * @param  ServingCounts  $counts
     * @return array{id:string,version:int,recipeId:string,recipeVersion:int,name:string,baseServings:int,portions:?int,fixed:?int,group:?string,course:?string,position:?int}
     */
    private function card(stdClass $row, array $counts, string $name, int $base): array
    {
        $fixed = $row->fixed_servings === null ? null : (int) $row->fixed_servings;
        $group = $row->portion_group === null ? null : (string) $row->portion_group;
        $groupCount = match ($group) {
            'ordinary' => $counts['ordinary'],
            'vegi' => $counts['vegi'],
            'needs' => $counts['needs'],
            default => $counts['total'],
        };
        $portions = $fixed ?? ($counts['expired'] ? null : $groupCount);

        return [
            'id' => (string) $row->id, 'version' => (int) $row->version, 'recipeId' => (string) $row->recipe_id,
            'recipeVersion' => (int) $row->recipe_version, 'name' => $name, 'baseServings' => $base,
            'portions' => $portions, 'fixed' => $fixed, 'group' => $group, 'course' => $row->course === null ? null : (string) $row->course,
            'position' => $row->position === null ? null : (int) $row->position,
        ];
    }

    /**
     * @param  list<array{group:?string,course:?string,fixed:?int}>  $dishes
     * @param  ServingCounts  $counts
     * @return list<string>
     */
    private function advice(array $dishes, array $counts): array
    {
        if ($dishes === [] || $counts['total'] === null) {
            return [];
        }
        $messages = [];
        $main = array_filter($dishes, static fn (array $dish): bool => $dish['course'] === 'main');
        $automatic = array_filter($main, static fn (array $dish): bool => $dish['fixed'] === null);
        $groups = array_column($automatic, 'group');
        if ($main !== [] && ! in_array(null, $groups, true)) {
            $uncertain = $counts['source'] === 'legacy' || count($automatic) !== count($main)
                || array_any($dishes, static fn (array $dish): bool => $dish['course'] === null)
                || ($counts['undecided'] ?? 0) > 0;
            if ($uncertain) {
                $messages[] = 'Verdeling nakijken.';
            } else {
                foreach (['ordinary' => 'gewone eters', 'vegi' => 'vegi-eters'] as $group => $label) {
                    if ($counts[$group] > 0 && ! in_array($group, $groups, true)) {
                        $messages[] = 'Voor '.$counts[$group].' '.$label.' is nog geen hoofdgerecht gekozen.';
                    }
                }
            }
        } elseif ($main === [] && array_any($dishes, static fn (array $dish): bool => $dish['course'] === null || $dish['fixed'] !== null)) {
            $messages[] = 'Verdeling nakijken.';
        }
        if ($counts['needs'] > 0) {
            $messages[] = 'Kijk de individuele allergieën en intoleranties na.';
        }

        return $messages;
    }

    /** @param array{date:string,time:string,recipe:string,recipeVersion:int,fixed:?int,version:int,group?:?string,course?:?string} $input */
    public function save(ExecutionContext $context, string $id, string $dish, array $input): void
    {
        DB::transaction(function () use ($context, $id, $dish, $input): void {
            DietDetails::lock($context);
            $project = $this->access->project($context, $id, KitchenAccess::PLAN);
            $this->access->project($context, $id, KitchenAccess::MENU);
            $this->access->project($context, $id, KitchenAccess::TOTALS);
            $meal = Meal::key($project, $input['date'], $input['time']);
            $rows = $this->rows($context, $id)->where('id', $dish);
            $row = $rows->first();
            $group = $input['fixed'] !== null ? null : (array_key_exists('group', $input) ? $input['group'] : ($row->portion_group ?? null));
            $course = array_key_exists('course', $input) ? $input['course'] : ($row->course ?? null);
            $position = $row !== null && $row->meal === $meal ? $row->position
                : 1 + (int) $this->rows($context, $id)->where('meal', $meal)->max('position');
            $new = ['meal' => $meal, 'recipe_id' => $input['recipe'], 'recipe_version' => $input['recipeVersion'], 'fixed_servings' => $input['fixed'],
                'portion_group' => $group, 'course' => $course, 'position' => $position];
            if ($row !== null && $input['version'] === 0 && $row->archived_at === null && (int) $row->version === 1
                && $row->meal === $meal && $row->recipe_id === $input['recipe'] && (int) $row->recipe_version === $input['recipeVersion']
                && ($row->fixed_servings === null ? null : (int) $row->fixed_servings) === $input['fixed']
                && $row->portion_group === $group && $row->course === $course) {
                return;
            }
            abort_unless((int) ($row->version ?? 0) === $input['version'] && ($row->archived_at ?? null) === null, 409, 'kitchen_version_conflict');
            $this->cookbook->version($context, $input['recipe'], $input['recipeVersion']);
            $version = $input['version'] + 1;
            $rows->updateOrInsert(['organisation_id' => $context->organisationId, 'project_id' => $id, 'id' => $dish], $new + ['version' => $version]);
            $this->audit->record($context, 'kitchen.menu.dish_saved', $id, $version, ['planned_dish']);
        });
    }

    public function archive(ExecutionContext $context, string $project, string $dish, int $version): void
    {
        DB::transaction(function () use ($context, $project, $dish, $version): void {
            DietDetails::lock($context);
            $this->access->project($context, $project, KitchenAccess::PLAN);
            $this->access->project($context, $project, KitchenAccess::MENU);
            $this->access->project($context, $project, KitchenAccess::TOTALS);
            $row = $this->rows($context, $project)->where('id', $dish);
            abort_unless($row->whereNull('archived_at')->where('version', $version)->update(['archived_at' => now(), 'version' => $version + 1]) === 1,
                409, 'kitchen_version_conflict');
            $this->audit->record($context, 'kitchen.menu.dish_archived', $project, $version + 1, ['planned_dish']);
        });
    }

    public static function scale(string $amount, int $portions, int $base): float
    {
        [$whole, $fraction] = array_pad(explode('.', $amount, 2), 2, '');
        $units = (int) $whole * 10000 + (int) str_pad($fraction, 4, '0', STR_PAD_RIGHT);

        return $units * $portions / ($base * 10000);
    }

    private function rows(ExecutionContext $context, string $project): Builder
    {
        return DB::table('kitchen_planned_dishes')->where('kitchen_planned_dishes.organisation_id', $context->organisationId)->where('project_id', $project);
    }

    private function planning(ExecutionContext $context, string $project): Builder
    {
        return $this->rows($context, $project)->whereNull('archived_at')->orderBy('position')->orderBy('kitchen_planned_dishes.id');
    }
}

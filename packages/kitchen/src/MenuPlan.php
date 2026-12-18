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
        private MealDistribution $distribution,
    ) {}

    /** @return array<string,mixed> */
    public function sheet(ExecutionContext $context, ProjectRef $project, string $meal): array
    {
        return DB::transaction(function () use ($context, $project, $meal): array {
            $counts = $this->diners->servings($context, $project, $meal);
            $rows = $this->planning($context, $project->id)->where('meal', $meal)->get();
            $distribution = $this->distributions($context, $project, [$meal => $counts], $rows);
            $plan = $distribution[$meal] ?? [];
            $dishes = [];
            foreach ($rows as $row) {
                $recipe = $this->cookbook->version($context, $row->recipe_id, (int) $row->current_recipe_version);
                $card = $this->card($row, $counts, $plan);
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
                'groups' => array_intersect_key($counts, self::GROUPS),
                'review' => in_array(null, $plan, true)];
        });
    }

    /**
     * @param  array<string,string>  $times
     * @return list<array<string,mixed>>
     */
    public function overview(ExecutionContext $context, ProjectRef $project, string $first, string $last, array $times = Meal::DAY_TIMES): array
    {
        return DB::transaction(function () use ($context, $project, $first, $last, $times): array {
            $days = [];
            $meals = [];
            $end = new DateTimeImmutable($last);
            for ($day = new DateTimeImmutable($first); $day <= $end; $day = $day->modify('+1 day')) {
                $date = $day->format('Y-m-d');
                $days[] = $date;
                foreach (array_keys($times) as $time) {
                    $meals[] = $date.':'.$time;
                }
            }
            $counts = $this->diners->servingsFor($context, $project, $meals);
            $rows = $this->planning($context, $project->id)
                ->whereBetween('meal', [$first.':', $last.':z'])->get();
            $distribution = $this->distributions($context, $project, $counts, $rows);
            $plans = $rows->groupBy('meal');
            $result = [];
            foreach ($days as $date) {
                $moments = [];
                foreach (array_keys($times) as $time) {
                    $meal = $date.':'.$time;
                    $servings = $counts[$meal];
                    $cards = [];
                    foreach ($plans->get($meal, []) as $row) {
                        $cards[] = $this->card($row, $servings, $distribution[$meal] ?? []);
                    }
                    $moments[] = [
                        'time' => $time, 'total' => $servings['total'], 'children' => $servings['children'],
                        'groups' => array_intersect_key($servings, self::GROUPS),
                        'dishes' => $cards, 'advice' => array_key_exists($meal, $distribution)
                            ? (in_array(null, $distribution[$meal], true) ? ['Controleer de porties via ‘In de keuken’.'] : ['Verdeling bevestigd.'])
                            : $this->advice($cards, $servings),
                    ];
                }
                $result[] = ['date' => $date, 'moments' => $moments];
            }

            return $result;
        });
    }

    /**
     * @param  ServingCounts  $counts
     * @param  array<string,?int>  $distribution
     * @return array{id:string,version:int,recipeId:string,recipeVersion:int,name:string,baseServings:int,portions:?int,fixed:?int,group:?string,course:?string,position:?int}
     */
    private function card(stdClass $row, array $counts, array $distribution): array
    {
        $fixed = $row->fixed_servings === null ? null : (int) $row->fixed_servings;
        $group = $row->portion_group === null ? null : (string) $row->portion_group;
        $groupCount = match ($group) {
            'ordinary' => $counts['ordinary'],
            'vegi' => $counts['vegi'],
            'needs' => $counts['needs'],
            default => $counts['total'],
        };
        $portions = array_key_exists($row->id, $distribution)
            ? $distribution[$row->id] : ($fixed ?? ($counts['expired'] ? null : $groupCount));

        return [
            'id' => (string) $row->id, 'version' => (int) $row->version, 'recipeId' => (string) $row->recipe_id,
            'recipeVersion' => (int) $row->current_recipe_version, 'name' => (string) $row->name, 'baseServings' => (int) $row->base_servings,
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

    /**
     * @return list<array{ingredient:string,name:string,unit:string,quantity:?float,dish:string,meal:string,recipe:string,recipeVersion:int}>
     */
    public function purchaseRequirements(ExecutionContext $context, ProjectRef $project): array
    {
        if ($project->startsOn === null || $project->endsOn === null) {
            return [];
        }

        $ingredients = $this->planning($context, $project->id)
            ->whereBetween('meal', [$project->startsOn.':', $project->endsOn.':z'])
            ->join('kitchen_recipe_ingredients as ri', fn (JoinClause $join) => $join
                ->on('ri.organisation_id', '=', 'rv.organisation_id')
                ->on('ri.recipe_id', '=', 'rv.recipe_id')->on('ri.version', '=', 'rv.version'))
            ->join('kitchen_ingredients as ingredient', fn (JoinClause $join) => $join
                ->on('ingredient.organisation_id', '=', 'ri.organisation_id')->on('ingredient.id', '=', 'ri.ingredient_id'))
            ->addSelect(['ingredient.id as ingredient_id', 'ingredient.name as ingredient_name', 'ri.amount', 'ri.unit'])
            ->orderBy('ri.position')->get();
        $meals = array_values($ingredients->pluck('meal')->unique()->all());
        $counts = $this->diners->servingsFor($context, $project, $meals);
        $rows = $this->planning($context, $project->id)
            ->whereBetween('meal', [$project->startsOn.':', $project->endsOn.':z'])->get();
        $distribution = $this->distributions($context, $project, $counts, $rows);
        $result = [];
        foreach ($ingredients as $row) {
            $card = $this->card($row, $counts[$row->meal], $distribution[$row->meal] ?? []);
            $result[] = [
                'ingredient' => (string) $row->ingredient_id, 'name' => (string) $row->ingredient_name,
                'unit' => (string) $row->unit,
                'quantity' => $card['portions'] === null ? null : self::scale((string) $row->amount, $card['portions'], $card['baseServings']),
                'dish' => $card['id'], 'meal' => (string) $row->meal, 'recipe' => $card['name'], 'recipeVersion' => $card['recipeVersion'],
            ];
        }

        return $result;
    }

    public static function scale(string $amount, int $portions, int $base): float
    {
        [$whole, $fraction] = array_pad(explode('.', $amount, 2), 2, '');
        $units = (int) $whole * 10000 + (int) str_pad($fraction, 4, '0', STR_PAD_RIGHT);

        return $units * $portions / ($base * 10000);
    }

    /**
     * @param  array<string,ServingCounts>  $counts
     * @param  iterable<stdClass>  $rows
     * @return array<string,array<string,?int>>
     */
    private function distributions(ExecutionContext $context, ProjectRef $project, array $counts, iterable $rows): array
    {
        $byMeal = [];
        foreach ($rows as $row) {
            if (isset($counts[$row->meal])) {
                $byMeal[$row->meal][] = $row;
            }
        }
        $plans = $this->distribution->portions($context, $project, $counts, static function (array $keys) use ($byMeal): iterable {
            foreach ($keys as $key) {
                yield from $byMeal[$key] ?? [];
            }
        });
        $result = [];
        foreach ($byMeal as $meal => $dishes) {
            if (isset($plans[$meal])) {
                $result[$meal] = $plans[$meal];
                continue;
            }
            $stale = array_key_exists($meal, $plans);
            $main = array_any($dishes, static fn (stdClass $dish): bool => $dish->course === 'main') ? 'main' : null;
            $groups = [];
            foreach ($dishes as $dish) {
                if ($dish->course !== $main) {
                    continue;
                }
                if ($stale) {
                    // A previous combination may have moved servings between groups.
                    $result[$meal][$dish->id] = null;
                } elseif ($dish->fixed_servings === null && ($main !== null || $dish->portion_group !== null)) {
                    $groups[$dish->portion_group ?? 'total'][] = $dish->id;
                }
            }
            // An explicit main for everyone overlaps every populated automatic group.
            $overlap = isset($groups['total']) && array_any(array_keys($groups),
                static fn (string $group): bool => $group !== 'total' && ($counts[$meal][$group] ?? 0) > 0);
            foreach ($groups as $group => $ids) {
                if (($overlap || count($ids) > 1) && ($counts[$meal][$group] ?? 0) > 0) {
                    foreach ($ids as $id) {
                        $result[$meal][$id] = null;
                    }
                }
            }
        }

        return $result;
    }

    /** @return array<string,mixed> */
    public function service(ExecutionContext $context, ProjectRef $project, string $meal): array
    {
        $counts = $this->diners->servings($context, $project, $meal);
        $sheet = $this->sheet($context, $project, $meal);
        $data = ['sheet' => $sheet, 'expired' => $counts['expired'], 'totalOverride' => $counts['totalOverride']];
        if ($counts['expired'] || ! $this->access->permitsProject($context, $project, KitchenAccess::PEOPLE)
            || ! $this->access->permitsProject($context, $project, KitchenAccess::NAMES)
            || ! $this->access->permitsProject($context, $project, KitchenAccess::REPORT_NAMES)) {
            return $data + ['people' => null, 'canSave' => false, 'stale' => false];
        }
        $rows = $this->planning($context, $project->id)->where('meal', $meal)->get();
        $data['canSave'] = $this->access->permitsProject($context, $project, KitchenAccess::PLAN)
            && $this->access->permitsProject($context, $project, KitchenAccess::EDIT);

        return $data + $this->distribution->details($context, $project, $meal, $counts, $rows, $sheet['dishes']);
    }

    private function rows(ExecutionContext $context, string $project): Builder
    {
        return DB::table('kitchen_planned_dishes')->where('kitchen_planned_dishes.organisation_id', $context->organisationId)->where('project_id', $project);
    }

    private function planning(ExecutionContext $context, string $project): Builder
    {
        return $this->rows($context, $project)
            ->join('kitchen_recipes as recipe', fn (JoinClause $join) => $join
                ->on('recipe.organisation_id', '=', 'kitchen_planned_dishes.organisation_id')
                ->on('recipe.id', '=', 'kitchen_planned_dishes.recipe_id'))
            ->join('kitchen_recipe_versions as rv', fn (JoinClause $join) => $join
                ->on('rv.organisation_id', '=', 'recipe.organisation_id')
                ->on('rv.recipe_id', '=', 'recipe.id')
                ->on('rv.version', '=', 'recipe.version'))
            ->whereNull('kitchen_planned_dishes.archived_at')
            ->orderBy('kitchen_planned_dishes.position')->orderBy('kitchen_planned_dishes.id')
            ->select(['kitchen_planned_dishes.*', 'rv.version as current_recipe_version', 'rv.name', 'rv.base_servings']);
    }
}

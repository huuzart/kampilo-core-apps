<?php

namespace Kampilo\Kitchen;

use Illuminate\Database\Query\Builder;
use Illuminate\Support\Facades\DB;
use Kampilo\Contracts\ExecutionContext;
use Kampilo\Contracts\MutationRecorder;
use Kampilo\Contracts\ProjectRef;
use stdClass;

/**
 * @phpstan-type PurchaseAmounts array{stock:string,pack:string,buy:?string,bought:string}
 * @phpstan-type PurchaseItem array{name:?string,unit:string,needed:string,standard:?string,version:int}
 */
final class PurchaseList
{
    public const STATES = ['archive', 'restore', 'delete'];

    public function __construct(
        private KitchenAccess $access,
        private MenuPlan $menu,
        private MutationRecorder $audit,
    ) {}

    /** @return array<string,mixed> */
    public function listing(ExecutionContext $context, ProjectRef $project, bool $archived, bool $canManage): array
    {
        return DB::transaction(function () use ($context, $project, $archived, $canManage): array {
            $saved = $this->projectRows($context, $project->id)->orderBy('name')->orderBy('id')->get()->keyBy('id');
            $items = [];
            $selected = [];
            foreach ($saved->where('source', 'project') as $row) {
                if ($row->standard_id !== null) {
                    $selected[] = $row->standard_id;
                }
                if (($row->archived_at !== null) !== $archived) {
                    continue;
                }
                $items[] = [
                    'id' => (string) $row->id, 'name' => (string) $row->name,
                    'unit' => (string) $row->unit, 'standard' => $row->standard_id,
                    ...self::amounts((float) $row->needed, $row),
                ];
            }
            $menuItems = [];
            if (! $archived) {
                foreach ($this->menuItems($context, $project) as $id => $item) {
                    $item['uses'] = array_values($item['uses']);
                    $menuItems[] = $item + self::amounts($item['needed'], $saved->get($id));
                }
            }

            return [
                'items' => $items, 'menuItems' => $menuItems,
                'standards' => $canManage && ! $archived ? $this->standards($context, $project->id, false, $selected) : [],
            ];
        });
    }

    /**
     * @param  list<string>  $selected
     * @return list<array{id:string,name:string,unit:string,needed:float,version:int}>
     */
    public function standards(ExecutionContext $context, string $project, bool $archived, array $selected = []): array
    {
        $query = $this->standardRows($context, $project)->whereNotIn('id', $selected);
        $archived ? $query->whereNotNull('archived_at') : $query->whereNull('archived_at');

        return $this->standardOptions($query);
    }

    /** @return list<array{id:string,name:string,unit:string,needed:float,version:int}> */
    public function legacyStandards(ExecutionContext $context, string $project): array
    {
        if (! $this->access->permitsOrganisation($context, KitchenAccess::PURCHASE_STANDARDS)) {
            return [];
        }

        return $this->standardOptions(DB::table('kitchen_purchase_standards')->where('organisation_id', $context->organisationId)
            ->whereNull('archived_at')->whereNotIn('id', $this->standardRows($context, $project)->select('id')));
    }

    /** @return list<array{id:string,name:string,unit:string,needed:float,version:int}> */
    private function standardOptions(Builder $query): array
    {
        return $query->orderBy('name')->orderBy('id')->get()->map(static fn (stdClass $row): array => [
            'id' => (string) $row->id, 'name' => (string) $row->name, 'unit' => (string) $row->unit,
            'needed' => (float) $row->needed, 'version' => (int) $row->version,
        ])->all();
    }

    /** @param  array{name:string,unit:string,needed:string}  $values */
    public function saveStandard(ExecutionContext $context, string $project, string $id, array $values, int $version): void
    {
        DB::transaction(function () use ($context, $project, $id, $values, $version): void {
            DietDetails::lock($context);
            $this->manageProject($context, $project);
            $this->save($this->standardRows($context, $project)->where('id', $id), $version, $values, [
                'organisation_id' => $context->organisationId, 'project_id' => $project, 'id' => $id,
            ]);
            $this->audit->record($context, 'kitchen.purchases.standards.save', $project, $version + 1, ['purchase_standard']);
        });
    }

    /**
     * @param  PurchaseItem  $input
     * @param  PurchaseAmounts  $amounts
     */
    public function saveItem(ExecutionContext $context, string $project, string $id, array $input, array $amounts): void
    {
        DB::transaction(function () use ($context, $project, $id, $input, $amounts): void {
            DietDetails::lock($context);
            $this->manageProject($context, $project);
            $rows = $this->projectRows($context, $project)->where('id', $id);
            $previous = $rows->first();
            $name = $input['name'];
            $unit = $input['unit'];
            if ($previous !== null) {
                abort_unless($previous->standard_id === $input['standard'] && $previous->unit === $unit, 409, 'kitchen_version_conflict');
                $name ??= $previous->name;
            } elseif ($input['standard'] !== null) {
                abort_unless($id === $input['standard'], 422);
                $standard = $this->standardRows($context, $project)->where('id', $id)->whereNull('archived_at')->first();
                abort_if($standard === null, 404);
                abort_unless($unit === $standard->unit, 409);
                $name = (string) $standard->name;
            }
            abort_unless(is_string($name) && trim($name) !== '', 422);
            $this->save($rows, $input['version'], $amounts + [
                'source' => 'project', 'standard_id' => $input['standard'],
                'name' => $name, 'unit' => $unit, 'needed' => $input['needed'],
            ], ['organisation_id' => $context->organisationId, 'project_id' => $project, 'id' => $id]);
            $this->audit->record($context, 'kitchen.purchases.items.save', $project, $input['version'] + 1, ['purchase_item']);
        });
    }

    /** @param  PurchaseAmounts  $amounts */
    public function saveIngredient(ExecutionContext $context, string $project, string $ingredient, string $unit, array $amounts, int $version): void
    {
        DB::transaction(function () use ($context, $project, $ingredient, $unit, $amounts, $version): void {
            DietDetails::lock($context);
            $ref = $this->manageProject($context, $project);
            $id = $ingredient.':'.$unit;
            abort_unless(isset($this->menuItems($context, $ref)[$id]), 409, 'kitchen_version_conflict');
            $this->save($this->projectRows($context, $project)->where('id', $id), $version, $amounts + [
                'source' => 'menu', 'unit' => $unit,
            ], ['organisation_id' => $context->organisationId, 'project_id' => $project, 'id' => $id]);
            $this->audit->record($context, 'kitchen.purchases.ingredients.save', $project, $version + 1, ['purchase_amounts']);
        });
    }

    public function changeState(ExecutionContext $context, string $project, string $id, string $action, int $version, bool $standard = false): void
    {
        DB::transaction(function () use ($context, $project, $id, $action, $version, $standard): void {
            DietDetails::lock($context);
            $this->manageProject($context, $project);
            $rows = $standard ? $this->standardRows($context, $project)
                : $this->projectRows($context, $project)->where('source', 'project');
            $rows->where('id', $id)->where('version', $version);
            if ($action === 'archive') {
                $changed = $rows->whereNull('archived_at')->update(['archived_at' => now(), 'version' => $version + 1]);
            } elseif ($action === 'restore') {
                $changed = $rows->whereNotNull('archived_at')->update(['archived_at' => null, 'version' => $version + 1]);
            } else {
                abort_unless($action === 'delete', 422);
                $changed = $rows->whereNotNull('archived_at')->delete();
            }
            abort_unless($changed === 1, 409, 'kitchen_version_conflict');
            $this->audit->record($context, 'kitchen.purchases.'.$action, $project, $version + 1, [$standard ? 'purchase_standard' : 'purchase_item']);
        });
    }

    /**
     * @return array<string,array{id:string,ingredient:string,name:string,unit:string,needed:?float,uses:array<string,array{dish:string,meal:string,recipe:string,recipeVersion:int,quantity:?float}>}>
     */
    private function menuItems(ExecutionContext $context, ProjectRef $project): array
    {
        $items = [];
        foreach ($this->menu->purchaseRequirements($context, $project) as $requirement) {
            [$unit, $factor] = match ($requirement['unit']) {
                'kg' => ['g', 1000],
                'l' => ['ml', 1000],
                default => [$requirement['unit'], 1],
            };
            $id = $requirement['ingredient'].':'.$unit;
            $items[$id] ??= [
                'id' => $id, 'ingredient' => $requirement['ingredient'], 'name' => $requirement['name'], 'unit' => $unit,
                'needed' => 0.0, 'uses' => [],
            ];
            $dish = $requirement['dish'];
            $quantity = $requirement['quantity'] === null ? null : $requirement['quantity'] * $factor;
            $use = $items[$id]['uses'][$dish] ?? [
                'dish' => $dish, 'meal' => $requirement['meal'], 'recipe' => $requirement['recipe'],
                'recipeVersion' => $requirement['recipeVersion'], 'quantity' => 0.0,
            ];
            $use['quantity'] = self::sum($use['quantity'], $quantity);
            $items[$id]['uses'][$dish] = $use;
            $items[$id]['needed'] = self::sum($items[$id]['needed'], $quantity);
        }
        uasort($items, static fn (array $a, array $b): int => strnatcasecmp($a['name'], $b['name']) ?: strcmp($a['unit'], $b['unit']));

        return $items;
    }

    private static function sum(?float $left, ?float $right): ?float
    {
        return $left === null || $right === null ? null : $left + $right;
    }

    /** @return array{needed:?float,stock:float,pack:float,buy:?float,bought:float,suggested:?float,version:int} */
    private static function amounts(?float $needed, ?stdClass $row): array
    {
        $stock = (float) ($row->stock ?? 0);
        $pack = (float) ($row->pack ?? 1);
        $packs = $needed === null ? null : max(0, $needed - $stock) / $pack;

        return [
            'needed' => $needed, 'stock' => $stock, 'pack' => $pack, 'buy' => isset($row->buy) ? (float) $row->buy : null,
            'bought' => (float) ($row->bought ?? 0),
            'suggested' => $packs === null ? null : ceil($packs - $packs * PHP_FLOAT_EPSILON * 4) * $pack,
            'version' => (int) ($row->version ?? 0),
        ];
    }

    public function manageProject(ExecutionContext $context, string $project): ProjectRef
    {
        $this->access->project($context, $project, KitchenAccess::MENU);
        $this->access->project($context, $project, KitchenAccess::TOTALS);

        return $this->access->project($context, $project, KitchenAccess::PURCHASES);
    }

    /**
     * @param  array<string,string|null>  $values
     * @param  array<string,string>  $key
     */
    private function save(Builder $rows, int $version, array $values, array $key): void
    {
        $previous = $rows->first();
        abort_unless((int) ($previous->version ?? 0) === $version && ($previous->archived_at ?? null) === null, 409, 'kitchen_version_conflict');
        $rows->updateOrInsert($key, $values + ['version' => $version + 1]);
    }

    private function projectRows(ExecutionContext $context, string $project): Builder
    {
        return DB::table('kitchen_purchases')->where('organisation_id', $context->organisationId)->where('project_id', $project);
    }

    private function standardRows(ExecutionContext $context, string $project): Builder
    {
        return DB::table('kitchen_project_purchase_standards')->where('organisation_id', $context->organisationId)->where('project_id', $project);
    }
}

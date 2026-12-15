<?php

namespace Kampilo\Kitchen\Http;

use Illuminate\Http\Request;
use Inertia\Inertia;
use Kampilo\Contracts\ExecutionContext;
use Kampilo\Contracts\ProjectWorkspace;
use Kampilo\Kitchen\Cookbook;
use Kampilo\Kitchen\KitchenAccess;
use Kampilo\Kitchen\PurchaseList;
use Symfony\Component\HttpFoundation\Response;

final class KitchenPurchasesController
{
    private const QUANTITY = 'regex:/^\d{1,12}(?:\.\d{1,4})?$/D';

    public function __construct(
        private KitchenAccess $access,
        private PurchaseList $purchases,
        private ProjectWorkspace $workspace,
    ) {}

    public function index(Request $request, string $organisation, string $project): Response
    {
        $context = $this->context($request);
        $ref = $this->access->project($context, $project, KitchenAccess::MENU);
        $this->access->project($context, $project, KitchenAccess::TOTALS);
        $archived = $this->archived($request);
        $canManage = $this->access->permitsProject($context, $ref, KitchenAccess::PURCHASES);
        $data = ['project' => ['id' => $ref->id, 'name' => $ref->name], 'mode' => 'list', 'archived' => $archived, 'canManage' => $canManage,
            'units' => Cookbook::UNITS] + $this->purchases->listing($context, $ref, $archived, $canManage);
        if ($request->routeIs('kitchen.api.*') || $request->expectsJson()) {
            return response()->json($data, 200, ['Cache-Control' => 'private, no-store']);
        }

        return Inertia::render('kitchen/purchases', $data + [
            'organisation' => $request->attributes->get('kampilo.organisation'),
            'appWorkspace' => $this->workspace->menu($context, KitchenAccess::APP, $ref, 'kitchen.web.purchases.index'),
        ])->toResponse($request);
    }

    public function standards(Request $request, string $organisation, string $project): Response
    {
        $context = $this->context($request);
        $ref = $this->purchases->manageProject($context, $project);
        $archived = $this->archived($request);
        $data = ['project' => ['id' => $ref->id, 'name' => $ref->name], 'mode' => 'standards', 'archived' => $archived, 'units' => Cookbook::UNITS,
            'standards' => $this->purchases->standards($context, $project, $archived),
            'legacyStandards' => $archived ? [] : $this->purchases->legacyStandards($context, $project)];
        if ($request->routeIs('kitchen.api.*') || $request->expectsJson()) {
            return response()->json($data, 200, ['Cache-Control' => 'private, no-store']);
        }

        return Inertia::render('kitchen/purchases', $data + [
            'organisation' => $request->attributes->get('kampilo.organisation'),
            'appWorkspace' => $this->workspace->menu($context, KitchenAccess::APP, $ref, 'kitchen.web.purchases.standards.index'),
        ])->toResponse($request);
    }

    public function saveStandard(Request $request, string $organisation, string $project, string $item): Response
    {
        $input = $this->item($request, true);
        $this->purchases->saveStandard($this->context($request), $project, $item, [
            'name' => (string) $input['name'], 'unit' => $input['unit'], 'needed' => $input['needed'],
        ], $input['version']);

        return response()->noContent();
    }

    public function saveItem(Request $request, string $organisation, string $project, string $item): Response
    {
        $this->purchases->saveItem($this->context($request), $project, $item, $this->item($request, false), $this->amounts($request));

        return response()->noContent();
    }

    public function saveIngredient(Request $request, string $organisation, string $project, string $ingredient, string $unit): Response
    {
        $version = $this->version($request, 0);
        $this->purchases->saveIngredient($this->context($request), $project, $ingredient, $unit, $this->amounts($request), $version);

        return response()->noContent();
    }

    public function projectState(Request $request, string $organisation, string $project, string $item): Response
    {
        return $this->changeState($request, $project, $item);
    }

    public function standardState(Request $request, string $organisation, string $project, string $item): Response
    {
        return $this->changeState($request, $project, $item, true);
    }

    private function changeState(Request $request, string $project, string $item, bool $standard = false): Response
    {
        $action = $request->validate(['action' => ['required', 'in:'.implode(',', PurchaseList::STATES)]])['action'];
        $this->purchases->changeState($this->context($request), $project, $item, $action, $this->version($request, 1), $standard);

        return response()->noContent();
    }

    /** @return array{name:?string,unit:string,needed:string,standard:?string,version:int} */
    private function item(Request $request, bool $isStandard): array
    {
        $input = $request->validate([
            'name' => [$isStandard ? 'required' : 'required_without:standard', 'nullable', 'string', 'max:120'],
            'unit' => ['required', 'in:'.implode(',', Cookbook::UNITS)],
            'needed' => ['required', 'numeric', 'gt:0', self::QUANTITY],
            ...($isStandard ? [] : ['standard' => ['nullable', 'uuid']]),
        ]);

        return [
            'name' => $input['name'] ?? null, 'unit' => $input['unit'], 'needed' => (string) $input['needed'],
            'standard' => $input['standard'] ?? null, 'version' => $this->version($request, 0),
        ];
    }

    /** @return array{stock:string,pack:string,buy:?string,bought:string} */
    private function amounts(Request $request): array
    {
        $input = $request->validate([
            'stock' => ['required', 'numeric', 'min:0', self::QUANTITY],
            'pack' => ['required', 'numeric', 'gt:0', self::QUANTITY],
            'buy' => ['present', 'nullable', 'numeric', 'min:0', self::QUANTITY],
            'bought' => ['required', 'numeric', 'min:0', self::QUANTITY],
        ]);

        return ['stock' => (string) $input['stock'], 'pack' => (string) $input['pack'],
            'buy' => $input['buy'] === null ? null : (string) $input['buy'], 'bought' => (string) $input['bought']];
    }

    private function archived(Request $request): bool
    {
        return (bool) ($request->validate(['archived' => ['sometimes', 'boolean']])['archived'] ?? false);
    }

    private function version(Request $request, int $min): int
    {
        return (int) $request->validate(['version' => ['required', 'integer', 'min:'.$min]])['version'];
    }

    private function context(Request $request): ExecutionContext
    {
        $context = $request->attributes->get('kampilo.context');
        abort_unless($context instanceof ExecutionContext, 404);

        return $context;
    }
}

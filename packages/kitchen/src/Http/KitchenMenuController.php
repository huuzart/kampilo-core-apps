<?php

namespace Kampilo\Kitchen\Http;

use Illuminate\Http\Request;
use Inertia\Inertia;
use Kampilo\Contracts\ExecutionContext;
use Kampilo\Contracts\ProjectWorkspace;
use Kampilo\Kitchen\Cookbook;
use Kampilo\Kitchen\KitchenAccess;
use Kampilo\Kitchen\KitchenRetention;
use Kampilo\Kitchen\Meal;
use Kampilo\Kitchen\MenuPlan;
use Symfony\Component\HttpFoundation\Response;

final class KitchenMenuController
{
    public function __construct(
        private KitchenAccess $access,
        private Cookbook $cookbook,
        private MenuPlan $menu,
        private ProjectWorkspace $workspace,
    ) {}

    public function index(Request $request, string $organisation, string $project): Response
    {
        return $this->projectPage($request, $project, false);
    }

    public function print(Request $request, string $organisation, string $project): Response
    {
        return $this->projectPage($request, $project, true);
    }

    private function projectPage(Request $request, string $project, bool $print): Response
    {
        $context = $this->context($request);
        $input = $request->validate([
            'date' => ['nullable', 'date_format:Y-m-d'], 'time' => ['nullable', 'in:'.implode(',', array_keys(Meal::TIMES))],
            'archive' => ['nullable', 'boolean'], 'view' => ['nullable', 'in:today,full,meal'],
            'focus' => ['nullable', 'regex:/^\d{4}-\d{2}-\d{2}-(?:'.implode('|', array_keys(Meal::TIMES)).')$/D'],
        ]);
        $archive = (bool) ($input['archive'] ?? false);
        $ref = $this->access->project($context, $project, KitchenAccess::MENU, $archive);
        $this->access->project($context, $project, KitchenAccess::TOTALS, $archive);
        $today = KitchenRetention::today();
        $inProject = $ref->startsOn !== null && $ref->endsOn !== null && $today >= $ref->startsOn && $today <= $ref->endsOn;
        $api = $request->routeIs('kitchen.api.*');
        $times = $api ? Meal::DAY_TIMES : Meal::TIMES;
        $view = $input['view'] ?? ($print || $api || isset($input['date']) || isset($input['time'])
            ? 'meal' : ($inProject ? 'today' : 'full'));
        if ($view === 'today' && ! $inProject) {
            $view = 'full';
        }
        $date = $view === 'today' ? $today : ($input['date'] ?? $ref->startsOn);
        $time = $input['time'] ?? 'lunch';
        if ($view === 'full' && $date !== null && ($date < $ref->startsOn || $date > $ref->endsOn)) {
            $date = $ref->startsOn;
        }
        $meal = $date === null || $ref->endsOn === null ? null : Meal::key($ref, $date, $time);
        $canPlan = ! $print && ! $archive && $this->access->permitsProject($context, $ref, KitchenAccess::PLAN);
        $canPeople = $this->access->permitsProject($context, $ref, KitchenAccess::PEOPLE);
        $canReadDiets = $canPeople && $this->access->permitsProject($context, $ref, KitchenAccess::NAMES);
        $data = [
            'project' => ['id' => $ref->id, 'name' => $ref->name, 'startsOn' => $ref->startsOn, 'endsOn' => $ref->endsOn],
            'date' => $date, 'time' => $time, 'times' => $times, 'archive' => $archive, 'print' => $print,
            'view' => $view, 'today' => $inProject ? $today : null, 'focus' => $input['focus'] ?? null, 'canPeople' => $canPeople && ! $archive,
            'sheet' => $view !== 'meal' || $meal === null ? null : $this->menu->sheet($context, $ref, $meal),
            'days' => $view === 'meal' || $ref->startsOn === null || $ref->endsOn === null ? [] : $this->menu->overview(
                $context, $ref, $view === 'today' ? $today : $ref->startsOn, $view === 'today' ? $today : $ref->endsOn, $times,
            ),
            'canPlan' => $canPlan, 'choices' => $canPlan ? $this->cookbook->choices($context) : [],
            'canNeedsDetail' => ! $print && ! $archive && $canReadDiets,
            'canNamesReport' => $canReadDiets
                && $this->access->permitsProject($context, $ref, KitchenAccess::REPORT_NAMES),
        ];
        if ($api || $request->expectsJson()) {
            return response()->json($data, 200, ['Cache-Control' => 'private, no-store']);
        }

        return Inertia::render('kitchen/menu', $data + [
            'organisation' => $request->attributes->get('kampilo.organisation'),
            'appWorkspace' => $this->workspace->menu($context, KitchenAccess::APP, $ref, 'kitchen.web.menu.index'),
        ])->toResponse($request);
    }

    public function saveDish(Request $request, string $organisation, string $project, string $dish): Response
    {
        $input = $request->validate([
            'date' => ['required', 'date_format:Y-m-d'], 'time' => ['required', 'in:'.implode(',', array_keys(Meal::TIMES))],
            'recipe' => ['required', 'uuid'], 'recipeVersion' => ['required', 'integer', 'min:1'],
            'fixed' => ['present', 'nullable', 'integer', 'min:0', 'max:100000'], 'version' => ['required', 'integer', 'min:0'],
            'group' => ['sometimes', 'nullable', 'prohibits:fixed', 'in:'.implode(',', array_keys(MenuPlan::GROUPS))],
            'course' => ['sometimes', 'nullable', 'in:'.implode(',', array_keys(MenuPlan::COURSES))],
        ]);
        $this->menu->save($this->context($request), $project, $dish, [
            'date' => $input['date'], 'time' => $input['time'], 'recipe' => $input['recipe'], 'recipeVersion' => (int) $input['recipeVersion'],
            'fixed' => $input['fixed'] === null ? null : (int) $input['fixed'], 'version' => (int) $input['version'],
        ] + array_intersect_key($input, array_flip(['group', 'course'])));

        return response()->noContent();
    }

    public function archiveDish(Request $request, string $organisation, string $project, string $dish): Response
    {
        $version = $request->validate(['version' => ['required', 'integer', 'min:1']])['version'];
        $this->menu->archive($this->context($request), $project, $dish, (int) $version);

        return response()->noContent();
    }

    public function recipes(Request $request): Response
    {
        $context = $this->context($request);
        $this->access->organisation($context, KitchenAccess::RECIPES);
        $data = ['recipes' => $this->cookbook->choices($context), 'units' => Cookbook::UNITS];
        if ($request->routeIs('kitchen.api.*')) {
            return response()->json($data);
        }

        $project = $request->validate(['project' => ['sometimes', 'uuid']])['project'] ?? null;
        $reference = $project === null ? null : $this->access->project($context, $project, KitchenAccess::TOTALS);

        return Inertia::render('kitchen/recipes', $data + [
            'organisation' => $request->attributes->get('kampilo.organisation'),
            'appWorkspace' => $this->workspace->menu($context, KitchenAccess::APP, $reference, 'kitchen.web.recipes.index'),
        ])->toResponse($request);
    }

    public function recipe(Request $request, string $organisation, string $recipe): Response
    {
        $context = $this->context($request);
        $this->access->organisation($context, KitchenAccess::RECIPES);
        $version = (int) $request->validate(['version' => ['required', 'integer', 'min:1']])['version'];

        return response()->json(['recipe' => $this->cookbook->version($context, $recipe, $version) + [
            'hasPhoto' => $this->cookbook->hasPhoto($context, $recipe, $version),
        ]], 200, ['Cache-Control' => 'private, no-store']);
    }

    public function recipePhoto(Request $request, string $organisation, string $recipe): Response
    {
        $version = (int) $request->validate(['version' => ['required', 'integer', 'min:1']])['version'];
        $photo = $this->cookbook->photo($this->context($request), $recipe, $version);

        return response($photo['bytes'], 200, [
            'Content-Type' => $photo['mime'], 'Content-Disposition' => 'inline',
            'Cache-Control' => 'private, no-store', 'X-Content-Type-Options' => 'nosniff',
        ]);
    }

    public function saveRecipe(Request $request, string $organisation, string $recipe): Response
    {
        $input = $request->validate([
            'version' => ['required', 'integer', 'min:0'], 'name' => ['required', 'string', 'max:120'],
            'baseServings' => ['required', 'integer', 'min:1', 'max:100000'], 'preparation' => ['required_without:preparationRichText', 'string', 'max:10000'],
            'preparationRichText' => ['sometimes', 'array'],
            'photo' => ['sometimes', 'nullable', 'string', 'max:'.Cookbook::PHOTO_BASE64_LIMIT],
            'ingredients' => ['required', 'array', 'list', 'min:1', 'max:80'],
            'ingredients.*' => ['required', 'array:name,amount,unit'],
            'ingredients.*.name' => ['required', 'string', 'max:120'],
            'ingredients.*.amount' => ['required', 'numeric', 'gt:0', 'regex:/^\d{1,8}(?:\.\d{1,4})?$/D'],
            'ingredients.*.unit' => ['required', 'in:'.implode(',', Cookbook::UNITS)],
            'equipment' => ['sometimes', 'array', 'list', 'max:40'],
            'equipment.*' => ['required', 'array:name,quantity'],
            'equipment.*.name' => ['required', 'string', 'max:120'],
            'equipment.*.quantity' => ['required', 'integer', 'min:1', 'max:100000'],
        ], ['baseServings.min' => 'Vul minstens één basiseter in.']);
        $input['version'] = (int) $input['version'];
        $input['baseServings'] = (int) $input['baseServings'];
        foreach ($input['ingredients'] as &$ingredient) {
            $ingredient['amount'] = (string) $ingredient['amount'];
        }
        unset($ingredient);
        if (isset($input['equipment'])) {
            $input['equipment'] = array_map(fn (array $item): array => ['name' => $item['name'], 'quantity' => (int) $item['quantity']], $input['equipment']);
        }
        $version = $this->cookbook->save($this->context($request), $recipe, $input);

        return response()->json(['id' => $recipe, 'version' => $version], $version === 1 ? 201 : 200);
    }

    private function context(Request $request): ExecutionContext
    {
        $context = $request->attributes->get('kampilo.context');
        abort_unless($context instanceof ExecutionContext, 404);

        return $context;
    }
}

<?php

use Illuminate\Support\Facades\Route;
use Kampilo\Kitchen\Cookbook;
use Kampilo\Kitchen\Http\KitchenController;
use Kampilo\Kitchen\Http\KitchenCrewController;
use Kampilo\Kitchen\Http\KitchenDayController;
use Kampilo\Kitchen\Http\KitchenMenuController;
use Kampilo\Kitchen\Http\KitchenPurchasesController;
use Kampilo\Kitchen\Http\KitchenServiceController;
use Kampilo\Kitchen\Http\RetentionController;

Route::middleware('kampilo.web')->prefix('organisations/{organisation}')
    ->whereUuid('organisation')->name('kitchen.web.')->group(function (): void {
        Route::get('/contacts/{contact}/diet', [KitchenController::class, 'contact'])->whereUuid('contact')->name('contacts.show');
        Route::put('/contacts/{contact}/diet', [KitchenController::class, 'saveContact'])->whereUuid('contact')->name('contacts.save');
        Route::get('/settings/basislijsten/voedingsstoffen', [KitchenController::class, 'catalogue'])->name('substances.index');
        Route::post('/settings/basislijsten/voedingsstoffen', [KitchenController::class, 'createSubstance'])->name('substances.create');
        Route::patch('/settings/basislijsten/voedingsstoffen/{substance}', [KitchenController::class, 'archiveSubstance'])
            ->where('substance', '[a-z0-9-]{1,40}')->name('substances.update');
    });

foreach (['web', 'api'] as $transport) {
    Route::middleware('kampilo.'.$transport)->prefix(($transport === 'api' ? 'api/v1/' : '').'organisations/{organisation}/kitchen')
        ->whereUuid('organisation')->name('kitchen.'.$transport.'.')->group(function () use ($transport): void {
            if ($transport === 'web') {
                Route::get('/', [KitchenController::class, 'home'])->name('home');
                Route::get('/projects/{project}/service', [KitchenServiceController::class, 'index'])->whereUuid('project')->name('service');
                Route::get('/projects/{project}/service/meal', [KitchenServiceController::class, 'meal'])->whereUuid('project')->name('service.meal');
                Route::put('/projects/{project}/service/meal', [KitchenServiceController::class, 'save'])->whereUuid('project')->name('service.save');
            }
            Route::get('/projects/{project}/diners', [KitchenController::class, 'show'])->whereUuid('project')->name('diners.show');
            Route::prefix('/projects/{project}/crew-meals')->whereUuid('project')->name('crew-meals.')->group(function () use ($transport): void {
                Route::get('/', [KitchenCrewController::class, 'index'])->name('index');
                if ($transport === 'api') {
                    Route::put('/people/{participant}', [KitchenCrewController::class, 'preference'])->whereUuid('participant')->name('preference');
                }
                Route::put('/attendance', [KitchenCrewController::class, 'attendance'])->name('attendance');
            });
            Route::prefix('/projects/{project}/day')->whereUuid('project')->name('day.')->group(function () use ($transport): void {
                Route::get('/', [KitchenDayController::class, 'index'])->name('index');
                Route::put('/counts', [KitchenDayController::class, 'counts'])->name('counts');
                if ($transport === 'web') {
                    Route::get('/meal', [KitchenDayController::class, 'meal'])->name('meal');
                }
                if ($transport === 'api') {
                    Route::get('/roster', [KitchenDayController::class, 'roster'])->name('roster');
                    Route::get('/details', [KitchenDayController::class, 'details'])->name('details');
                    Route::get('/people/{contact}', [KitchenDayController::class, 'person'])->whereUuid('contact')->name('person');
                    Route::put('/people/{contact}', [KitchenDayController::class, 'savePerson'])->whereUuid('contact')->name('person.save');
                    Route::put('/attendance', [KitchenDayController::class, 'attendance'])->name('attendance');
                    Route::post('/convert', [KitchenDayController::class, 'convert'])->name('convert');
                }
            });
            if ($transport === 'api') {
                Route::put('/projects/{project}/diners/count', [KitchenController::class, 'count'])->whereUuid('project')->name('diners.count');
            }
            Route::prefix('/projects/{project}/menu')->whereUuid('project')->name('menu.')->group(function (): void {
                Route::get('/', [KitchenMenuController::class, 'index'])->name('index');
                Route::get('/print', [KitchenMenuController::class, 'print'])->name('print');
                Route::put('/dishes/{dish}', [KitchenMenuController::class, 'saveDish'])->whereUuid('dish')->name('dishes.save');
                Route::delete('/dishes/{dish}', [KitchenMenuController::class, 'archiveDish'])->whereUuid('dish')->name('dishes.archive');
            });
            Route::prefix('/projects/{project}/purchases')->whereUuid('project')->name('purchases.')->group(function (): void {
                Route::get('/', [KitchenPurchasesController::class, 'index'])->name('index');
                Route::put('/items/{item}', [KitchenPurchasesController::class, 'saveItem'])->whereUuid('item')->name('items.save');
                Route::patch('/items/{item}/state', [KitchenPurchasesController::class, 'projectState'])->whereUuid('item')->name('items.state');
                Route::put('/ingredients/{ingredient}/{unit}', [KitchenPurchasesController::class, 'saveIngredient'])
                    ->whereUuid('ingredient')->whereIn('unit', Cookbook::UNITS)->name('ingredients.save');
                Route::get('/standards', [KitchenPurchasesController::class, 'standards'])->name('standards.index');
                Route::put('/standards/{item}', [KitchenPurchasesController::class, 'saveStandard'])->whereUuid('item')->name('standards.save');
                Route::patch('/standards/{item}/state', [KitchenPurchasesController::class, 'standardState'])->whereUuid('item')->name('standards.state');
            });
            if ($transport === 'web') {
                Route::get('/configuration/purchase-standards', static fn (string $organisation) => redirect()->route(
                    'project-workspace.index', ['organisation' => $organisation, 'app' => 'kitchen'],
                ));
            }
            Route::get('/recipes', [KitchenMenuController::class, 'recipes'])->name('recipes.index');
            Route::get('/recipes/{recipe}', [KitchenMenuController::class, 'recipe'])->whereUuid('recipe')->name('recipes.show');
            Route::get('/recipes/{recipe}/photo', [KitchenMenuController::class, 'recipePhoto'])->whereUuid('recipe')->name('recipes.photo');
            Route::put('/recipes/{recipe}', [KitchenMenuController::class, 'saveRecipe'])->whereUuid('recipe')->name('recipes.save');
            Route::get('/reports/servings/{project}', [KitchenController::class, 'servings'])->whereUuid('project')->name('reports.servings');
            if ($transport === 'api') {
                Route::put('/projects/{project}/diners/people/{contact}', [KitchenController::class, 'save'])->whereUuid(['project', 'contact'])->name('diners.save');
                Route::put('/projects/{project}/diners/people/{contact}/presence', [KitchenController::class, 'presence'])->whereUuid(['project', 'contact'])->name('diners.presence');
                Route::delete('/projects/{project}/diners/people/{contact}', [KitchenController::class, 'remove'])->whereUuid(['project', 'contact'])->name('diners.remove');
                Route::get('/reports/dietary-needs/{project}', [KitchenController::class, 'named'])->whereUuid('project')->name('reports.dietary-needs');
                Route::get('/contacts/{contact}/diet', [KitchenController::class, 'contact'])->whereUuid('contact')->name('contacts.show');
                Route::put('/contacts/{contact}/diet', [KitchenController::class, 'saveContact'])->whereUuid('contact')->name('contacts.save');
                Route::get('/configuration/substances', [KitchenController::class, 'catalogue'])->name('substances.index');
                Route::post('/configuration/substances', [KitchenController::class, 'createSubstance'])->name('substances.create');
                Route::patch('/configuration/substances/{substance}', [KitchenController::class, 'archiveSubstance'])->where('substance', '[a-z0-9-]{1,40}')->name('substances.update');
            } else {
                Route::get('/contacts/{contact}/diet', static fn (string $organisation, string $contact) => redirect()->route(
                    'kitchen.web.contacts.show', ['organisation' => $organisation, 'contact' => $contact],
                ))->whereUuid('contact');
                Route::get('/configuration/substances', static fn (string $organisation) => redirect()->route(
                    'kitchen.web.substances.index', ['organisation' => $organisation],
                ));
            }
            Route::get('/configuration/retention', [RetentionController::class, 'index'])->name('retention.index');
            Route::put('/configuration/retention/{kind}/{resource}', [RetentionController::class, 'renew'])
                ->whereIn('kind', ['contact', 'project'])->whereUuid('resource')->name('retention.renew');
        });
}

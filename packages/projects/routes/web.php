<?php

use Illuminate\Support\Facades\Route;
use Kampilo\Projects\Http\ProjectsController;
use Kampilo\Projects\Http\ProjectWorkspaceController;

Route::middleware(['web', 'kampilo.web'])->prefix('organisations/{organisation}/projects')->whereUuid('organisation')->name('projects.')->group(function (): void {
    Route::get('/', [ProjectsController::class, 'index'])->name('index');
    Route::get('/create', [ProjectsController::class, 'create'])->name('create');
    Route::post('/', [ProjectsController::class, 'store'])->name('store');
    Route::get('/configuration/types', [ProjectsController::class, 'types'])->name('types');
    Route::get('/configuration/types/create', [ProjectsController::class, 'createType'])->name('create-type');
    Route::post('/configuration/types', [ProjectsController::class, 'storeType'])->name('store-type');
    Route::get('/configuration/types/{type}/edit', [ProjectsController::class, 'type'])->whereUuid('type')->name('edit-type');
    Route::patch('/configuration/types/{type}', [ProjectsController::class, 'updateType'])->whereUuid('type')->name('update-type');
    Route::get('/{project}', [ProjectsController::class, 'show'])->whereUuid('project')->name('show');
    Route::get('/{project}/edit', [ProjectsController::class, 'edit'])->whereUuid('project')->name('edit');
    Route::post('/{project}/period-check', [ProjectsController::class, 'checkPeriod'])->whereUuid('project')->name('period-check');
    Route::patch('/{project}', [ProjectsController::class, 'update'])->whereUuid('project')->name('update');
    Route::get('/{project}/apps', [ProjectsController::class, 'apps'])->whereUuid('project')->name('apps');
    Route::patch('/{project}/apps', [ProjectsController::class, 'updateApps'])->whereUuid('project')->name('update-apps');
    Route::post('/{project}/archive', [ProjectsController::class, 'archive'])->whereUuid('project')->name('archive');
    Route::post('/{project}/reactivate', [ProjectsController::class, 'reactivate'])->whereUuid('project')->name('reactivate');
});

Route::middleware('kampilo.web')->prefix('organisations/{organisation}/{app}')->whereUuid('organisation')
    ->name('project-workspace.')->group(function (): void {
        Route::get('/projects', ProjectWorkspaceController::class)->where('app', '[a-z][a-z0-9-]*')->name('index');
        Route::get('/projects/{project}', ProjectWorkspaceController::class)->where('app', '[a-z][a-z0-9-]*')->whereUuid('project')->name('show');
    });

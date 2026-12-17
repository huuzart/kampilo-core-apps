<?php

use Illuminate\Support\Facades\Route;
use Kampilo\Projects\Http\ProjectsController;

Route::middleware(['api', 'kampilo.api'])->prefix('api/v1/organisations/{organisation}/projects')->whereUuid('organisation')->name('api.projects.')->group(function (): void {
    Route::get('/', [ProjectsController::class, 'index'])->name('index');
    Route::post('/', [ProjectsController::class, 'store'])->name('store');
    Route::get('/configuration/types', [ProjectsController::class, 'types'])->name('types');
    Route::post('/configuration/types', [ProjectsController::class, 'storeType'])->name('store-type');
    Route::get('/configuration/types/{type}', [ProjectsController::class, 'type'])->whereUuid('type')->name('type');
    Route::patch('/configuration/types/{type}', [ProjectsController::class, 'updateType'])->whereUuid('type')->name('update-type');
    Route::get('/{project}', [ProjectsController::class, 'show'])->whereUuid('project')->name('show');
    Route::post('/{project}/period-check', [ProjectsController::class, 'checkPeriod'])->whereUuid('project')->name('period-check');
    Route::patch('/{project}', [ProjectsController::class, 'update'])->whereUuid('project')->name('update');
    Route::patch('/{project}/apps', [ProjectsController::class, 'updateApps'])->whereUuid('project')->name('update-apps');
    Route::post('/{project}/archive', [ProjectsController::class, 'archive'])->whereUuid('project')->name('archive');
    Route::post('/{project}/reactivate', [ProjectsController::class, 'reactivate'])->whereUuid('project')->name('reactivate');
});

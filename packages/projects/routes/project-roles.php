<?php

use Illuminate\Support\Facades\Route;
use Kampilo\Projects\Http\ProjectRolesController;

foreach (['web', 'api'] as $transport) {
    $prefix = ($transport === 'api' ? 'api/v1/' : '').'organisations/{organisation}';
    Route::middleware('kampilo.'.$transport)->prefix($prefix)->whereUuid('organisation')->name('project-roles.'.$transport.'.')->group(function (): void {
        Route::get('/projects/{project}/team', [ProjectRolesController::class, 'team'])->whereUuid('project')->name('team');
        Route::get('/{app}/configuration/project-roles', [ProjectRolesController::class, 'configuration'])
            ->where('app', '[a-z][a-z0-9-]*')->name('projects');
        Route::get('/{app}/configuration/project-roles/{project}', [ProjectRolesController::class, 'configuration'])
            ->where('app', '[a-z][a-z0-9-]*')->whereUuid('project')->name('configuration');
        Route::put('/{app}/configuration/project-roles/{project}', [ProjectRolesController::class, 'update'])
            ->where('app', '[a-z][a-z0-9-]*')->whereUuid('project')->middleware('kampilo.mfa')->name('update');
    });
}

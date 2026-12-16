<?php

use Illuminate\Support\Facades\Route;
use Kampilo\Projects\Http\CrewController;

foreach (['web', 'api'] as $transport) {
    $base = ($transport === 'api' ? 'api/v1/' : '').'organisations/{organisation}';
    foreach (['projects' => 'projects/{project}', 'project-workspace' => '{source}/projects/{project}'] as $area => $path) {
        $name = ($transport === 'api' ? 'api.' : '').$area.'.crew';
        Route::middleware([$transport, 'kampilo.'.$transport])->prefix($base.'/'.$path.'/crew')
            ->whereUuid(['organisation', 'project', 'participant'])
            ->group(function () use ($name): void {
                Route::group(['where' => ['source' => '[a-z][a-z0-9-]*']], function () use ($name): void {
                    Route::get('/', [CrewController::class, 'index'])->name($name);
                    Route::get('/candidates', [CrewController::class, 'candidates'])->name($name.'.candidates');
                    Route::post('/preview', [CrewController::class, 'preview'])->name($name.'.preview');
                    Route::post('/participants', [CrewController::class, 'add'])->name($name.'.add');
                    Route::patch('/participation', [CrewController::class, 'participation'])->name($name.'.participation');
                    Route::patch('/participants/{participant}/archive', [CrewController::class, 'archive'])->name($name.'.archive');
                    Route::patch('/participants/{participant}/period', [CrewController::class, 'period'])->name($name.'.period');
                });
            });
    }
}

<?php

use Kampilo\Notes\Http\KnowledgeController;
use Illuminate\Support\Facades\Route;
use Kampilo\Notes\Http\NotesApiController;

Route::middleware(['api', 'kampilo.api'])->prefix('api/v1/organisations/{organisation}/notes')->whereUuid('organisation')->group(function (): void {
    Route::get('/', [NotesApiController::class, 'index'])->name('api.notes.index');
    Route::post('/', [NotesApiController::class, 'store'])->name('api.notes.store');
    Route::get('/{record}', [NotesApiController::class, 'show'])->whereUuid('record')->name('api.notes.show');
    Route::patch('/{record}', [NotesApiController::class, 'update'])->whereUuid('record')->name('api.notes.update');
    Route::delete('/{record}', [NotesApiController::class, 'destroy'])->whereUuid('record')->name('api.notes.archive');
    Route::get('/pages', [KnowledgeController::class, 'read'])->name('api.notes.pages.read');
    Route::post('/pages', [KnowledgeController::class, 'write'])->name('api.notes.pages.write');
});

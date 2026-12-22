<?php

use Illuminate\Support\Facades\Route;
use Kampilo\Notes\Http\KnowledgeController;
use Kampilo\Notes\Http\NotesWebController;

Route::middleware(['web', 'kampilo.web'])->prefix('organisations/{organisation}/notes')->whereUuid('organisation')->group(function (): void {
    Route::get('/', [KnowledgeController::class, 'home'])->name('notes.index');
    Route::get('/pages', [KnowledgeController::class, 'read'])->name('notes.pages.read');
    Route::post('/pages', [KnowledgeController::class, 'write'])->name('notes.pages.write');
    Route::get('/knowledge/{page?}', [KnowledgeController::class, 'home'])->whereUuid('page')->name('notes.knowledge');

    // Keep old bookmarks usable without treating a record ID as a page ID.
    Route::get('/create', [NotesWebController::class, 'retired'])->name('notes.create');
    Route::get('/{record}', [NotesWebController::class, 'retired'])->whereUuid('record')->name('notes.show');
    Route::get('/{record}/edit', [NotesWebController::class, 'retired'])->whereUuid('record')->name('notes.edit');
});

<?php

use Illuminate\Support\Facades\Route;
use Kampilo\Notes\Http\NotesWebController;

Route::middleware(['web', 'kampilo.web'])->prefix('organisations/{organisation}/notes')->whereUuid('organisation')->group(function (): void {
    Route::get('/', [NotesWebController::class, 'index'])->name('notes.index');
    Route::get('/create', [NotesWebController::class, 'create'])->name('notes.create');
    Route::post('/', [NotesWebController::class, 'store'])->name('notes.store');
    Route::get('/{record}', [NotesWebController::class, 'show'])->whereUuid('record')->name('notes.show');
    Route::get('/{record}/edit', [NotesWebController::class, 'edit'])->whereUuid('record')->name('notes.edit');
    Route::patch('/{record}', [NotesWebController::class, 'update'])->whereUuid('record')->name('notes.update');
    Route::delete('/{record}', [NotesWebController::class, 'destroy'])->whereUuid('record')->name('notes.archive');
});

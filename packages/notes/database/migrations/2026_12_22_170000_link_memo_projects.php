<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('notes_revision_projects', function (Blueprint $table): void {
            $table->uuid('organisation_id');
            $table->uuid('page');
            $table->uuid('revision');
            $table->uuid('project_id');
            $table->primary(['organisation_id', 'page', 'revision']);
            $table->foreign(['organisation_id', 'page', 'revision'], 'notes_project_revision_fk')
                ->references(['organisation_id', 'page', 'id'])->on('notes_revisions');
            $table->index(['organisation_id', 'project_id'], 'notes_project_lookup');
        });
    }

    public function down(): void
    {
        // Keep links and history intact when rolling back application code.
    }
};

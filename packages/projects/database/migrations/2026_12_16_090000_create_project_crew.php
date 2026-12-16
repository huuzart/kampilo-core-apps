<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('project_crew', function (Blueprint $table): void {
            $table->uuid('public_id')->primary();
            $table->uuid('organisation_id');
            $table->uuid('project_id');
            $table->uuid('contact_id');
            $table->date('starts_on')->nullable();
            $table->date('ends_on')->nullable();
            $table->timestamp('archived_at')->nullable();
            $table->unsignedInteger('version')->default(1);
            $table->timestamps();
            $table->unique(['organisation_id', 'project_id', 'contact_id'], 'crew_contact_scope');
            $table->unique(['organisation_id', 'project_id', 'public_id'], 'crew_participant_scope');
            $table->index(['organisation_id', 'project_id', 'archived_at', 'public_id'], 'crew_listing_scope');
            $table->foreign(['organisation_id', 'project_id'], 'crew_project_fk')
                ->references(['organisation_id', 'public_id'])->on('projects')->restrictOnDelete();
        });
        Schema::create('project_crew_apps', function (Blueprint $table): void {
            $table->uuid('organisation_id');
            $table->uuid('project_id');
            $table->uuid('participant_id');
            $table->string('app_id', 100);
            $table->boolean('enabled');
            $table->timestamps();
            $table->primary(['organisation_id', 'project_id', 'participant_id', 'app_id'], 'crew_app_scope');
            $table->foreign(['organisation_id', 'project_id', 'participant_id'], 'crew_app_participant_fk')
                ->references(['organisation_id', 'project_id', 'public_id'])->on('project_crew')->restrictOnDelete();
            $table->foreign(['organisation_id', 'project_id', 'app_id'], 'crew_app_project_fk')
                ->references(['organisation_id', 'project_id', 'app_id'])->on('project_apps')->restrictOnDelete();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('project_crew_apps');
        Schema::dropIfExists('project_crew');
    }
};

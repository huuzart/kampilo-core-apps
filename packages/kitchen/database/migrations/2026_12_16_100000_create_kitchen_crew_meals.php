<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;
use Kampilo\Contracts\PermissionSynchronizer;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('kitchen_crew_settings', function (Blueprint $table): void {
            $table->uuid('organisation_id');
            $table->uuid('project_id');
            $table->string('mode', 16);
            $table->boolean('mode_confirmed')->default(false);
            $table->unsignedInteger('version');
            $table->primary(['organisation_id', 'project_id']);
            $table->foreign(['organisation_id', 'project_id'], 'crew_kitchen_settings_fk')
                ->references(['organisation_id', 'public_id'])->on('projects')->restrictOnDelete();
        });
        Schema::create('kitchen_crew_extras', function (Blueprint $table): void {
            $table->uuid('organisation_id');
            $table->uuid('project_id');
            $table->string('meal', 36);
            $table->unsignedInteger('amount');
            $table->primary(['organisation_id', 'project_id', 'meal']);
            $table->foreign(['organisation_id', 'project_id'], 'crew_kitchen_extras_fk')
                ->references(['organisation_id', 'public_id'])->on('projects')->restrictOnDelete();
        });
        Schema::create('kitchen_crew_attendance', function (Blueprint $table): void {
            $table->uuid('organisation_id');
            $table->uuid('project_id');
            $table->uuid('participant_id');
            $table->string('meal', 36);
            $table->boolean('present');
            $table->primary(['organisation_id', 'project_id', 'participant_id', 'meal'], 'crew_kitchen_attend_pk');
            $table->foreign(['organisation_id', 'project_id', 'participant_id'], 'crew_kitchen_attend_fk')
                ->references(['organisation_id', 'project_id', 'public_id'])->on('project_crew')->restrictOnDelete();
        });
        Schema::create('kitchen_crew_links', function (Blueprint $table): void {
            $table->uuid('organisation_id');
            $table->uuid('project_id');
            $table->uuid('participant_id');
            $table->uuid('eater_id');
            $table->primary(['organisation_id', 'project_id', 'participant_id']);
            $table->unique(['organisation_id', 'project_id', 'eater_id'], 'crew_kitchen_eater_link_unique');
            $table->foreign(['organisation_id', 'project_id', 'participant_id'], 'crew_kitchen_links_fk')
                ->references(['organisation_id', 'project_id', 'public_id'])->on('project_crew')->restrictOnDelete();
        });

        app(PermissionSynchronizer::class)->synchronize('kampilo.kitchen');
    }

    public function down(): void
    {
        Schema::dropIfExists('kitchen_crew_links');
        Schema::dropIfExists('kitchen_crew_attendance');
        Schema::dropIfExists('kitchen_crew_extras');
        Schema::dropIfExists('kitchen_crew_settings');
    }
};

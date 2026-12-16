<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('kitchen_crew_preferences', function (Blueprint $table): void {
            $table->uuid('organisation_id');
            $table->uuid('project_id');
            $table->uuid('participant_id');
            $table->string('category', 8)->nullable();
            $table->unsignedInteger('version');
            $table->date('expires_on')->index();
            $table->primary(['organisation_id', 'project_id', 'participant_id'], 'crew_kitchen_preferences_pk');
            $table->foreign(['organisation_id', 'project_id', 'participant_id'], 'crew_kitchen_preferences_fk')
                ->references(['organisation_id', 'project_id', 'public_id'])->on('project_crew')->restrictOnDelete();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('kitchen_crew_preferences');
    }
};

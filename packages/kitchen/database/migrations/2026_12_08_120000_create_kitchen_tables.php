<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('kitchen_substances', function (Blueprint $table): void {
            $table->uuid('organisation_id');
            $table->string('substance_id', 40);
            $table->string('name', 100);
            $table->boolean('archived')->default(false);
            $table->unsignedInteger('version')->default(1);
            $table->primary(['organisation_id', 'substance_id']);
            $table->unique(['organisation_id', 'name']);
        });
        Schema::create('kitchen_contact_diets', function (Blueprint $table): void {
            $table->uuid('organisation_id');
            $table->uuid('contact_id');
            $table->text('details');
            $table->uuid('revision');
            $table->date('expires_on')->index();
            $table->primary(['organisation_id', 'contact_id']);
        });
        Schema::create('kitchen_meal_counts', function (Blueprint $table): void {
            $table->uuid('organisation_id');
            $table->uuid('project_id');
            $table->string('meal', 35);
            $table->unsignedInteger('ordinary')->nullable();
            $table->unsignedInteger('version');
            $table->primary(['organisation_id', 'project_id', 'meal']);
        });
        Schema::create('kitchen_eaters', function (Blueprint $table): void {
            $table->uuid('id')->primary();
            $table->uuid('organisation_id');
            $table->uuid('project_id');
            $table->uuid('contact_id');
            $table->text('confirmed');
            $table->unsignedInteger('version');
            $table->uuid('revision');
            $table->uuid('profile_revision')->nullable();
            $table->date('expires_on')->index();
            $table->boolean('child');
            $table->unique(['organisation_id', 'project_id', 'contact_id'], 'kitchen_eater_contact');
            $table->unique(['organisation_id', 'project_id', 'id'], 'kitchen_eater_scope');
        });
        Schema::create('kitchen_eater_meals', function (Blueprint $table): void {
            $table->uuid('organisation_id');
            $table->uuid('project_id');
            $table->uuid('eater_id');
            $table->string('meal', 35);
            $table->boolean('present');
            $table->primary(['organisation_id', 'project_id', 'eater_id', 'meal'], 'kitchen_attendance_scope');
            $table->foreign(['organisation_id', 'project_id', 'eater_id'], 'kitchen_attendance_eater')
                ->references(['organisation_id', 'project_id', 'id'])->on('kitchen_eaters')->cascadeOnDelete();
        });
        Schema::create('kitchen_project_retention', function (Blueprint $table): void {
            $table->uuid('organisation_id');
            $table->uuid('project_id');
            $table->date('expires_on');
            $table->date('renewed_on')->nullable();
            $table->primary(['organisation_id', 'project_id']);
            $table->index(['organisation_id', 'expires_on']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('kitchen_project_retention');
        Schema::dropIfExists('kitchen_eater_meals');
        Schema::dropIfExists('kitchen_eaters');
        Schema::dropIfExists('kitchen_meal_counts');
        Schema::dropIfExists('kitchen_contact_diets');
        Schema::dropIfExists('kitchen_substances');
    }
};

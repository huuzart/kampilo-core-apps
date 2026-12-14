<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;
use Kampilo\Contracts\PermissionRegistry;
use Kampilo\Contracts\PermissionSynchronizer;
use Kampilo\Kitchen\RosterPermissions;

return new class extends Migration
{
    public function up(): void
    {
        // The DEV publisher runs this candidate migration from the active predecessor.
        require_once __DIR__.'/../../src/RosterPermissions.php';
        app(PermissionRegistry::class)->register('kampilo.kitchen', RosterPermissions::additions());

        Schema::table('kitchen_eaters', function (Blueprint $table): void {
            $table->boolean('default_present')->default(true);
            $table->boolean('legacy_counted')->default(true);
            $table->string('meal_choice', 20)->default('unknown');
        });
        Schema::create('kitchen_roster_sources', function (Blueprint $table): void {
            $table->uuid('organisation_id');
            $table->uuid('project_id');
            $table->dateTime('confirmed_at');
            $table->primary(['organisation_id', 'project_id']);
        });
        Schema::create('kitchen_recipes', function (Blueprint $table): void {
            $table->uuid('organisation_id');
            $table->uuid('id');
            $table->unsignedInteger('version');
            $table->primary(['organisation_id', 'id']);
        });
        Schema::create('kitchen_recipe_versions', function (Blueprint $table): void {
            $table->uuid('organisation_id');
            $table->uuid('recipe_id');
            $table->unsignedInteger('version');
            $table->string('name', 120);
            $table->unsignedInteger('base_servings');
            $table->text('preparation');
            $table->primary(['organisation_id', 'recipe_id', 'version'], 'kitchen_recipe_version');
        });
        Schema::create('kitchen_ingredients', function (Blueprint $table): void {
            $table->uuid('organisation_id');
            $table->uuid('id');
            $table->string('name', 120);
            $table->string('name_key', 120);
            $table->primary(['organisation_id', 'id']);
            $table->unique(['organisation_id', 'name_key']);
        });
        Schema::create('kitchen_recipe_ingredients', function (Blueprint $table): void {
            $table->uuid('organisation_id');
            $table->uuid('recipe_id');
            $table->unsignedInteger('version');
            $table->unsignedSmallInteger('position');
            $table->uuid('ingredient_id');
            $table->decimal('amount', 12, 4);
            $table->string('unit', 12);
            $table->primary(['organisation_id', 'recipe_id', 'version', 'position'], 'kitchen_recipe_ingredient');
        });
        Schema::create('kitchen_planned_dishes', function (Blueprint $table): void {
            $table->uuid('organisation_id');
            $table->uuid('project_id');
            $table->uuid('id');
            $table->uuid('recipe_id');
            $table->unsignedInteger('recipe_version');
            $table->string('meal', 35);
            $table->unsignedInteger('fixed_servings')->nullable();
            $table->unsignedInteger('version');
            $table->dateTime('archived_at')->nullable();
            $table->primary(['organisation_id', 'project_id', 'id']);
            $table->index(['organisation_id', 'project_id', 'meal'], 'kitchen_planned_meal');
        });
        app(PermissionSynchronizer::class)->synchronize('kampilo.kitchen');
    }

    public function down(): void
    {
        // Keep confirmed rosters, recipe versions, and planned dishes when rolling code back.
    }
};

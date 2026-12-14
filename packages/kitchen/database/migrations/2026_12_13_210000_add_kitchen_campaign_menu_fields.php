<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('kitchen_planned_dishes', function (Blueprint $table): void {
            $table->string('portion_group', 12)->nullable();
            $table->string('course', 12)->nullable();
            $table->unsignedInteger('position')->nullable();
        });
        Schema::table('kitchen_recipe_versions', function (Blueprint $table): void {
            $table->json('equipment')->nullable();
        });
    }

    public function down(): void
    {
        // Retain recipe versions and project planning data when rolling code back.
    }
};

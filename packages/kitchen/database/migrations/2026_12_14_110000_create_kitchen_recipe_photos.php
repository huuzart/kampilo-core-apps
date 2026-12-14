<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('kitchen_recipe_photos', function (Blueprint $table): void {
            $table->uuid('organisation_id');
            $table->uuid('recipe_id');
            $table->unsignedInteger('version');
            $table->string('mime', 16)->nullable();
            $table->mediumText('image_base64')->nullable();
            $table->primary(['organisation_id', 'recipe_id', 'version']);
            $table->foreign(['organisation_id', 'recipe_id', 'version'], 'kitchen_recipe_photo_version')
                ->references(['organisation_id', 'recipe_id', 'version'])->on('kitchen_recipe_versions');
        });
    }

    public function down(): void
    {
        // Keep the photos of earlier recipe versions when rolling code back.
    }
};

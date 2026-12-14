<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('kitchen_recipe_versions', function (Blueprint $table): void {
            $table->json('preparation_rich_text')->nullable();
        });
    }

    public function down(): void
    {
        // Keep the content of existing versions when rolling code back.
    }
};

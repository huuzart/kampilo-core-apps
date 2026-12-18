<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('kitchen_service_plans', function (Blueprint $table): void {
            $table->uuid('organisation_id');
            $table->uuid('project_id');
            $table->string('meal', 35);
            $table->unsignedInteger('version');
            $table->longText('sealed');
            $table->date('expires_on')->index();
            $table->primary(['organisation_id', 'project_id', 'meal'], 'kitchen_service_pk');
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('kitchen_service_plans');
    }
};

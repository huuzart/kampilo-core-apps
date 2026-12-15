<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;
use Kampilo\Contracts\PermissionSynchronizer;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('kitchen_purchase_standards', function (Blueprint $table): void {
            $table->uuid('organisation_id');
            $table->uuid('id');
            $table->string('name', 120);
            $table->string('unit', 12);
            $table->decimal('needed', 16, 4);
            $table->unsignedInteger('version');
            $table->dateTime('archived_at')->nullable();
            $table->primary(['organisation_id', 'id']);
        });
        Schema::create('kitchen_purchases', function (Blueprint $table): void {
            $table->uuid('organisation_id');
            $table->uuid('project_id');
            $table->string('id', 54);
            $table->string('source', 8);
            $table->uuid('standard_id')->nullable();
            $table->string('name', 120)->nullable();
            $table->string('unit', 12);
            $table->decimal('needed', 16, 4)->nullable();
            $table->decimal('stock', 16, 4);
            $table->decimal('pack', 16, 4);
            $table->decimal('buy', 16, 4)->nullable();
            $table->decimal('bought', 16, 4);
            $table->unsignedInteger('version');
            $table->dateTime('archived_at')->nullable();
            $table->primary(['organisation_id', 'project_id', 'id']);
            $table->unique(['organisation_id', 'project_id', 'standard_id'], 'kitchen_purchase_standard_once');
        });
        app(PermissionSynchronizer::class)->synchronize('kampilo.kitchen');
    }

    public function down(): void
    {
        // Preserve project purchases and standards on code rollback.
    }
};

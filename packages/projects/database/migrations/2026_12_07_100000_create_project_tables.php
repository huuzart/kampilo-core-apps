<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('project_types', function (Blueprint $table): void {
            $table->uuid('public_id')->primary();
            $table->uuid('organisation_id');
            $table->string('name', 120);
            $table->json('default_app_ids');
            $table->unsignedInteger('version')->default(1);
            $table->timestamps();
            $table->unique(['organisation_id', 'public_id']);
            $table->unique(['organisation_id', 'name']);
            $table->foreign('organisation_id')->references('id')->on('organisations')->restrictOnDelete();
        });
        Schema::create('projects', function (Blueprint $table): void {
            $table->uuid('public_id')->primary();
            $table->uuid('organisation_id');
            $table->uuid('type_id');
            $table->string('name', 160);
            $table->date('starts_on');
            $table->date('ends_on');
            $table->string('status', 16);
            $table->string('location', 160)->nullable();
            $table->string('age_group', 100)->nullable();
            $table->text('notes')->nullable();
            $table->unsignedBigInteger('created_by');
            $table->uuid('submission_id');
            $table->char('submission_fingerprint', 64);
            $table->unsignedInteger('version')->default(1);
            $table->timestamp('archived_at')->nullable();
            $table->timestamps();
            $table->unique(['organisation_id', 'public_id']);
            $table->index(['organisation_id', 'archived_at', 'starts_on', 'public_id'], 'projects_scope_order');
            $table->unique(['organisation_id', 'created_by', 'submission_id'], 'projects_submission_scope');
            $table->foreign(['organisation_id', 'type_id'])->references(['organisation_id', 'public_id'])->on('project_types')->restrictOnDelete();
        });
        Schema::create('project_apps', function (Blueprint $table): void {
            $table->uuid('organisation_id');
            $table->uuid('project_id');
            $table->string('app_id', 100);
            $table->boolean('enabled');
            $table->timestamps();
            $table->primary(['organisation_id', 'project_id', 'app_id']);
            $table->foreign(['organisation_id', 'project_id'])->references(['organisation_id', 'public_id'])->on('projects')->restrictOnDelete();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('project_apps');
        Schema::dropIfExists('projects');
        Schema::dropIfExists('project_types');
    }
};

<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('project_role_assignments', function (Blueprint $table): void {
            $table->uuid('public_id')->primary();
            $table->uuid('organisation_id');
            $table->uuid('project_id');
            $table->string('app_id', 100);
            $table->string('subject_kind', 10);
            $table->uuid('subject_id');
            $table->string('role_key', 100);
            $table->boolean('enabled');
            $table->unsignedInteger('version');
            $table->timestamps();
            $table->unique(['organisation_id', 'project_id', 'app_id', 'subject_kind', 'subject_id'], 'project_role_subject');
            $table->index(['organisation_id', 'app_id', 'subject_kind', 'subject_id'], 'project_role_actor');
            $table->foreign(['organisation_id', 'project_id'])->references(['organisation_id', 'public_id'])->on('projects')->restrictOnDelete();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('project_role_assignments');
    }
};

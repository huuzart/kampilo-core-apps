<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('notes_write_locks', function (Blueprint $table): void {
            $table->uuid('organisation_id')->primary();
            $table->timestamps();
            $table->foreign('organisation_id')->references('id')->on('organisations')->restrictOnDelete();
        });
        Schema::create('notes_records', function (Blueprint $table) {
            $table->uuid('public_id')->primary();
            $table->uuid('organisation_id');
            $table->string('title', 160);
            $table->string('status', 16)->default('active');
            $table->unsignedInteger('version')->default(1);
            $table->text('internal_note')->nullable();
            $table->timestamps();
            $table->timestamp('archived_at')->nullable();
            $table->unique(['organisation_id', 'public_id']);
            $table->index(['organisation_id', 'status', 'created_at', 'public_id'], 'notes_scope_status_order');
            $table->foreign('organisation_id')->references('id')->on('organisations')->restrictOnDelete();
        });
        Schema::create('notes_idempotency_keys', function (Blueprint $table) {
            $table->id();
            $table->uuid('organisation_id');
            $table->unsignedBigInteger('actor_id');
            $table->string('operation', 40);
            $table->char('key_hash', 64);
            $table->char('payload_hash', 64);
            $table->uuid('result_public_id');
            $table->timestamps();
            $table->unique(['organisation_id', 'actor_id', 'operation', 'key_hash'], 'notes_idempotency_scope');
            $table->foreign(['organisation_id', 'result_public_id'], 'notes_idempotency_result')
                ->references(['organisation_id', 'public_id'])->on('notes_records')->restrictOnDelete();
            $table->foreign('actor_id')->references('id')->on('users')->restrictOnDelete();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('notes_idempotency_keys');
        Schema::dropIfExists('notes_records');
        Schema::dropIfExists('notes_write_locks');
    }
};

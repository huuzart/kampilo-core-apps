<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (! Schema::hasColumn('notes_records', 'internal_note_rich_text')) {
            Schema::table('notes_records', fn (Blueprint $table) => $table->json('internal_note_rich_text')->nullable());
        }
        if (! Schema::hasColumn('notes_records', 'internal_note_rich_text_schema_version')) {
            Schema::table('notes_records', fn (Blueprint $table) => $table->unsignedSmallInteger('internal_note_rich_text_schema_version')->nullable());
        }
    }

    public function down(): void
    {
        if (Schema::hasColumn('notes_records', 'internal_note_rich_text') && DB::table('notes_records')->whereNotNull('internal_note_rich_text')->exists()) {
            throw new RuntimeException('NOTES_RICH_TEXT_ROLLBACK_REQUIRES_DATA_PRESERVATION');
        }
        foreach (['internal_note_rich_text', 'internal_note_rich_text_schema_version'] as $column) {
            if (Schema::hasColumn('notes_records', $column)) {
                Schema::table('notes_records', fn (Blueprint $table) => $table->dropColumn($column));
            }
        }
    }
};

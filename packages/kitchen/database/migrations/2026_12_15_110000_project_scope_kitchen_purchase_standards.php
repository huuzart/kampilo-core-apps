<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Query\JoinClause;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (! Schema::hasTable('kitchen_project_purchase_standards')) {
            Schema::create('kitchen_project_purchase_standards', function (Blueprint $table): void {
                $table->uuid('organisation_id');
                $table->uuid('project_id');
                $table->uuid('id');
                $table->string('name', 120);
                $table->string('unit', 12);
                $table->decimal('needed', 16, 4);
                $table->unsignedInteger('version');
                $table->dateTime('archived_at')->nullable();
                $table->primary(['organisation_id', 'project_id', 'id'], 'kitchen_project_purchase_standards_pk');
            });
        }

        DB::table('kitchen_project_purchase_standards')->insertUsing(
            ['organisation_id', 'project_id', 'id', 'name', 'unit', 'needed', 'version', 'archived_at'],
            DB::table('kitchen_purchases as purchase')
                ->join('kitchen_purchase_standards as standard', fn (JoinClause $join) => $join
                    ->on('standard.organisation_id', '=', 'purchase.organisation_id')->on('standard.id', '=', 'purchase.standard_id'))
                ->leftJoin('kitchen_project_purchase_standards as copied', fn (JoinClause $join) => $join
                    ->on('copied.organisation_id', '=', 'purchase.organisation_id')->on('copied.project_id', '=', 'purchase.project_id')
                    ->on('copied.id', '=', 'standard.id'))
                ->where('purchase.source', 'project')->whereNull('copied.id')
                ->select('purchase.organisation_id', 'purchase.project_id', 'standard.id', 'standard.name', 'standard.unit',
                    'standard.needed', 'standard.version', 'standard.archived_at')
                ->distinct(),
        );
    }

    public function down(): void
    {
        // Keep the copied and new standards available across code rollbacks.
    }
};

<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;
use Kampilo\Contracts\PermissionSynchronizer;

return new class extends Migration
{
    public function up(): void
    {
        if (! Schema::hasTable('notes_pages')) {
            Schema::create('notes_pages', function (Blueprint $t) {
                $t->uuid('organisation_id');
                $t->uuid('id');
                $t->uuid('parent')->nullable();
                $t->uuid('batch')->nullable();
                $t->uuid('published')->nullable();
                $t->uuid('draft')->nullable();
                $t->integer('position');
                $t->integer('version');
                $t->longText('rules');
                $t->primary(['organisation_id', 'id']);
                $t->foreign(['organisation_id', 'parent'])->references(['organisation_id', 'id'])->on('notes_pages');
            });
        }
        foreach (['notes_revisions', 'notes_bookmarks'] as $name) {
            if (Schema::hasTable($name)) {
                continue;
            }
            Schema::create($name, function (Blueprint $t) use ($name) {
                $t->uuid('organisation_id');
                $t->uuid('page');
                $t->unsignedBigInteger('actor');
                $t->foreign(['organisation_id', 'page'])->references(['organisation_id', 'id'])->on('notes_pages');
                if ($name === 'notes_revisions') {
                    $t->uuid('id');
                    $t->string('title', 160);
                    $t->string('icon', 32)->nullable();
                    $t->string('owner')->nullable();
                    $t->string('labels')->nullable();
                    $t->longText('article');
                    $t->longText('plaintext');
                    $t->integer('version');
                    $t->timestamp('created_at');
                    $t->primary(['organisation_id', 'page', 'id']);
                } else {
                    $t->boolean('star')->default(false);
                    $t->timestamp('seen')->nullable();
                    $t->primary(['organisation_id', 'page', 'actor']);
                }
            });
        }
        app(PermissionSynchronizer::class)->synchronize('kampilo.notes');
    }

    public function down(): void
    {
        // Preserve all revisions and assignments during a code rollback.
    }
};

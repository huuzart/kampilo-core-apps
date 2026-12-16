<?php

use Illuminate\Database\Migrations\Migration;
use Kampilo\Contracts\PermissionSynchronizer;

return new class extends Migration
{
    public function up(): void
    {
        app(PermissionSynchronizer::class)->synchronize('kampilo.projects');
    }

    public function down(): void
    {
        // Keep permission registrations and existing grants on code rollback.
    }
};

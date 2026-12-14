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
        // Registrations and any subsequent grants are retained on code rollback.
    }
};

<?php

namespace Kampilo\Kitchen;

use Illuminate\Console\Command;

final class PurgeExpiredDiets extends Command
{
    protected $signature = 'kitchen:purge-expired-diets';

    protected $description = 'Verwijder voedingsprofielen waarvan de bewaartermijn is verstreken.';

    public function handle(KitchenRetention $retention): int
    {
        while ($retention->purge() > 0) {
            // Bounded deletes keep individual write locks short.
        }

        return self::SUCCESS;
    }
}

<?php

namespace Kampilo\Kitchen;

use Illuminate\Database\Query\Builder;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;
use Kampilo\Contracts\ExecutionContext;
use Kampilo\Contracts\MutationRecorder;
use Symfony\Component\Uid\Uuid;

final class Substances
{
    private const START = [
        'gluten-grains' => 'Glutenbevattende granen',
        'crustaceans' => 'Schaaldieren',
        'eggs' => 'Eieren',
        'fish' => 'Vis',
        'peanuts' => 'Pinda’s',
        'soy' => 'Soja',
        'milk' => 'Melk',
        'tree-nuts' => 'Noten',
        'celery' => 'Selderij',
        'mustard' => 'Mosterd',
        'sesame' => 'Sesam',
        'sulphites' => 'Zwaveldioxide en sulfieten',
        'lupin' => 'Lupine',
        'molluscs' => 'Weekdieren',
    ];

    public function __construct(private KitchenAccess $access, private MutationRecorder $audit) {}

    /** @return array<string,array{id:string,name:string,archived:bool,version:int}> */
    public function catalog(ExecutionContext $context): array
    {
        $items = [];
        foreach (self::START as $id => $name) {
            $items[$id] = ['id' => $id, 'name' => $name, 'archived' => false, 'version' => 0];
        }
        foreach ($this->rows($context)->get() as $row) {
            $items[$row->substance_id] = ['id' => $row->substance_id, 'name' => $row->name, 'archived' => (bool) $row->archived, 'version' => (int) $row->version];
        }

        return $items;
    }

    /** @return list<array{id:string,name:string,archived:bool,version:int}> */
    public function listing(ExecutionContext $context): array
    {
        $this->access->organisation($context, KitchenAccess::SUBSTANCES);

        return array_values($this->catalog($context));
    }

    public function create(ExecutionContext $context, string $name): string
    {
        return DB::transaction(function () use ($context, $name): string {
            DietDetails::lock($context);
            $this->access->organisation($context, KitchenAccess::SUBSTANCES);
            $items = $this->catalog($context);
            if (array_any($items, fn (array $item): bool => Str::lower($item['name']) === Str::lower($name))) {
                throw ValidationException::withMessages(['name' => 'Deze stof staat al in de basislijst.']);
            }
            abort_unless(count($items) < 150, 409, 'kitchen_substance_capacity');
            $id = (string) Str::uuid7();
            $this->rows($context)->insert(['organisation_id' => $context->organisationId, 'substance_id' => $id, 'name' => $name, 'archived' => false, 'version' => 1]);
            $this->audit->record($context, 'kitchen.substances.created', $id, 1, ['substance']);

            return $id;
        });
    }

    public function setArchived(ExecutionContext $context, string $id, bool $archive, int $version): void
    {
        DB::transaction(function () use ($context, $id, $archive, $version): void {
            DietDetails::lock($context);
            $this->access->organisation($context, KitchenAccess::SUBSTANCES);
            $item = $this->catalog($context)[$id] ?? null;
            abort_if($item === null, 404);
            abort_unless($item['version'] === $version, 409, 'kitchen_version_conflict');
            if ($item['archived'] === $archive) {
                return;
            }
            $this->rows($context)->updateOrInsert(['organisation_id' => $context->organisationId, 'substance_id' => $id],
                ['name' => $item['name'], 'archived' => $archive, 'version' => $version + 1]);
            $resource = isset(self::START[$id])
                ? Uuid::v5(Uuid::fromString('6ba7b811-9dad-11d1-80b4-00c04fd430c8'), 'https://kampilo.be/contracts/kitchen/substances/'.$id)->toRfc4122()
                : $id;
            $this->audit->record($context, 'kitchen.substances.changed', $resource, $version + 1, ['archived']);
        });
    }

    private function rows(ExecutionContext $context): Builder
    {
        return DB::table('kitchen_substances')->where('organisation_id', $context->organisationId);
    }
}

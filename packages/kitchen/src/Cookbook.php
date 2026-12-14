<?php

namespace Kampilo\Kitchen;

use Illuminate\Database\Query\Builder;
use Illuminate\Database\Query\JoinClause;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;
use Kampilo\Contracts\ExecutionContext;
use Kampilo\Contracts\MutationRecorder;
use Kampilo\Contracts\RichText\RichTextDocument;
use Kampilo\Contracts\RichText\RichTextFailure;
use Kampilo\Contracts\RichText\RichTextLimits;
use stdClass;

final class Cookbook
{
    private const PREPARATION_LIMIT = 10000;

    private const PHOTO_TYPES = [IMAGETYPE_JPEG => 'image/jpeg', IMAGETYPE_PNG => 'image/png', IMAGETYPE_WEBP => 'image/webp'];

    public const PHOTO_BASE64_LIMIT = 2796204;

    public const UNITS = ['g', 'kg', 'ml', 'l', 'stuks', 'el', 'tl', 'pot', 'pak', 'blik', 'zak', 'fles', 'doos'];

    public function __construct(private KitchenAccess $access, private MutationRecorder $audit) {}

    /** @return list<array{id:string,name:string,version:int,baseServings:int}> */
    public function choices(ExecutionContext $context): array
    {
        return array_values($this->recipes($context)->join('kitchen_recipe_versions as rv', function (JoinClause $join): void {
            $join->on('rv.organisation_id', '=', 'kitchen_recipes.organisation_id')
                ->on('rv.recipe_id', '=', 'kitchen_recipes.id')->on('rv.version', '=', 'kitchen_recipes.version');
        })->orderBy('rv.name')->orderBy('kitchen_recipes.id')
            ->get(['kitchen_recipes.id', 'rv.name', 'rv.version', 'rv.base_servings'])
            ->map(static fn (stdClass $row): array => [
                'id' => (string) $row->id, 'name' => (string) $row->name,
                'version' => (int) $row->version, 'baseServings' => (int) $row->base_servings,
            ])->all());
    }

    /** @return array{id:string,name:string,version:int,baseServings:int,preparation:string,preparationRichText:array<string,mixed>|null,ingredients:list<array{id:string,name:string,amount:string,unit:string}>,equipment:list<array{name:string,quantity:int}>} */
    public function version(ExecutionContext $context, string $recipe, int $version): array
    {
        $row = $this->versions($context, $recipe)->where('version', $version)->first();
        abort_if($row === null, 404);
        $ingredients = DB::table('kitchen_recipe_ingredients as ri')
            ->join('kitchen_ingredients as i', fn (JoinClause $join) => $join->on('i.organisation_id', '=', 'ri.organisation_id')->on('i.id', '=', 'ri.ingredient_id'))
            ->where('ri.organisation_id', $context->organisationId)->where('ri.recipe_id', $recipe)->where('ri.version', $version)
            ->orderBy('ri.position')->get(['i.id', 'i.name', 'ri.amount', 'ri.unit'])
            ->map(static fn (stdClass $item): array => [
                'id' => (string) $item->id, 'name' => (string) $item->name, 'amount' => (string) $item->amount, 'unit' => (string) $item->unit,
            ])->all();

        /** @var list<array{name:string,quantity:int}> $equipment */
        $equipment = $row->equipment === null ? [] : json_decode($row->equipment, true, flags: JSON_THROW_ON_ERROR);

        return ['id' => $recipe, 'name' => (string) $row->name, 'version' => $version, 'baseServings' => (int) $row->base_servings,
            'preparation' => (string) $row->preparation,
            'preparationRichText' => $row->preparation_rich_text === null ? null : json_decode($row->preparation_rich_text, true, flags: JSON_THROW_ON_ERROR),
            'ingredients' => array_values($ingredients), 'equipment' => $equipment];
    }

    public function hasPhoto(ExecutionContext $context, string $recipe, int $version): bool
    {
        return $this->latestPhotoChange($context, $recipe, $version)->value('mime') !== null;
    }

    /** @return array{mime:string,bytes:string} */
    public function photo(ExecutionContext $context, string $recipe, int $version): array
    {
        $this->access->organisation($context, KitchenAccess::RECIPES);
        abort_unless($this->versions($context, $recipe)->where('version', $version)->exists(), 404);
        $photo = $this->latestPhotoChange($context, $recipe, $version)->first(['mime', 'image_base64']);
        abort_if($photo === null || ! is_string($photo->image_base64) || ! is_string($photo->mime) || ! in_array($photo->mime, self::PHOTO_TYPES, true), 404);
        $bytes = base64_decode($photo->image_base64, true);
        abort_if($bytes === false, 404);

        return ['mime' => $photo->mime, 'bytes' => $bytes];
    }

    /** @param array{name:string,baseServings:int,preparation?:string,preparationRichText?:array<string,mixed>,ingredients:list<array{name:string,amount:string,unit:string}>,equipment?:list<array{name:string,quantity:int}>,version:int,photo?:?string} $input */
    public function save(ExecutionContext $context, string $recipe, array $input): int
    {
        return DB::transaction(function () use ($context, $recipe, $input): int {
            DietDetails::lock($context);
            $this->access->organisation($context, KitchenAccess::RECIPES);
            $head = $this->recipes($context)->where('id', $recipe)->first();
            $current = (int) ($head->version ?? 0);
            abort_unless($input['version'] === $current, 409, 'kitchen_version_conflict');
            $next = $current + 1;
            $ids = ['organisation_id' => $context->organisationId, 'recipe_id' => $recipe, 'version' => $next];
            $previous = $this->versions($context, $recipe)->where('version', $current)->first(['equipment', 'preparation', 'preparation_rich_text']);
            $equipment = isset($input['equipment']) ? json_encode($input['equipment'], JSON_THROW_ON_ERROR) : ($previous->equipment ?? null);
            $preparation = $input['preparation'] ?? '';
            $rich = ($previous->preparation ?? null) === $preparation ? $previous->preparation_rich_text : null;
            if (isset($input['preparationRichText'])) {
                $document = self::preparationDocument($input['preparationRichText']);
                $preparation = $document->toPlainText();
                $rich = json_encode($document->toEnvelope(), JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE);
            }
            $this->versions($context, $recipe)->insert($ids + ['name' => $input['name'], 'base_servings' => $input['baseServings'],
                'preparation' => $preparation, 'preparation_rich_text' => $rich, 'equipment' => $equipment]);
            if (array_key_exists('photo', $input)) {
                $photo = $input['photo'];
                DB::table('kitchen_recipe_photos')->insert($ids + ['mime' => $photo === null ? null : self::photoMime($photo), 'image_base64' => $photo]);
            }
            foreach ($input['ingredients'] as $position => $item) {
                $key = mb_strtolower($item['name']);
                $names = DB::table('kitchen_ingredients')->where('organisation_id', $context->organisationId);
                $found = (clone $names)->where('name_key', $key)->value('id');
                if ($found === null) {
                    $found = (string) Str::uuid7();
                    $names->insert(['organisation_id' => $context->organisationId, 'id' => $found, 'name' => $item['name'], 'name_key' => $key]);
                }
                DB::table('kitchen_recipe_ingredients')->insert($ids + ['position' => $position, 'ingredient_id' => $found,
                    'amount' => $item['amount'], 'unit' => $item['unit']]);
            }
            $this->recipes($context)->updateOrInsert(['organisation_id' => $context->organisationId, 'id' => $recipe], ['version' => $next]);
            $this->audit->record($context, 'kitchen.recipe.version_saved', $recipe, $next, ['recipe']);

            return $next;
        });
    }

    private static function photoMime(string $photo): string
    {
        $bytes = base64_decode($photo, true);
        $size = $bytes !== false && strlen($bytes) <= 2097152 && base64_encode($bytes) === $photo && $bytes !== ''
            ? @getimagesizefromstring($bytes) : false;
        if ($size === false || ! isset(self::PHOTO_TYPES[$size[2]]) || min($size[0], $size[1]) < 1 || max($size[0], $size[1]) > 4096) {
            throw ValidationException::withMessages(['photo' => 'Kies een JPG-, PNG- of WebP-foto van maximaal 2 MB en 4096 pixels per zijde.']);
        }

        return self::PHOTO_TYPES[$size[2]];
    }

    private function latestPhotoChange(ExecutionContext $context, string $recipe, int $version): Builder
    {
        return DB::table('kitchen_recipe_photos')->where('organisation_id', $context->organisationId)
            ->where('recipe_id', $recipe)->where('version', '<=', $version)->orderByDesc('version');
    }

    /** @param array<string,mixed> $input */
    private static function preparationDocument(array $input): RichTextDocument
    {
        try {
            $document = RichTextDocument::fromEnvelope($input, 'standard', new RichTextLimits(maxTextCharacters: self::PREPARATION_LIMIT));
        } catch (RichTextFailure) {
            throw ValidationException::withMessages(['preparationRichText' => 'De opmaak van de bereiding is ongeldig of de tekst is te lang.']);
        }
        $text = $document->toPlainText();
        if (trim($text) === '' || mb_strlen($text) > self::PREPARATION_LIMIT) {
            throw ValidationException::withMessages(['preparationRichText' => 'Vul de bereiding in met maximaal 10.000 tekens.']);
        }

        return $document;
    }

    private function recipes(ExecutionContext $context): Builder
    {
        return DB::table('kitchen_recipes')->where('kitchen_recipes.organisation_id', $context->organisationId);
    }

    private function versions(ExecutionContext $context, string $recipe): Builder
    {
        return DB::table('kitchen_recipe_versions')->where('organisation_id', $context->organisationId)->where('recipe_id', $recipe);
    }
}

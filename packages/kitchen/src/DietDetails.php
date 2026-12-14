<?php

namespace Kampilo\Kitchen;

use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Validator;
use Illuminate\Validation\ValidationException;
use Kampilo\Contracts\ExecutionContext;

final class DietDetails
{
    public const WISHES = ['vegetarian', 'vegan', 'halal', 'other'];

    public const EMPTY = ['wishes' => [], 'otherWish' => null, 'needs' => [], 'instruction' => null];

    public function __construct(private Substances $substances) {}

    public static function lock(ExecutionContext $context): void
    {
        abort_unless(DB::table('organisations')->where('id', $context->organisationId)->where('status', 'active')->lockForUpdate()->first() !== null, 404);
    }

    /** @param array<string,mixed> $input
     * @param  array<string,mixed>  $previous
     * @return array<string,mixed>
     */
    public function validate(ExecutionContext $context, array $input, array $previous, bool $requireNeed): array
    {
        $details = Validator::make($input, [
            'wishes' => ['present', 'array', 'list', 'max:4'],
            'wishes.*' => ['required', 'in:'.implode(',', self::WISHES), 'distinct:strict'],
            'otherWish' => ['nullable', 'string', 'max:120'],
            'needs' => ['present', 'array', 'list', 'max:25'],
            'needs.*' => ['required', 'array:substance,type,name'],
            'needs.*.substance' => ['required', 'string', 'max:40'],
            'needs.*.type' => ['required', 'in:allergy,intolerance'],
            'instruction' => ['nullable', 'string', 'max:400'],
        ])->validate() + ['otherWish' => null, 'instruction' => null];
        if (($requireNeed || $details['instruction'] !== null) && $details['wishes'] === [] && $details['needs'] === []) {
            throw ValidationException::withMessages(['needs' => 'Kies een eetwens of selecteer een stof met allergie of intolerantie.']);
        }
        if (in_array('other', $details['wishes'], true) !== ($details['otherWish'] !== null)) {
            throw ValidationException::withMessages(['otherWish' => 'Licht alleen een andere eetwens hier toe.']);
        }

        $catalog = $this->substances->catalog($context);
        $seen = [];
        foreach ($details['needs'] as $index => $need) {
            $item = $catalog[$need['substance']] ?? null;
            $key = $need['substance'].':'.$need['type'];
            $alreadyLinked = array_any($previous['needs'], fn (array $old): bool => $old['substance'] === $need['substance'] && $old['type'] === $need['type']);
            if ($item === null || ($item['archived'] && ! $alreadyLinked) || isset($seen[$key])) {
                throw ValidationException::withMessages(['needs' => 'Kies bestaande, actieve stoffen zonder dubbele koppelingen.']);
            }
            $seen[$key] = true;
            $details['needs'][$index] = ['substance' => $item['id'], 'name' => $item['name'], 'type' => $need['type']];
        }

        return $details;
    }

    /** @param array<string,mixed> $details */
    public static function seal(array $details): string
    {
        return Crypt::encryptString(json_encode($details, JSON_THROW_ON_ERROR));
    }

    /** @return array<string,mixed> */
    public static function reveal(string $sealed): array
    {
        return json_decode(Crypt::decryptString($sealed), true, 12, JSON_THROW_ON_ERROR);
    }
}

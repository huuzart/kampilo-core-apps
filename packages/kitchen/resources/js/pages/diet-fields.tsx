import { Button } from '@kampilo/ui/components/button';
import { Input } from '@kampilo/ui/components/input';
import { Label } from '@kampilo/ui/components/label';
import { useId, useState } from 'react';
import { wishes, type Diet, type Need, type Substance } from './shared';

export const selectClass =
    'min-h-11 w-full rounded-md border bg-background px-2 text-sm';

export function DietFields({
    data,
    substances,
    onChange,
}: {
    data: Diet;
    substances: Substance[];
    onChange: (data: Diet) => void;
}) {
    const id = useId();
    const [selection, setSelection] = useState<Record<Need['type'], string>>({
        allergy: '',
        intolerance: '',
    });
    return (
        <div className="space-y-5">
            <fieldset className="space-y-2">
                <legend className="font-semibold">Eetwensen</legend>
                <div className="flex flex-wrap gap-3">
                    {Object.entries(wishes).map(([key, label]) => {
                        const wish = key as keyof typeof wishes;
                        return (
                            <label
                                key={key}
                                className="flex min-h-11 items-center gap-2 text-sm"
                            >
                                <input
                                    type="checkbox"
                                    checked={data.wishes.includes(wish)}
                                    onChange={(event) => {
                                        onChange({
                                            ...data,
                                            wishes: event.target.checked
                                                ? [...data.wishes, wish]
                                                : data.wishes.filter(
                                                      (item) => item !== wish,
                                                  ),
                                            otherWish:
                                                !event.target.checked &&
                                                wish === 'other'
                                                    ? null
                                                    : data.otherWish,
                                        });
                                    }}
                                />
                                {label}
                            </label>
                        );
                    })}
                </div>
                {data.wishes.includes('other') && (
                    <div className="space-y-2">
                        <Label htmlFor={id + '-other'}>Andere eetwens</Label>
                        <Input
                            id={id + '-other'}
                            required
                            maxLength={120}
                            value={data.otherWish ?? ''}
                            onChange={(event) =>
                                onChange({
                                    ...data,
                                    otherWish: event.target.value,
                                })
                            }
                        />
                    </div>
                )}
            </fieldset>
            {(['allergy', 'intolerance'] as const).map((type) => {
                const label =
                    type === 'allergy' ? 'Allergieën' : 'Intoleranties';
                const active = substances.find(
                    (item) => item.id === selection[type] && !item.archived,
                );
                const alreadyLinked = data.needs.some(
                    (item) =>
                        item.substance === selection[type] &&
                        item.type === type,
                );
                return (
                    <fieldset key={type} className="space-y-3">
                        <legend className="font-semibold">{label}</legend>
                        <ul className="divide-y">
                            {data.needs
                                .filter((item) => item.type === type)
                                .map((item) => (
                                    <li
                                        className="flex items-center justify-between gap-2 py-2"
                                        key={item.substance}
                                    >
                                        <span className="text-sm">
                                            {item.name}
                                            {substances.find(
                                                (entry) =>
                                                    entry.id === item.substance,
                                            )?.archived
                                                ? ' · Gearchiveerd'
                                                : ''}
                                        </span>
                                        <Button
                                            type="button"
                                            variant="ghost"
                                            aria-label={
                                                'Verwijder ' +
                                                item.name +
                                                ' bij ' +
                                                label
                                            }
                                            onClick={() =>
                                                onChange({
                                                    ...data,
                                                    needs: data.needs.filter(
                                                        (entry) =>
                                                            entry !== item,
                                                    ),
                                                })
                                            }
                                        >
                                            Verwijderen
                                        </Button>
                                    </li>
                                ))}
                        </ul>
                        <div className="grid items-end gap-3 sm:grid-cols-[1fr_auto]">
                            <label className="grid gap-1">
                                Stof uit de basislijst
                                <select
                                    className={selectClass}
                                    value={selection[type]}
                                    onChange={(event) =>
                                        setSelection({
                                            ...selection,
                                            [type]: event.target.value,
                                        })
                                    }
                                >
                                    <option value="">Kies een stof</option>
                                    {substances
                                        .filter((item) => !item.archived)
                                        .map((item) => (
                                            <option
                                                key={item.id}
                                                value={item.id}
                                            >
                                                {item.name}
                                            </option>
                                        ))}
                                </select>
                            </label>
                            <Button
                                type="button"
                                variant="outline"
                                disabled={
                                    !active ||
                                    alreadyLinked ||
                                    data.needs.length >= 25
                                }
                                onClick={() => {
                                    if (active) {
                                        onChange({
                                            ...data,
                                            needs: [
                                                ...data.needs,
                                                {
                                                    substance: active.id,
                                                    name: active.name,
                                                    type,
                                                },
                                            ],
                                        });
                                        setSelection({
                                            ...selection,
                                            [type]: '',
                                        });
                                    }
                                }}
                            >
                                Stof toevoegen
                            </Button>
                        </div>
                    </fieldset>
                );
            })}
            <div className="space-y-2">
                <Label htmlFor={id + '-instruction'}>
                    Aanvullende keukeninstructie
                </Label>
                <Input
                    id={id + '-instruction'}
                    value={data.instruction ?? ''}
                    maxLength={400}
                    onChange={(event) =>
                        onChange({ ...data, instruction: event.target.value })
                    }
                />
            </div>
        </div>
    );
}

import { ModuleList } from '@kampilo/ui/components/module-overview';
import { BookOpen as ListIcon, FilePlus2 as AttentionIcon, FilePenLine as ReadyIcon } from 'lucide-react';
import { router } from '@inertiajs/react';
import { Button } from '@kampilo/ui/components/button';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogTitle,
} from '@kampilo/ui/components/dialog';
import { Input } from '@kampilo/ui/components/input';
import { MultilineField } from '@kampilo/ui/components/multiline-field';
import {
    emptyRichText,
    plainTextToRichText,
    richTextToPlainText,
    type RichTextValue,
} from '@kampilo/ui';
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { selectClass } from './diet-fields';
import { kitchenRequest, KitchenRequestError } from './kitchen-request';
import { localizeQuantityInput, quantityForInput } from './quantity-input';
import { Feedback, kitchen, KitchenScreen, type Organisation } from './shared';

type Summary = {
    id: string;
    name: string;
    version: number;
    baseServings: number;
};
type Ingredient = { key: string; name: string; amount: string; unit: string };
type Equipment = { name: string; quantity: number };
type Draft = Summary & {
    hasPhoto: boolean;
    preparation: RichTextValue;
    ingredients: Ingredient[];
    equipment: Equipment[];
};

const photoTypes = ['image/jpeg', 'image/png', 'image/webp'];
const photoLimit = 2 * 1024 * 1024;
const recipeTabs = [
    { id: 'recipe', label: 'Recept' },
    { id: 'preparation', label: 'Bereiding' },
    { id: 'ingredients', label: 'Ingrediënten' },
    { id: 'equipment', label: 'Materiaal' },
] as const;
type RecipeTab = (typeof recipeTabs)[number]['id'];

function encodePhoto(file: File): Promise<string> {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        const unreadable = () =>
            reject(new Error('De foto kon niet worden gelezen.'));
        reader.onload = () => {
            const data =
                typeof reader.result === 'string'
                    ? reader.result.split(',', 2)[1]
                    : null;
            if (data) resolve(data);
            else unreadable();
        };
        reader.onerror = unreadable;
        reader.readAsDataURL(file);
    });
}

function ingredient(unit = 'g'): Ingredient {
    return { key: crypto.randomUUID(), name: '', amount: '', unit };
}

export default function Recipes({
    organisation,
    recipes,
    units,
}: {
    organisation: Organisation;
    recipes: Summary[];
    units: string[];
}) {
    const root = kitchen(organisation.id) + '/recipes';
    const [draft, setDraft] = useState<Draft | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [loading, setLoading] = useState(false);
    const [blocked, setBlocked] = useState(false);
    const [preparationValid, setPreparationValid] = useState(true);
    const [activeTab, setActiveTab] = useState<RecipeTab>('recipe');
    const tabId = useId();
    const invalidField = useRef<HTMLInputElement | HTMLSelectElement | null>(
        null,
    );
    const [photo, setPhoto] = useState<{
        file: File;
        preview: string;
    } | null>();
    const trigger = useRef<HTMLButtonElement | null>(null);
    const preview = photo?.preview;
    useEffect(
        () => () => {
            if (preview) URL.revokeObjectURL(preview);
        },
        [preview],
    );
    useEffect(() => {
        const field = invalidField.current;
        invalidField.current = null;
        field?.focus();
        field?.reportValidity();
    }, [activeTab]);

    function navigateTabs(
        event: KeyboardEvent<HTMLButtonElement>,
        index: number,
    ) {
        const count = recipeTabs.length;
        let nextIndex: number;
        switch (event.key) {
            case 'Home':
                nextIndex = 0;
                break;
            case 'End':
                nextIndex = count - 1;
                break;
            case 'ArrowLeft':
                nextIndex = (index + count - 1) % count;
                break;
            case 'ArrowRight':
                nextIndex = (index + 1) % count;
                break;
            default:
                return;
        }
        event.preventDefault();
        const next = recipeTabs[nextIndex].id;
        setActiveTab(next);
        document.getElementById(tabId + '-' + next)?.focus();
    }

    const close = () => {
        setDraft(null);
        setPhoto(undefined);
        setError(null);
        setActiveTab('recipe');
    };
    const fail = (failure: unknown) => {
        setError(
            failure instanceof Error ? failure.message : 'De actie is mislukt.',
        );
        if (failure instanceof KitchenRequestError && failure.accessLost) {
            setDraft(null);
            setPhoto(undefined);
            setBlocked(true);
        }
    };

    return (
        <KitchenScreen
            organisation={organisation}
            title="Recepten"
            description="Bewaar één basisrecept voor de hele vereniging en kies het vanuit elk toegankelijk project."
        >
            {!draft && <Feedback text={error} />}
            {!blocked && (
                <>
                    <Button
                        className="justify-self-start"
                        disabled={loading}
                        aria-haspopup="dialog"
                        onClick={(event) => {
                            trigger.current = event.currentTarget;
                            setError(null);
                            setPreparationValid(true);
                            setDraft({
                                id: crypto.randomUUID(),
                                name: '',
                                baseServings: 4,
                                version: 0,
                                hasPhoto: false,
                                preparation: emptyRichText(),
                                ingredients: [ingredient()],
                                equipment: [],
                            });
                        }}
                    >
                        Nieuw recept
                    </Button>
                    {recipes.length === 0 ? <p>Er zijn nog geen recepten.</p> :
                    <ModuleList key={JSON.stringify([organisation.id])} items={recipes}
                        label="Recepten"
                        search={{ placeholder: 'Zoek een recept', text: (r) => r.name }}
                        all={{ name: 'Recepten', icon: ListIcon }}
                        attention={{ name: 'Eerste versie', icon: AttentionIcon, matches: (r) => r.version === 1 }}
                        ready={{ name: 'Herwerkt', icon: ReadyIcon, matches: (r) => r.version > 1 }}>
                        {(pageRows) => (
                            <ul className="divide-y rounded-xl border bg-card px-3">
                                {pageRows.map((recipe) => (
                                    <li
                                        key={recipe.id}
                                        className="flex flex-wrap items-center justify-between gap-2 py-2"
                                    >
                                        <span>
                                            <strong>{recipe.name}</strong> ·{' '}
                                            {recipe.baseServings} basiseters · versie{' '}
                                            {recipe.version}
                                        </span>
                                        <Button
                                            variant="outline"
                                            disabled={loading}
                                            aria-haspopup="dialog"
                                            onClick={(event) => {
                                                trigger.current = event.currentTarget;
                                                setError(null);
                                                setPreparationValid(true);
                                                setLoading(true);
                                                void kitchenRequest<{
                                                    recipe: Omit<
                                                        Draft,
                                                        'ingredients' | 'preparation'
                                                    > & {
                                                        preparation: string;
                                                        preparationRichText: RichTextValue | null;
                                                        ingredients: Omit<
                                                            Ingredient,
                                                            'key'
                                                        >[];
                                                    };
                                                }>(
                                                    root +
                                                        '/' +
                                                        recipe.id +
                                                        '?version=' +
                                                        recipe.version,
                                                )
                                                    .then(({ recipe: current }) =>
                                                        setDraft({
                                                            ...current,
                                                            preparation:
                                                                current.preparationRichText ??
                                                                plainTextToRichText(
                                                                    current.preparation,
                                                                ),
                                                            ingredients:
                                                                current.ingredients.map(
                                                                    (item) => ({
                                                                        ...item,
                                                                        amount: quantityForInput(
                                                                            item.amount,
                                                                        ),
                                                                        key: crypto.randomUUID(),
                                                                    }),
                                                                ),
                                                        }),
                                                    )
                                                    .catch(fail)
                                                    .finally(() => setLoading(false));
                                            }}
                                        >
                                            Wijzigen
                                        </Button>
                                    </li>
                                ))}
                            </ul>
                        )}
                    </ModuleList>}
                    {draft && (
                        <Dialog
                            open
                            onOpenChange={(open) => {
                                if (!open && !busy) close();
                            }}
                        >
                            <DialogContent
                                className="max-h-[90dvh] min-w-0 overflow-y-auto sm:max-w-3xl"
                                onCloseAutoFocus={(event) => {
                                    event.preventDefault();
                                    trigger.current?.focus();
                                }}
                            >
                                <DialogTitle className="pr-6">
                                    {draft.version
                                        ? 'Recept wijzigen'
                                        : 'Nieuw recept'}
                                </DialogTitle>
                                <DialogDescription>
                                    {draft.version
                                        ? 'Bewaren maakt een nieuwe versie die geplande gerechten automatisch gebruiken.'
                                        : 'Dit basisrecept is beschikbaar in alle projecten van de vereniging.'}
                                </DialogDescription>
                                <Feedback text={error} />
                                <form
                                    className="grid gap-4"
                                    onInvalid={(event) => {
                                        const field = event.target;
                                        const panel =
                                            field instanceof HTMLElement
                                                ? field.closest<HTMLElement>(
                                                      '[data-recipe-tab][hidden]',
                                                  )
                                                : null;
                                        const tab = recipeTabs.find(
                                            ({ id }) =>
                                                id === panel?.dataset.recipeTab,
                                        );
                                        if (!tab) return;
                                        event.preventDefault();
                                        const firstInvalid = Array.from(
                                            event.currentTarget.querySelectorAll<
                                                | HTMLInputElement
                                                | HTMLSelectElement
                                            >('input, select'),
                                        ).find(
                                            (control) =>
                                                control.willValidate &&
                                                !control.validity.valid,
                                        );
                                        if (firstInvalid === field) {
                                            invalidField.current = firstInvalid;
                                            setActiveTab(tab.id);
                                        }
                                    }}
                                    onSubmit={(event) => {
                                        event.preventDefault();
                                        if (busy) return;
                                        const preparation = richTextToPlainText(
                                            draft.preparation,
                                        );
                                        if (
                                            !preparationValid ||
                                            !preparation.trim() ||
                                            Array.from(preparation).length >
                                                10000
                                        ) {
                                            setActiveTab('preparation');
                                            setError(
                                                'Vul de bereiding in met maximaal 10.000 tekens.',
                                            );
                                            return;
                                        }
                                        setBusy(true);
                                        setError(null);
                                        const payload = {
                                            version: draft.version,
                                            name: draft.name,
                                            baseServings: draft.baseServings,
                                            preparationRichText:
                                                draft.preparation,
                                            ingredients: draft.ingredients.map(
                                                ({ name, amount, unit }) => ({
                                                    name,
                                                    amount: amount.replace(
                                                        ',',
                                                        '.',
                                                    ),
                                                    unit,
                                                }),
                                            ),
                                            equipment: draft.equipment,
                                        };
                                        const upload = photo
                                            ? encodePhoto(photo.file)
                                            : Promise.resolve(photo);
                                        void upload
                                            .then((image) =>
                                                kitchenRequest(
                                                    root + '/' + draft.id,
                                                    'PUT',
                                                    image === undefined
                                                        ? payload
                                                        : {
                                                              ...payload,
                                                              photo: image,
                                                          },
                                                ),
                                            )
                                            .then(() => {
                                                close();
                                                router.reload();
                                            })
                                            .catch(fail)
                                            .finally(() => setBusy(false));
                                    }}
                                >
                                    <div
                                        role="tablist"
                                        aria-label="Onderdelen van het recept"
                                        className="flex gap-0.5 overflow-x-auto border-b"
                                    >
                                        {recipeTabs.map(
                                            ({ id, label }, index) => (
                                                <button
                                                    key={id}
                                                    type="button"
                                                    role="tab"
                                                    id={tabId + '-' + id}
                                                    aria-controls={
                                                        tabId + '-panel-' + id
                                                    }
                                                    aria-selected={
                                                        activeTab === id
                                                    }
                                                    tabIndex={
                                                        activeTab === id
                                                            ? 0
                                                            : -1
                                                    }
                                                    className="text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-ring aria-selected:border-primary aria-selected:bg-accent aria-selected:text-primary-text min-h-11 shrink-0 rounded-t-md border-b-2 border-transparent px-1.5 text-xs font-medium whitespace-nowrap focus-visible:outline-2 focus-visible:-outline-offset-2 sm:px-4 sm:text-sm"
                                                    onClick={() =>
                                                        setActiveTab(id)
                                                    }
                                                    onKeyDown={(event) =>
                                                        navigateTabs(
                                                            event,
                                                            index,
                                                        )
                                                    }
                                                >
                                                    {label}
                                                </button>
                                            ),
                                        )}
                                    </div>
                                    <section
                                        role="tabpanel"
                                        id={tabId + '-panel-recipe'}
                                        aria-labelledby={tabId + '-recipe'}
                                        data-recipe-tab="recipe"
                                        hidden={activeTab !== 'recipe'}
                                        className={
                                            activeTab === 'recipe'
                                                ? 'grid gap-4'
                                                : 'hidden'
                                        }
                                    >
                                        <label className="grid gap-1">
                                            Naam
                                            <Input
                                                value={draft.name}
                                                required
                                                maxLength={120}
                                                onChange={(event) =>
                                                    setDraft({
                                                        ...draft,
                                                        name: event.target.value,
                                                    })
                                                }
                                            />
                                        </label>
                                        <fieldset className="grid gap-2">
                                            <legend className="font-semibold">
                                                Foto van het gerecht
                                            </legend>
                                            {(preview ||
                                                (photo === undefined &&
                                                    draft.hasPhoto)) && (
                                                <img
                                                    className="max-h-56 max-w-full rounded-lg object-contain"
                                                    src={
                                                        preview ??
                                                        `${root}/${draft.id}/photo?version=${draft.version}`
                                                    }
                                                    alt={
                                                        draft.name
                                                            ? `Foto van ${draft.name}`
                                                            : 'Voorbeeld van het gerecht'
                                                    }
                                                />
                                            )}
                                            <label className="grid gap-1 text-sm">
                                                Foto kiezen
                                                <Input
                                                    type="file"
                                                    accept={photoTypes.join(',')}
                                                    disabled={busy}
                                                    aria-describedby="recipe-photo-format"
                                                    onChange={(event) => {
                                                        const file =
                                                            event.target.files?.[0];
                                                        event.target.value = '';
                                                        if (!file) return;
                                                        if (
                                                            !photoTypes.includes(
                                                                file.type,
                                                            ) ||
                                                            file.size < 1 ||
                                                            file.size > photoLimit
                                                        ) {
                                                            setError(
                                                                'Kies een JPG-, PNG- of WebP-foto van maximaal 2 MB.',
                                                            );
                                                            return;
                                                        }
                                                        setError(null);
                                                        setPhoto({
                                                            file,
                                                            preview:
                                                                URL.createObjectURL(
                                                                    file,
                                                                ),
                                                        });
                                                    }}
                                                />
                                            </label>
                                            <p
                                                id="recipe-photo-format"
                                                className="text-xs text-muted-foreground"
                                            >
                                                JPG, PNG of WebP · maximaal 2 MB
                                            </p>
                                            {photo && (
                                                <Button
                                                    type="button"
                                                    variant="outline"
                                                    className="justify-self-start"
                                                    disabled={busy}
                                                    onClick={() =>
                                                        setPhoto(undefined)
                                                    }
                                                >
                                                    Fotokeuze ongedaan maken
                                                </Button>
                                            )}
                                            {photo === undefined &&
                                                draft.hasPhoto && (
                                                    <Button
                                                        type="button"
                                                        variant="outline"
                                                        className="justify-self-start"
                                                        disabled={busy}
                                                        onClick={() =>
                                                            setPhoto(null)
                                                        }
                                                    >
                                                        Weglaten in nieuwe versie
                                                    </Button>
                                                )}
                                            {photo === null && (
                                                <Button
                                                    type="button"
                                                    variant="outline"
                                                    className="justify-self-start"
                                                    disabled={busy}
                                                    onClick={() =>
                                                        setPhoto(undefined)
                                                    }
                                                >
                                                    Bestaande foto behouden
                                                </Button>
                                            )}
                                        </fieldset>
                                        <label className="grid gap-1">
                                            Voor hoeveel eters is dit recept?
                                            <Input
                                                type="number"
                                                min={1}
                                                max={100000}
                                                step={1}
                                                required
                                                value={draft.baseServings}
                                                onChange={(event) =>
                                                    setDraft({
                                                        ...draft,
                                                        baseServings: Number(
                                                            event.target.value,
                                                        ),
                                                    })
                                                }
                                            />
                                        </label>
                                    </section>
                                    <section
                                        role="tabpanel"
                                        id={tabId + '-panel-preparation'}
                                        aria-labelledby={tabId + '-preparation'}
                                        data-recipe-tab="preparation"
                                        hidden={activeTab !== 'preparation'}
                                        className={
                                            activeTab === 'preparation'
                                                ? 'grid gap-4'
                                                : 'hidden'
                                        }
                                    >
                                        <MultilineField
                                            key={draft.id + ':' + draft.version}
                                            richText="standard"
                                            label="Bereiding"
                                            name="preparationRichText"
                                            value={draft.preparation}
                                            onChange={(value) =>
                                                setDraft(
                                                    (current) =>
                                                        current && {
                                                            ...current,
                                                            preparation: value,
                                                        },
                                                )
                                            }
                                            onValidityChange={setPreparationValid}
                                            disabled={busy}
                                        />
                                    </section>
                                    <section
                                        role="tabpanel"
                                        id={tabId + '-panel-ingredients'}
                                        aria-labelledby={tabId + '-ingredients'}
                                        data-recipe-tab="ingredients"
                                        hidden={activeTab !== 'ingredients'}
                                        className={
                                            activeTab === 'ingredients'
                                                ? 'grid gap-4'
                                                : 'hidden'
                                        }
                                    >
                                        <fieldset className="grid gap-3">
                                            <legend className="sr-only">
                                                Ingrediënten
                                            </legend>
                                            {draft.ingredients.map((item) => {
                                                const update = (
                                                    patch: Partial<Ingredient>,
                                                ) =>
                                                    setDraft({
                                                        ...draft,
                                                        ingredients:
                                                            draft.ingredients.map(
                                                                (current) =>
                                                                    current.key ===
                                                                    item.key
                                                                        ? {
                                                                              ...current,
                                                                              ...patch,
                                                                          }
                                                                        : current,
                                                            ),
                                                    });
                                                return (
                                                    <div
                                                        key={item.key}
                                                        className="grid gap-2 sm:grid-cols-[2fr_1fr_1fr_auto]"
                                                    >
                                                        <label className="grid gap-1">
                                                            Ingrediënt
                                                            <Input
                                                                required
                                                                maxLength={120}
                                                                value={item.name}
                                                                onChange={(event) =>
                                                                    update({
                                                                        name: event
                                                                            .target
                                                                            .value,
                                                                    })
                                                                }
                                                            />
                                                        </label>
                                                        <label className="grid gap-1">
                                                            Hoeveelheid
                                                            <Input
                                                                required
                                                                inputMode="decimal"
                                                                pattern="[0-9]{1,8}(,[0-9]{1,4})?"
                                                                value={item.amount}
                                                                onChange={(event) =>
                                                                    update({
                                                                        amount: localizeQuantityInput(
                                                                            event
                                                                                .target
                                                                                .value,
                                                                        ),
                                                                    })
                                                                }
                                                            />
                                                        </label>
                                                        <label className="grid gap-1">
                                                            Eenheid
                                                            <select
                                                                className={
                                                                    selectClass
                                                                }
                                                                value={item.unit}
                                                                onChange={(event) =>
                                                                    update({
                                                                        unit: event
                                                                            .target
                                                                            .value,
                                                                    })
                                                                }
                                                            >
                                                                {units.map(
                                                                    (unit) => (
                                                                        <option
                                                                            key={
                                                                                unit
                                                                            }
                                                                        >
                                                                            {unit}
                                                                        </option>
                                                                    ),
                                                                )}
                                                            </select>
                                                        </label>
                                                        <Button
                                                            type="button"
                                                            className="self-end"
                                                            variant="ghost"
                                                            disabled={
                                                                draft.ingredients
                                                                    .length === 1
                                                            }
                                                            onClick={() =>
                                                                setDraft({
                                                                    ...draft,
                                                                    ingredients:
                                                                        draft.ingredients.filter(
                                                                            (
                                                                                current,
                                                                            ) =>
                                                                                current.key !==
                                                                                item.key,
                                                                        ),
                                                                })
                                                            }
                                                        >
                                                            Weglaten
                                                        </Button>
                                                    </div>
                                                );
                                            })}
                                            <Button
                                                type="button"
                                                variant="outline"
                                                className="justify-self-start"
                                                disabled={
                                                    draft.ingredients.length >= 80
                                                }
                                                onClick={() =>
                                                    setDraft({
                                                        ...draft,
                                                        ingredients: [
                                                            ...draft.ingredients,
                                                            ingredient(),
                                                        ],
                                                    })
                                                }
                                            >
                                                Ingrediënt toevoegen
                                            </Button>
                                        </fieldset>
                                    </section>
                                    <section
                                        role="tabpanel"
                                        id={tabId + '-panel-equipment'}
                                        aria-labelledby={tabId + '-equipment'}
                                        data-recipe-tab="equipment"
                                        hidden={activeTab !== 'equipment'}
                                        className={
                                            activeTab === 'equipment'
                                                ? 'grid gap-4'
                                                : 'hidden'
                                        }
                                    >
                                        <fieldset className="grid gap-3">
                                            <legend className="sr-only">
                                                Materiaal
                                            </legend>
                                            {draft.equipment.map((item, index) => {
                                                const update = (
                                                    patch: Partial<Equipment>,
                                                ) =>
                                                    setDraft({
                                                        ...draft,
                                                        equipment:
                                                            draft.equipment.map(
                                                                (
                                                                    current,
                                                                    position,
                                                                ) =>
                                                                    position ===
                                                                    index
                                                                        ? {
                                                                              ...current,
                                                                              ...patch,
                                                                          }
                                                                        : current,
                                                            ),
                                                    });
                                                return (
                                                    <div
                                                        key={index}
                                                        className="grid gap-2 sm:grid-cols-[2fr_1fr_auto]"
                                                    >
                                                        <label className="grid gap-1">
                                                            Materiaal
                                                            <Input
                                                                required
                                                                maxLength={120}
                                                                value={item.name}
                                                                onChange={(event) =>
                                                                    update({
                                                                        name: event
                                                                            .target
                                                                            .value,
                                                                    })
                                                                }
                                                            />
                                                        </label>
                                                        <label className="grid gap-1">
                                                            Aantal
                                                            <Input
                                                                type="number"
                                                                min={1}
                                                                max={100000}
                                                                required
                                                                value={
                                                                    item.quantity
                                                                }
                                                                onChange={(event) =>
                                                                    update({
                                                                        quantity:
                                                                            Number(
                                                                                event
                                                                                    .target
                                                                                    .value,
                                                                            ),
                                                                    })
                                                                }
                                                            />
                                                        </label>
                                                        <Button
                                                            type="button"
                                                            className="self-end"
                                                            variant="ghost"
                                                            onClick={() =>
                                                                setDraft({
                                                                    ...draft,
                                                                    equipment:
                                                                        draft.equipment.filter(
                                                                            (
                                                                                _,
                                                                                position,
                                                                            ) =>
                                                                                position !==
                                                                                index,
                                                                        ),
                                                                })
                                                            }
                                                        >
                                                            Weglaten
                                                        </Button>
                                                    </div>
                                                );
                                            })}
                                            <Button
                                                type="button"
                                                variant="outline"
                                                className="justify-self-start"
                                                disabled={
                                                    draft.equipment.length >= 40
                                                }
                                                onClick={() =>
                                                    setDraft({
                                                        ...draft,
                                                        equipment: [
                                                            ...draft.equipment,
                                                            {
                                                                name: '',
                                                                quantity: 1,
                                                            },
                                                        ],
                                                    })
                                                }
                                            >
                                                Materiaal toevoegen
                                            </Button>
                                        </fieldset>
                                    </section>
                                    <div className="flex gap-2">
                                        <Button
                                            type="button"
                                            variant="outline"
                                            disabled={busy}
                                            onClick={close}
                                        >
                                            Annuleren
                                        </Button>
                                        <Button
                                            disabled={busy}
                                            onClick={(event) => {
                                                if (preparationValid) return;
                                                event.preventDefault();
                                                setActiveTab('preparation');
                                            }}
                                        >
                                            Bewaren
                                        </Button>
                                    </div>
                                </form>
                            </DialogContent>
                        </Dialog>
                    )}
                </>
            )}
        </KitchenScreen>
    );
}

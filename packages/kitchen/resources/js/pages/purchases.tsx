import { Link, router } from '@inertiajs/react';
import { Button } from '@kampilo/ui/components/button';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogTitle,
} from '@kampilo/ui/components/dialog';
import { Input } from '@kampilo/ui/components/input';
import { useState, type FormEvent, type ReactNode } from 'react';
import { selectClass } from './diet-fields';
import { kitchenRequest, KitchenRequestError } from './kitchen-request';
import { localizeQuantityInput, quantityForInput } from './quantity-input';
import { Feedback, kitchen, KitchenScreen, type Organisation } from './shared';

type Standard = {
    id: string;
    name: string;
    unit: string;
    needed: number;
    version: number;
};
type Article = Omit<Standard, 'needed'> & {
    needed: number | null;
    stock: number;
    pack: number;
    buy: number | null;
    bought: number;
    suggested: number | null;
    standard?: string | null;
};
type Use = {
    dish: string;
    meal: string;
    recipe: string;
    recipeVersion: number;
    quantity: number | null;
};
type Ingredient = Article & { ingredient: string; uses: Use[] };
type Project = { id: string; name: string };
type Props = {
    organisation: Organisation;
    project: Project;
    archived: boolean;
    units: string[];
    standards: Standard[];
} & (
    | { mode: 'standards'; legacyStandards: Standard[] }
    | {
          mode: 'list';
          canManage: boolean;
          items: Article[];
          menuItems: Ingredient[];
      }
);
type AmountField = 'needed' | 'stock' | 'pack' | 'buy' | 'bought';
type Draft = {
    kind: 'standard' | 'project' | 'menu';
    id: string;
    ingredient?: string;
    version: number;
    standard: string | null;
    name: string;
    unit: string;
} & Record<AmountField, string>;
type PendingDelete = { id: string; name: string; version: number };

const number = new Intl.NumberFormat('nl-BE', { maximumFractionDigits: 4 });
const preciseNumber = new Intl.NumberFormat('nl-BE', {
    maximumFractionDigits: 7,
});
const scaledUnits: Partial<Record<string, string>> = { g: 'kg', ml: 'l' };
const dateFormat = new Intl.DateTimeFormat('nl-BE', {
    dateStyle: 'medium',
    timeZone: 'UTC',
});
const mealLabels: Record<string, string> = {
    breakfast: 'Ontbijt',
    'morning-snack': 'Tussendoortje voormiddag',
    lunch: 'Middag',
    'afternoon-snack': 'Vieruurtje',
    dinner: 'Avond',
    'fifth-meal': 'Vijfde maaltijd',
};

function unitLabel(unit: string) {
    return scaledUnits[unit] ?? unit;
}

function quantity(value: number | null, unit: string) {
    if (value === null) return 'Onbekend';
    return scaledUnits[unit]
        ? preciseNumber.format(value / 1000) + ' ' + unitLabel(unit)
        : number.format(value) + ' ' + unit;
}

function purchaseShortage(row: Article) {
    if (row.buy === null || row.needed === null) return null;
    // Already bought quantities count towards the plan. Match the four decimal places of the stored units.
    const gap = row.needed - row.stock - Math.max(row.buy, row.bought);
    return Math.max(0, Math.round(gap * 10000) / 10000);
}

function editAmount(
    value: number | null | undefined,
    unit: string,
    fallback: string,
) {
    if (value == null) return fallback;
    const scaled = !!scaledUnits[unit];
    return quantityForInput(
        (scaled ? value / 1000 : value).toFixed(scaled ? 7 : 4),
    );
}

function storedAmount(value: string, unit: string) {
    const decimal = value.replace(',', '.');
    if (!scaledUnits[unit]) return decimal;

    // Shift the decimal point in text to keep stored gram and milliliter amounts exact.
    const [whole, fraction = ''] = decimal.split('.');
    const digits = fraction.padEnd(3, '0');
    const base = (whole + digits.slice(0, 3)).replace(/^0+(?=\d)/, '');
    return digits.length > 3 ? base + '.' + digits.slice(3) : base;
}

function draftFor(
    kind: Draft['kind'],
    item?: Standard | Article | Ingredient,
): Draft {
    const amounts = item && 'stock' in item ? item : undefined;
    const unit = item?.unit ?? 'stuks';
    return {
        kind,
        id: item?.id ?? crypto.randomUUID(),
        ingredient: item && 'ingredient' in item ? item.ingredient : undefined,
        version: item?.version ?? 0,
        standard: amounts?.standard ?? null,
        name: item?.name ?? '',
        unit,
        needed: editAmount(item?.needed, unit, '1'),
        stock: editAmount(amounts?.stock, unit, '0'),
        pack: editAmount(amounts?.pack ?? 1, unit, '1'),
        buy: editAmount(amounts?.buy, unit, ''),
        bought: editAmount(amounts?.bought, unit, '0'),
    };
}

function QuantityField({
    value,
    label,
    unit,
    onChange,
    optional = false,
}: {
    value: string;
    label: string;
    unit: string;
    onChange: (value: string) => void;
    optional?: boolean;
}) {
    return (
        <label className="grid gap-1">
            {label}
            <Input
                inputMode="decimal"
                pattern={
                    scaledUnits[unit]
                        ? '[0-9]{1,9}([.,][0-9]{1,7})?'
                        : '[0-9]{1,12}([.,][0-9]{1,4})?'
                }
                required={!optional}
                value={value}
                onChange={(event) =>
                    onChange(localizeQuantityInput(event.target.value))
                }
            />
        </label>
    );
}

function PurchaseTable({
    rows,
    actions,
    menu,
    archived = false,
}: {
    rows: (Article | Ingredient)[];
    actions?: (row: Article) => ReactNode;
    menu?: string;
    archived?: boolean;
}) {
    return (
        <div className="overflow-x-auto rounded-lg border">
            <table className="w-full min-w-[42rem] text-left text-sm">
                <thead className="bg-muted/50">
                    <tr>
                        {[
                            'Artikel',
                            'Nodig',
                            'Voorraad',
                            'Te kopen',
                            'Gekocht',
                            ...(menu ? ['Gebruikt in'] : []),
                            ...(actions ? ['Acties'] : []),
                        ].map((label) => (
                            <th scope="col" className="px-3 py-2" key={label}>
                                {label}
                            </th>
                        ))}
                    </tr>
                </thead>
                <tbody className="divide-y">
                    {rows.map((row) => {
                        const buy = row.buy ?? row.suggested;
                        const shortage = archived ? null : purchaseShortage(row);
                        return (
                            <tr key={row.id} className="align-top">
                                <th
                                    scope="row"
                                    className="px-3 py-3 font-medium"
                                >
                                    {row.name}
                                    {row.standard && (
                                        <span className="text-muted-foreground block text-xs">
                                            Standaardartikel
                                        </span>
                                    )}
                                    {menu && row.needed === null && (
                                        <p className="mt-1 max-w-56 text-xs font-medium text-amber-900 dark:text-amber-200">
                                            Hoeveelheid onbekend. Controleer de porties via ‘In de keuken’.
                                        </p>
                                    )}
                                    {shortage !== null && shortage > 0 && (
                                        <div className="mt-1 grid max-w-56 min-w-36 gap-1 rounded bg-amber-100 px-2 py-1 text-xs font-normal text-amber-950 dark:bg-amber-950 dark:text-amber-100">
                                            <strong>{quantity(shortage, row.unit)} tekort na aankoop</strong>
                                            {actions && (
                                                <span className="print:hidden">
                                                    Kies ‘Wijzigen’ en maak ‘Te kopen’ leeg voor het berekende voorstel.
                                                </span>
                                            )}
                                        </div>
                                    )}
                                </th>
                                <td className="px-3 py-3 whitespace-nowrap">
                                    {quantity(row.needed, row.unit)}
                                </td>
                                <td className="px-3 py-3 whitespace-nowrap">
                                    {quantity(row.stock, row.unit)}
                                </td>
                                <td className="px-3 py-3 whitespace-nowrap">
                                    {quantity(buy, row.unit)}
                                    {row.buy !== null && (
                                        <span className="ml-1 text-xs text-muted-foreground">Vast</span>
                                    )}
                                    {row.bought > 0 && buy !== null && buy > row.bought && (
                                        <span className="text-muted-foreground block text-xs">
                                            Nog {quantity(buy - row.bought, row.unit)} volgens plan
                                        </span>
                                    )}
                                </td>
                                <td className="px-3 py-3 whitespace-nowrap">
                                    {quantity(row.bought, row.unit)}
                                </td>
                                {menu && 'uses' in row && (
                                    <td className="px-3 py-3">
                                        <details>
                                            <summary className="cursor-pointer">
                                                {row.uses.length === 1
                                                    ? '1 gerecht'
                                                    : row.uses.length +
                                                      ' gerechten'}
                                            </summary>
                                            <ul className="mt-2 grid min-w-48 gap-2">
                                                {row.uses.map((use) => {
                                                    const [date, time] =
                                                        use.meal.split(':');
                                                    const query =
                                                        new URLSearchParams({
                                                            date,
                                                            time,
                                                        });
                                                    return (
                                                        <li key={use.dish}>
                                                            <Link
                                                                href={
                                                                    menu +
                                                                    '?' +
                                                                    query.toString()
                                                                }
                                                                className="underline underline-offset-2"
                                                            >
                                                                {use.recipe} v
                                                                {
                                                                    use.recipeVersion
                                                                }
                                                            </Link>
                                                            <span className="block text-xs">
                                                                {dateFormat.format(
                                                                    new Date(
                                                                        date +
                                                                            'T00:00:00Z',
                                                                    ),
                                                                )}{' '}
                                                                ·{' '}
                                                                {
                                                                    mealLabels[
                                                                        time
                                                                    ]
                                                                }
                                                                {' · '}
                                                                {quantity(
                                                                    use.quantity,
                                                                    row.unit,
                                                                )}
                                                            </span>
                                                        </li>
                                                    );
                                                })}
                                            </ul>
                                        </details>
                                    </td>
                                )}
                                {actions && (
                                    <td className="px-3 py-2">
                                        {actions(row)}
                                    </td>
                                )}
                            </tr>
                        );
                    })}
                </tbody>
            </table>
        </div>
    );
}

export default function Purchases(props: Props) {
    const { organisation, project, units, archived, standards } = props;
    const projectMode = props.mode === 'list';
    const canManage = props.mode === 'standards' || props.canManage;
    const choices =
        props.mode === 'standards' ? props.legacyStandards : standards;
    const projectRoot = kitchen(organisation.id) + '/projects/' + project.id;
    const base =
        projectRoot + (projectMode ? '/purchases' : '/purchases/standards');
    const title = projectMode ? 'Aankooplijst' : 'Standaardaankopen';
    const [draft, setDraft] = useState<Draft | null>(null);
    const [pendingDelete, setPendingDelete] = useState<PendingDelete | null>(
        null,
    );
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [blocked, setBlocked] = useState(false);

    function run(url: string, method: 'PUT' | 'PATCH', payload: unknown) {
        if (busy) return;
        setBusy(true);
        setError(null);
        void kitchenRequest(url, method, payload)
            .then(() => {
                setDraft(null);
                setPendingDelete(null);
                router.reload({ onFinish: () => setBusy(false) });
            })
            .catch((failure: unknown) => {
                setError(
                    failure instanceof Error
                        ? failure.message
                        : 'De aankoop kon niet worden bijgewerkt.',
                );
                setBusy(false);
                if (
                    failure instanceof KitchenRequestError &&
                    [401, 403].includes(failure.status)
                ) {
                    setDraft(null);
                    setPendingDelete(null);
                    setBlocked(true);
                }
            });
    }

    function start(next: Draft) {
        setError(null);
        setDraft(next);
    }

    function save(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (!draft) return;
        const decimal = (key: AmountField) =>
            storedAmount(draft[key], draft.unit);
        const amounts = {
            stock: decimal('stock'),
            pack: decimal('pack'),
            buy: draft.buy ? decimal('buy') : null,
            bought: decimal('bought'),
        };
        const item = {
            name: draft.name,
            unit: draft.unit,
            needed: decimal('needed'),
            version: draft.version,
        };
        if (draft.kind === 'menu') {
            run(
                base + '/ingredients/' + draft.ingredient + '/' + draft.unit,
                'PUT',
                { ...amounts, version: draft.version },
            );
        } else if (draft.kind === 'standard') {
            run(base + '/' + (draft.standard ?? draft.id), 'PUT', item);
        } else {
            run(base + '/items/' + (draft.standard ?? draft.id), 'PUT', {
                ...item,
                ...amounts,
                standard: draft.standard,
            });
        }
    }

    function change(
        row: PendingDelete,
        action: 'archive' | 'restore' | 'delete',
    ) {
        run(
            base + (projectMode ? '/items/' : '/') + row.id + '/state',
            'PATCH',
            {
                action,
                version: row.version,
            },
        );
    }

    function actions(
        row: Article | Ingredient | Standard,
        kind: Draft['kind'],
    ) {
        return archived ? (
            <div className="flex flex-wrap gap-1">
                <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => change(row, 'restore')}
                >
                    Herstellen
                </Button>
                <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => {
                        setError(null);
                        setPendingDelete(row);
                    }}
                >
                    Definitief wissen
                </Button>
            </div>
        ) : (
            <div className="flex flex-wrap gap-1">
                <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => start(draftFor(kind, row))}
                >
                    Wijzigen
                </Button>
                {kind !== 'menu' && (
                    <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={busy}
                        onClick={() => change(row, 'archive')}
                    >
                        Archiveren
                    </Button>
                )}
            </div>
        );
    }

    function pickStandard(id: string) {
        if (!draft) return;
        const standard = choices.find((entry) => entry.id === id);
        const unit = standard?.unit ?? 'stuks';
        setDraft({
            ...draft,
            standard: standard?.id ?? null,
            name: standard?.name ?? '',
            unit,
            needed: editAmount(standard?.needed, unit, '1'),
            ...(!draft.version && {
                stock: '0',
                pack: editAmount(1, unit, '1'),
                buy: '',
                bought: '0',
            }),
        });
    }

    return (
        <KitchenScreen
            organisation={organisation}
            title={title}
            wide={projectMode}
            description={
                projectMode
                    ? 'Bekijk wat het menu vraagt, voeg projectaankopen toe en hou voorraad en aankopen bij.'
                    : 'Beheer de standaardartikelen die je aan de aankooplijst van dit project kunt toevoegen.'
            }
        >
            <p className="font-medium">{project.name}</p>
            {!draft && !pendingDelete && <Feedback text={error} />}
            {!blocked && (
                <>
                    <div className="flex flex-wrap items-center gap-2">
                        {canManage && !archived && (
                            <Button
                                type="button"
                                disabled={busy}
                                onClick={() =>
                                    start(
                                        draftFor(
                                            projectMode
                                                ? 'project'
                                                : 'standard',
                                        ),
                                    )
                                }
                            >
                                {projectMode
                                    ? 'Artikel toevoegen'
                                    : 'Standaardartikel toevoegen'}
                            </Button>
                        )}
                        <Button asChild variant="outline">
                            <Link href={archived ? base : base + '?archived=1'}>
                                {archived
                                    ? 'Actieve artikelen'
                                    : 'Gearchiveerde artikelen'}
                            </Link>
                        </Button>
                    </div>
                    {props.mode === 'list' ? (
                        <>
                            {!archived && (
                                <section
                                    className="grid gap-2"
                                    aria-labelledby="purchase-menu"
                                >
                                    <h2
                                        id="purchase-menu"
                                        className="text-lg font-semibold"
                                    >
                                        Uit het menu
                                    </h2>
                                    {props.menuItems.length > 0 ? (
                                        <PurchaseTable
                                            rows={props.menuItems}
                                            menu={projectRoot + '/menu'}
                                            actions={
                                                canManage
                                                    ? (row) =>
                                                          actions(row, 'menu')
                                                    : undefined
                                            }
                                        />
                                    ) : (
                                        <p>
                                            Er staan nog geen ingrediënten uit
                                            het menu op de lijst.
                                        </p>
                                    )}
                                </section>
                            )}
                            <section
                                className="grid gap-2"
                                aria-labelledby="purchase-project"
                            >
                                <h2
                                    id="purchase-project"
                                    className="text-lg font-semibold"
                                >
                                    {archived
                                        ? 'Gearchiveerde projectaankopen'
                                        : 'Projectaankopen'}
                                </h2>
                                {props.items.length > 0 ? (
                                    <PurchaseTable
                                        rows={props.items}
                                        archived={archived}
                                        actions={
                                            canManage
                                                ? (row) =>
                                                      actions(row, 'project')
                                                : undefined
                                        }
                                    />
                                ) : (
                                    <p>
                                        {archived
                                            ? 'Er zijn geen gearchiveerde projectaankopen.'
                                            : 'Er staan nog geen projectartikelen op de lijst.'}
                                    </p>
                                )}
                            </section>
                        </>
                    ) : standards.length > 0 ? (
                        <ul className="divide-y rounded-lg border">
                            {standards.map((article) => (
                                <li
                                    key={article.id}
                                    className="flex flex-wrap items-center justify-between gap-2 p-3"
                                >
                                    <span>
                                        <strong>{article.name}</strong> ·{' '}
                                        {quantity(article.needed, article.unit)}
                                    </span>
                                    {actions(article, 'standard')}
                                </li>
                            ))}
                        </ul>
                    ) : (
                        <p>
                            {archived
                                ? 'Er zijn geen gearchiveerde standaardartikelen.'
                                : 'Er zijn nog geen standaardartikelen.'}
                        </p>
                    )}
                </>
            )}
            {draft && (
                <Dialog
                    open
                    onOpenChange={(open) => {
                        if (!open && !busy) setDraft(null);
                    }}
                >
                    <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
                        <DialogTitle>
                            {draft.kind === 'menu'
                                ? draft.name
                                : draft.version
                                  ? 'Artikel wijzigen'
                                  : 'Artikel toevoegen'}
                        </DialogTitle>
                        {draft.kind === 'menu' && (
                            <DialogDescription>
                                De benodigde hoeveelheid wordt berekend vanuit
                                het menu.
                            </DialogDescription>
                        )}
                        <form className="grid gap-4" onSubmit={save}>
                            {draft.kind !== 'menu' &&
                                draft.version === 0 &&
                                choices.length > 0 && (
                                    <label className="grid gap-1">
                                        {draft.kind === 'project'
                                            ? 'Standaardartikel gebruiken'
                                            : 'Oud standaardartikel kopiëren'}
                                        <select
                                            className={selectClass}
                                            value={draft.standard ?? ''}
                                            onChange={(event) =>
                                                pickStandard(event.target.value)
                                            }
                                        >
                                            <option value="">
                                                {draft.kind === 'project'
                                                    ? 'Los artikel'
                                                    : 'Nieuw standaardartikel'}
                                            </option>
                                            {choices.map((entry) => (
                                                <option
                                                    value={entry.id}
                                                    key={entry.id}
                                                >
                                                    {entry.name} ·{' '}
                                                    {quantity(
                                                        entry.needed,
                                                        entry.unit,
                                                    )}
                                                </option>
                                            ))}
                                        </select>
                                    </label>
                                )}
                            {draft.kind !== 'menu' && (
                                <>
                                    <label className="grid gap-1">
                                        Naam
                                        <Input
                                            required
                                            maxLength={120}
                                            value={draft.name}
                                            readOnly={
                                                draft.kind === 'project' &&
                                                !!draft.standard &&
                                                draft.version === 0
                                            }
                                            onChange={(event) =>
                                                setDraft({
                                                    ...draft,
                                                    name: event.target.value,
                                                })
                                            }
                                        />
                                    </label>
                                    <div className="grid gap-3 sm:grid-cols-2">
                                        <QuantityField
                                            label="Nodig"
                                            unit={draft.unit}
                                            value={draft.needed}
                                            onChange={(needed) =>
                                                setDraft({ ...draft, needed })
                                            }
                                        />
                                        <label className="grid gap-1">
                                            Eenheid
                                            <select
                                                className={selectClass}
                                                value={draft.unit}
                                                disabled={
                                                    draft.kind === 'project' &&
                                                    (!!draft.standard ||
                                                        draft.version > 0)
                                                }
                                                onChange={(event) =>
                                                    setDraft({
                                                        ...draft,
                                                        unit: event.target
                                                            .value,
                                                    })
                                                }
                                            >
                                                {units
                                                    .filter(
                                                        (unit) =>
                                                            unit ===
                                                                draft.unit ||
                                                            (!scaledUnits[
                                                                unit
                                                            ] &&
                                                                unit !==
                                                                    scaledUnits[
                                                                        draft
                                                                            .unit
                                                                    ]),
                                                    )
                                                    .map((unit) => (
                                                        <option
                                                            key={unit}
                                                            value={unit}
                                                        >
                                                            {unitLabel(unit)}
                                                        </option>
                                                    ))}
                                            </select>
                                        </label>
                                    </div>
                                </>
                            )}
                            {draft.kind !== 'standard' && (
                                <div className="grid gap-3 sm:grid-cols-2">
                                    <QuantityField
                                        label={
                                            'Voorraad (' +
                                            unitLabel(draft.unit) +
                                            ')'
                                        }
                                        unit={draft.unit}
                                        value={draft.stock}
                                        onChange={(stock) =>
                                            setDraft({ ...draft, stock })
                                        }
                                    />
                                    <QuantityField
                                        label={
                                            'Verpakkingsgrootte (' +
                                            unitLabel(draft.unit) +
                                            ')'
                                        }
                                        unit={draft.unit}
                                        value={draft.pack}
                                        onChange={(pack) =>
                                            setDraft({ ...draft, pack })
                                        }
                                    />
                                    <QuantityField
                                        label={
                                            'Te kopen (' +
                                            unitLabel(draft.unit) +
                                            ')'
                                        }
                                        unit={draft.unit}
                                        value={draft.buy}
                                        optional
                                        onChange={(buy) =>
                                            setDraft({ ...draft, buy })
                                        }
                                    />
                                    <QuantityField
                                        label={
                                            'Gekocht (' +
                                            unitLabel(draft.unit) +
                                            ')'
                                        }
                                        unit={draft.unit}
                                        value={draft.bought}
                                        onChange={(bought) =>
                                            setDraft({ ...draft, bought })
                                        }
                                    />
                                    <p className="text-muted-foreground text-sm sm:col-span-2">
                                        Laat ‘Te kopen’ leeg om het berekende
                                        voorstel te volgen.
                                    </p>
                                </div>
                            )}
                            <Feedback text={error} />
                            <div className="flex justify-end gap-2">
                                <Button
                                    type="button"
                                    variant="outline"
                                    disabled={busy}
                                    onClick={() => setDraft(null)}
                                >
                                    Annuleren
                                </Button>
                                <Button disabled={busy}>Bewaren</Button>
                            </div>
                        </form>
                    </DialogContent>
                </Dialog>
            )}
            {pendingDelete && (
                <Dialog
                    open
                    onOpenChange={(open) => {
                        if (!open && !busy) setPendingDelete(null);
                    }}
                >
                    <DialogContent>
                        <DialogTitle>Artikel definitief wissen</DialogTitle>
                        <DialogDescription>
                            Wil je ‘{pendingDelete.name}’ definitief wissen?
                        </DialogDescription>
                        <Feedback text={error} />
                        <div className="flex justify-end gap-2">
                            <Button
                                type="button"
                                variant="outline"
                                disabled={busy}
                                onClick={() => setPendingDelete(null)}
                            >
                                Annuleren
                            </Button>
                            <Button
                                type="button"
                                variant="destructive"
                                disabled={busy}
                                onClick={() => change(pendingDelete, 'delete')}
                            >
                                Definitief wissen
                            </Button>
                        </div>
                    </DialogContent>
                </Dialog>
            )}
        </KitchenScreen>
    );
}

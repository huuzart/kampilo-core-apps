import { Link, router } from '@inertiajs/react';
import { ModuleTotals, ModulePages, ModuleTasks } from '@kampilo/ui/components/module-overview';
import { ShoppingBasket, CircleCheck, ShoppingCart, CookingPot } from 'lucide-react';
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

function remaining(row: Article) {
    const plan = row.buy ?? row.suggested;
    if (row.needed === null || plan === null) return null;
    return Math.max(0, Math.round((plan - row.bought) * 10000) / 10000);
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
    const [scope, setScope] = useState<'all' | 'open' | 'ready'>('all');
    const [search, setSearch] = useState('');
    const [detail, setDetail] = useState<string | null>(null);
    const ready = (row: Article) => remaining(row) === 0 && !purchaseShortage(row);
    const count = rows.filter(ready).length;
    const visible = rows.filter((row) =>
        (scope === 'all' || (scope === 'ready') === ready(row)) &&
        row.name.toLocaleLowerCase('nl').includes(search.trim().toLocaleLowerCase('nl')));
    const current = rows.find((row) => row.id === detail);
    const label = menu ? 'Ingrediënten' : 'Projectaankopen';
    return <>
        <div className="grid min-w-0 gap-3 print:hidden">
            {!archived && <ModuleTotals label={label} totals={[
                { label: 'Artikelen', value: rows.length, tone: 'primary', icon: ShoppingBasket, selected: scope === 'all', onSelect: () => { setScope('all'); setSearch(''); } },
                { label: 'Open', value: rows.length - count, tone: 'attention', icon: ShoppingCart, selected: scope === 'open', onSelect: () => setScope('open') },
                { label: 'Klaar', value: count, tone: 'ready', icon: CircleCheck, selected: scope === 'ready', onSelect: () => setScope('ready') },
            ]} />}
            <Input type="search" aria-label={'Zoeken · ' + label} placeholder="Zoek een artikel" value={search} onChange={(e) => setSearch(e.target.value)} />
            {visible.length === 0 ? <p role="status">Geen artikelen in deze selectie. <button className="text-primary-text underline" onClick={() => { setScope('all'); setSearch(''); }}>Toon alles</button></p> :
                <ModulePages items={visible} size={6} label={label} key={JSON.stringify([scope, search])}>
                    {(page) => <ul className="min-w-0 divide-y rounded-xl border bg-card">{page.map((row) => {
                        const left = remaining(row);
                        const shortage = purchaseShortage(row);
                        return <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
                            <button type="button" className="flex min-h-11 min-w-0 flex-1 basis-52 items-center justify-between gap-3 text-left" aria-haspopup="dialog" onClick={() => setDetail(row.id)}>
                                <span className="min-w-0 break-words font-semibold text-primary-text underline-offset-4 hover:underline">{row.name}
                                    {row.standard && <span className="block text-xs text-muted-foreground">Standaardartikel</span>}
                                </span>
                                <span className="text-right text-sm tabular-nums">
                                    {archived ? 'Details' : left === null ? <strong className="text-warning-text">Te controleren</strong> :
                                        ready(row) ? <strong className="text-success-text">Klaar</strong> :
                                        left === 0 ? <strong className="text-warning-text">Plan nakijken</strong> :
                                        <><strong>{quantity(left, row.unit)}</strong> nog te kopen</>}
                                    {!archived && !!shortage && <strong className="block text-warning-text">{quantity(shortage, row.unit)} tekort na aankoop</strong>}
                                </span>
                            </button>
                            {actions?.(row)}
                        </li>;
                    })}</ul>}
                </ModulePages>}
            {current && <Dialog open onOpenChange={(open) => { if (!open) setDetail(null); }}>
                <DialogContent className="max-h-[88dvh] overflow-y-auto print:hidden">
                    <DialogTitle className="break-words">{current.name}</DialogTitle>
                    <DialogDescription>{label} · {archived ? 'Archief' : 'Voorraad en aankoopplan'}</DialogDescription>
                    <dl className="divide-y rounded-xl border px-3">
                        {([
                            ['Nodig', current.needed], ['Voorraad', current.stock],
                            [current.buy === null ? 'Gepland' : 'Vast aankoopplan', current.buy ?? current.suggested],
                            ['Gekocht', current.bought], ['Nog te kopen', remaining(current)],
                        ] as const).map(([name, value]) => <div key={name} className="flex flex-wrap justify-between gap-2 py-2">
                            <dt>{name}</dt><dd className="font-semibold tabular-nums">{quantity(value, current.unit)}</dd>
                        </div>)}
                    </dl>
                    {current.needed === null && <p className="text-warning-text">Controleer de verdeling van de porties in de keuken.</p>}
                    {!archived && !!purchaseShortage(current) && <p className="text-warning-text">Het vaste aankoopplan dekt de behoefte niet. Maak ‘Te kopen’ leeg bij Wijzigen om het berekende voorstel te gebruiken.</p>}
                    {menu && 'uses' in current && <>
                        <h3 className="font-semibold">Gebruikt in</h3>
                        <ModulePages items={current.uses} label="Gerechten met dit artikel" size={4}>
                            {(uses) => <ul className="divide-y">{uses.map((use) => {
                                const [date, time] = use.meal.split(':');
                                return <li key={use.dish} className="grid gap-1 py-2">
                                    <Link className="font-medium text-primary-text underline" href={menu + '?' + new URLSearchParams({ view: 'meal', date, time })}>
                                        {use.recipe} v{use.recipeVersion} · {quantity(use.quantity, current.unit)}
                                    </Link>
                                    <span className="text-sm">{dateFormat.format(new Date(date + 'T00:00:00Z'))} · {mealLabels[time]}</span>
                                    {use.quantity === null && <Link className="text-primary-text underline" href={menu.replace(/\/menu$/, '/service') + '?' + new URLSearchParams({ date, time, mode: 'serve' })}>
                                        Porties controleren
                                    </Link>}
                                </li>;
                            })}</ul>}
                        </ModulePages>
                    </>}
                </DialogContent>
            </Dialog>}
        </div>
        <div className="hidden overflow-x-auto rounded-lg border print:block">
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
                                            <ul className="grid gap-1">
                                                {row.uses.map((use) => {
                                                    const [date, time] = use.meal.split(':');
                                                    return <li key={use.dish}>
                                                        {use.recipe} v{use.recipeVersion} · {dateFormat.format(new Date(date + 'T00:00:00Z'))} · {mealLabels[time]} · {quantity(use.quantity, row.unit)}
                                                    </li>;
                                                })}
                                            </ul>
                                    </td>
                                )}
                            </tr>
                        );
                    })}
                </tbody>
            </table>
        </div>
    </>;
}

export default function Purchases(props: Props) {
    const { organisation, project, units, archived, standards } = props;
    const projectMode = props.mode === 'list';
    const [source, setSource] = useState<'menu' | 'project'>(
        props.mode === 'list' && props.menuItems.length > 0 && !archived ? 'menu' : 'project',
    );
    const menuSelected = !archived && source === 'menu';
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
                if (draft?.kind === 'project') setSource('project');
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
                            {!archived && <ModuleTasks label="Aankooplijsten" tasks={[
                                { label: 'Uit het menu · ' + props.menuItems.length, icon: CookingPot, active: menuSelected, select: () => setSource('menu') },
                                { label: 'Projectaankopen · ' + props.items.length, icon: ShoppingBasket, active: !menuSelected, select: () => setSource('project') },
                            ]} />}
                            {!archived && (
                                <section
                                    className={menuSelected ? 'grid gap-2' : 'hidden print:grid'}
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
                                className={menuSelected ? 'hidden print:grid' : 'grid gap-2'}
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
                        <ModulePages label="Standaardartikelen" items={standards} size={6} key={String(archived)}>
                            {(pageRows) => (
                                <ul className="divide-y rounded-lg border">
                                    {pageRows.map((article) => (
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
                            )}
                        </ModulePages>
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

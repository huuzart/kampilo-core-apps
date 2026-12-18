import { Link, router } from '@inertiajs/react';
import { ModulePages, ModuleTasks, ModuleTotals } from '@kampilo/ui/components/module-overview';
import { ChefHat, ClipboardList, CookingPot, HandPlatter, ListFilter, RefreshCw, Users } from 'lucide-react';
import { Button } from '@kampilo/ui/components/button';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogTitle,
} from '@kampilo/ui/components/dialog';
import { Input } from '@kampilo/ui/components/input';
import { RichTextViewer } from '@kampilo/ui/components/rich-text-viewer';
import type { RichTextValue } from '@kampilo/ui';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { DayNavigation } from './day-navigation';
import { selectClass } from './diet-fields';
import { kitchenRequest, KitchenRequestError } from './kitchen-request';
import {
    countColumns,
    DietSummary,
    wishes,
    Feedback,
    kitchen,
    KitchenScreen,
    MealCounts,
    MealPortionsDialog,
    type MealBreakdown,
    type MealGroup,
    type MealMoment,
    type Organisation,
} from './shared';

import { confirmedGroups, distribution, mainDishes, matchesPerson, propose, shareDish, type Allocation, type ServicePerson } from './service-plan';

type View = 'full' | 'today' | 'meal';
type Group = MealGroup;
type Course = 'starter' | 'main' | 'dessert' | 'other';
type Moment = MealMoment;
type Choice = {
    id: string;
    name: string;
    version: number;
    baseServings: number;
};
type Card = {
    id: string;
    version: number;
    recipeId: string;
    recipeVersion: number;
    name: string;
    baseServings: number;
    portions: number | null;
    fixed: number | null;
    group: Group | null;
    course: Course | null;
};
type Dish = Card & {
    preparation: string;
    preparationRichText: RichTextValue | null;
    equipment: { name: string; quantity: number }[];
    ingredients: {
        name: string;
        unit: string;
        quantity: number | null;
        baseQuantity: number;
    }[];
};
type Cell = {
    time: string;
    total: number | null;
    groups: Record<Group, number | null>;
    dishes: Card[];
    advice: string[];
};
type Day = { date: string; moments: Cell[] };
type Sheet = {
    review?: boolean;
    total: number | null;
    groups: Record<Group, number | null>;
    dishes: Dish[];
};
type Draft = Moment & {
    id: string;
    recipe: string;
    fixed: number | null;
    group: Group | null;
    course: Course | null;
    version: number;
};
type Props = {
    organisation: Organisation;
    project: {
        id: string;
        name: string;
        startsOn: string | null;
        endsOn: string | null;
    };
    date: string | null;
    time: string;
    times: Record<string, string>;
    archive: boolean;
    print: boolean;
    view: View;
    today: string | null;
    focus: string | null;
    days: Day[];
    sheet: Sheet | null;
    canPlan: boolean;
    choices: Choice[];
};

const fixedColumn = {
    key: 'fixed',
    label: 'Vaste porties',
    tone: 'bg-muted text-foreground print:bg-gray-100! print:text-black!',
} as const;
const dishColumns = [...countColumns, fixedColumn];

const courses = {
    starter: 'Voorgerecht',
    main: 'Hoofdgerecht',
    dessert: 'Nagerecht',
    other: 'Andere gang',
};
const number = new Intl.NumberFormat('nl-BE', { maximumFractionDigits: 4 });
const dayLabel = new Intl.DateTimeFormat('nl-BE', {
    weekday: 'short',
    day: '2-digit',
    month: '2-digit',
    timeZone: 'UTC',
});

function kitchenQuantity(value: number | null, unit: string): string {
    if (value === null) return 'Onbekend';
    if (value >= 1000 && (unit === 'g' || unit === 'ml')) {
        return number.format(value / 1000) + ' ' + (unit === 'g' ? 'kg' : 'l');
    }
    return number.format(value) + ' ' + unit;
}

function shift(day: string, delta: number): string {
    const date = new Date(day + 'T00:00:00Z');
    date.setUTCDate(date.getUTCDate() + delta);
    return date.toISOString().slice(0, 10);
}

function dishColumn(dish: Card) {
    if (dish.fixed !== null) return fixedColumn;
    const key = dish.group ?? 'total';
    return countColumns.find((column) => column.key === key) ?? fixedColumn;
}

// Preserve the planner's existing order within each group, including equal portions.
function orderedDishes<T extends Card>(dishes: readonly T[]): T[] {
    return dishColumns.flatMap((column) =>
        dishes.filter((dish) => dishColumn(dish) === column),
    );
}

function groupLabel(dish: Card): string {
    const column = dishColumn(dish);
    if (column.key === 'needs') return 'Allergie of intolerantie';
    if (column.key === 'ordinary') return 'Gewoon';
    return column.key === 'total' ? 'Iedereen' : column.label;
}

function momentId(moment: Moment): string {
    return moment.date + '-' + moment.time;
}

function dateLabel(date: string): string {
    return dayLabel.format(new Date(date + 'T00:00:00Z'));
}

function DishSheet({ dish, onOpen, showTitle = true }: { dish: Dish; onOpen?: () => void; showTitle?: boolean }) {
    return (
        <article className="grid gap-3 rounded-lg border p-4 print:break-inside-avoid print:border-0 print:px-0">
            <header className={'rounded-md px-3 py-2 print:[print-color-adjust:exact] ' + dishColumn(dish).tone}>
                {showTitle && <h3 className="text-lg font-semibold">
                    {onOpen ? (
                        <button type="button" className="text-left hover:underline" aria-haspopup="dialog" onClick={onOpen}>
                            {dish.name}
                        </button>
                    ) : dish.name}
                </h3>}
                <p>
                    {dish.portions ?? 'Onbekend'} porties · {groupLabel(dish)} ·
                    v{dish.recipeVersion}
                </p>
            </header>
            <p className="text-sm text-muted-foreground">
                Basisrecept voor {dish.baseServings} eters
            </p>
            <ul className="grid gap-1">
                {dish.ingredients.map((item, index) => (
                    <li key={item.name + ':' + index}>
                        <strong>
                            {kitchenQuantity(item.quantity, item.unit)}
                        </strong>{' '}
                        {item.name}
                        {' · Basis ' +
                            number.format(item.baseQuantity) +
                            ' ' +
                            item.unit}
                    </li>
                ))}
            </ul>
            <h4 className="font-semibold">Bereiding</h4>
            {dish.preparationRichText ? (
                <RichTextViewer
                    content={dish.preparationRichText}
                    profile="standard"
                />
            ) : (
                <p className="whitespace-pre-wrap">{dish.preparation}</p>
            )}
            {dish.equipment.length > 0 && (
                <section>
                    <h4 className="font-semibold">Materiaal</h4>
                    <ul>
                        {dish.equipment.map((item, index) => (
                            <li key={item.name + ':' + index}>
                                {item.quantity} × {item.name}
                            </li>
                        ))}
                    </ul>
                </section>
            )}
        </article>
    );
}

type CalendarActions = {
    open: (moment: Moment, dish: Card) => void;
    add: ((moment: Moment) => void) | null;
    people: (selection: MealBreakdown) => void;
};

function MenuCell({
    cell,
    date,
    label,
    actions,
}: {
    cell: Cell;
    date: string;
    label: string;
    actions: CalendarActions | null;
}) {
    const moment = { date, time: cell.time };
    return (
        <div className="grid content-start gap-2">
            <span className="font-semibold md:hidden print:hidden">
                {label}
            </span>
            <MealCounts
                label={dateLabel(date) + ' · ' + label}
                groups={cell.groups}
                total={cell.total}
                onSelect={actions ? (scope) => actions.people({ ...moment, scope }) : undefined}
            />
            {cell.dishes.length === 0 && (
                <span className="text-sm text-muted-foreground">—</span>
            )}
            {orderedDishes(cell.dishes).map((dish) => (
                <div
                    key={dish.id}
                    className={
                        'rounded-md text-sm print:[print-color-adjust:exact] ' +
                        dishColumn(dish).tone
                    }
                >
                    {actions ? (
                        <button
                            type="button"
                            className="min-h-10 w-full cursor-pointer rounded-md p-2 text-left hover:underline focus-visible:outline-2"
                            aria-label={dish.name + ' · ' + groupLabel(dish)}
                            aria-haspopup="dialog"
                            onClick={() => actions.open(moment, dish)}
                        >
                            <strong className="break-words">{dish.name}</strong>
                        </button>
                    ) : (
                        <strong className="block break-words p-2 print:p-1">{dish.name}</strong>
                    )}
                </div>
            ))}
            {actions?.add && (
                <Button
                    variant="ghost"
                    size="sm"
                    className="w-fit"
                    aria-label={
                        'Gerecht toevoegen · ' + dateLabel(date) + ' · ' + label
                    }
                    onClick={() => actions.add?.(moment)}
                >
                    + Gerecht
                </Button>
            )}
            {actions && (
                <button
                    type="button"
                    className="w-fit text-xs underline"
                    aria-haspopup="dialog"
                    onClick={() => actions.people({ ...moment, scope: 'all' })}
                >
                    Bekijk eters
                </button>
            )}
            {actions?.add &&
                cell.advice.map((message) => (
                    <p
                        key={message}
                        className="text-xs font-medium text-muted-foreground"
                        role="status"
                    >
                        {message}
                    </p>
                ))}
        </div>
    );
}

function MenuCalendar({
    days,
    times,
    actions,
}: {
    days: Day[];
    times: Record<string, string>;
    actions: CalendarActions | null;
}) {
    return (
        <div className="rounded-lg border md:max-h-[72vh] md:overflow-auto print:max-h-none print:overflow-visible print:border-0">
            <div className="space-y-4 p-3 md:hidden print:hidden">
                {days.map((day) => (
                    <section key={day.date} className="rounded-lg border">
                        <h3 className="sticky top-0 z-10 rounded-t-lg border-b bg-muted p-3 font-semibold">
                            {dateLabel(day.date)}
                        </h3>
                        {day.moments.map((cell) => (
                            <div
                                key={cell.time}
                                id={
                                    'mobile-' +
                                    momentId({
                                        date: day.date,
                                        time: cell.time,
                                    })
                                }
                                className="border-b p-3 last:border-b-0"
                            >
                                <MenuCell
                                    cell={cell}
                                    date={day.date}
                                    label={times[cell.time]}
                                    actions={actions}
                                />
                            </div>
                        ))}
                    </section>
                ))}
            </div>
            <table className="hidden w-full table-fixed text-left md:table print:table">
                <thead className="sticky top-0 z-20 bg-muted print:static print:table-header-group">
                    <tr>
                        <th
                            scope="col"
                            className="sticky left-0 z-10 w-24 bg-muted p-2 print:static"
                        >
                            Kampdag
                        </th>
                        {Object.entries(times).map(([time, label]) => (
                            <th key={time} scope="col" className="p-2 text-sm">
                                {label}
                            </th>
                        ))}
                    </tr>
                </thead>
                <tbody>
                    {days.map((day) => (
                        <tr
                            key={day.date}
                            className="border-t print:break-inside-avoid"
                        >
                            <th
                                scope="row"
                                className="sticky left-0 z-10 bg-muted p-2 align-top text-sm print:static"
                            >
                                {dateLabel(day.date)}
                            </th>
                            {day.moments.map((cell) => (
                                <td
                                    key={cell.time}
                                    id={momentId({
                                        date: day.date,
                                        time: cell.time,
                                    })}
                                    className="scroll-mt-12 border-l p-2 align-top"
                                >
                                    <MenuCell
                                        cell={cell}
                                        date={day.date}
                                        label={times[cell.time]}
                                        actions={actions}
                                    />
                                </td>
                            ))}
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
}

function KitchenMenu(props: Props) {
    const {
        organisation,
        project,
        date,
        time,
        times,
        archive,
        print,
        view,
        today,
        focus,
        canPlan,
        choices,
    } = props;
    const root = kitchen(organisation.id);
    const projectUrl = root + '/projects/' + project.id;
    const base = projectUrl + '/menu';
    const [draft, setDraft] = useState<Draft | null>(null);
    const [detail, setDetail] = useState<(Moment & { dish: Dish }) | null>(
        null,
    );
    const [breakdown, setBreakdown] = useState<MealBreakdown | null>(null);
    const dishRequest = useRef(0);
    const [search, setSearch] = useState('');
    const [printed, setPrinted] = useState<Pick<
        Props,
        'sheet' | 'days'
    > | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [blocked, setBlocked] = useState(false);
    const [archiveDish, setArchiveDish] = useState(false);
    const [preview, setPreview] = useState<{
        key: string;
        counts: Sheet | null;
    } | null>(null);
    const { sheet, days } = printed ?? props;
    const params = (
        selected: View,
        moment?: Partial<Moment>,
        anchor?: string,
    ) =>
        '?' +
        new URLSearchParams({
            view: selected,
            ...(moment?.date ? { date: moment.date } : {}),
            ...(moment?.time ? { time: moment.time } : {}),
            ...(anchor ? { focus: anchor } : {}),
            ...(archive ? { archive: '1' } : {}),
        });
    const fail = useCallback((failure: unknown) => {
        setError(
            failure instanceof Error ? failure.message : 'De actie is mislukt.',
        );
        if (failure instanceof KitchenRequestError && failure.accessLost) {
            setDraft(null);
            setDetail(null);
            setBreakdown(null);
            setPrinted(null);
            setBlocked(true);
        }
    }, []);

    useEffect(() => {
        if (!focus) return;
        const element = window.matchMedia('(min-width: 768px)').matches
            ? document.getElementById(focus)
            : document.getElementById('mobile-' + focus);
        element?.scrollIntoView({ block: 'center', inline: 'nearest' });
    }, [focus]);

    const show = (moment: Moment, card: Card) => {
        const request = ++dishRequest.current;
        setError(null);
        void kitchenRequest<{ sheet: Sheet | null }>(
            base + params('meal', moment),
        )
            .then(({ sheet: current }) => {
                if (request !== dishRequest.current) return;
                const dish = current?.dishes.find(
                    (item) => item.id === card.id,
                );
                if (dish) {
                    setArchiveDish(false);
                    setDetail({ ...moment, dish });
                } else
                    setError(
                        'Dit gerecht staat niet meer op dit eetmoment. Laad het menu opnieuw.',
                    );
            })
            .catch((failure: unknown) => {
                if (request === dishRequest.current) fail(failure);
            });
    };
    const showBreakdown = (selection: MealBreakdown) => {
        dishRequest.current++;
        setBreakdown(selection);
    };
    const edit = (moment: Moment, dish?: Card) => {
        dishRequest.current++;
        setDetail(null);
        setSearch('');
        setError(null);
        setDraft({
            ...moment,
            id: dish?.id ?? crypto.randomUUID(),
            recipe: dish?.recipeId ?? '',
            fixed: dish?.fixed ?? null,
            group: dish?.group ?? null,
            course: dish?.course ?? null,
            version: dish?.version ?? 0,
        });
    };
    // A dish change invalidates both the menu and the separately loaded allocation.
    const [revision, setRevision] = useState(0);
    const reload = () => router.reload({ onSuccess: () => setRevision((n) => n + 1) });
    const printCurrent = () => {
        const selected = date && view === 'meal' ? { date, time } : undefined;
        void kitchenRequest<Pick<Props, 'sheet' | 'days'>>(
            base + '/print' + params(view, selected),
        )
            .then((result) => {
                flushSync(() => setPrinted(result));
                window.print();
            })
            .catch(fail);
    };
    const chosen = draft
        ? choices.find((choice) => choice.id === draft.recipe)
        : undefined;
    const draftDate = draft?.date;
    const draftTime = draft?.time;
    const draftKey = draft ? momentId(draft) : null;
    const localCounts =
        draftDate === date && draftTime === time && sheet
            ? sheet
            : days
                  .find((day) => day.date === draftDate)
                  ?.moments.find((cell) => cell.time === draftTime);
    useEffect(() => {
        if (!draftDate || !draftTime || !draftKey || localCounts) return;
        if (
            !project.startsOn ||
            !project.endsOn ||
            draftDate < project.startsOn ||
            draftDate > project.endsOn
        )
            return;
        let current = true;
        const query = new URLSearchParams({
            view: 'meal',
            date: draftDate,
            time: draftTime,
        });
        void kitchenRequest<{ sheet: Sheet | null }>(base + '?' + query)
            .then(({ sheet: counts }) => {
                if (current) setPreview({ key: draftKey, counts });
            })
            .catch((failure) => {
                if (current) fail(failure);
            });
        return () => {
            current = false;
        };
    }, [
        base,
        draftDate,
        draftTime,
        draftKey,
        localCounts,
        fail,
        project.startsOn,
        project.endsOn,
    ]);
    const draftCounts =
        localCounts ?? (preview?.key === draftKey ? preview?.counts : null);
    const draftPortions =
        draft?.fixed ??
        (draft?.group ? draftCounts?.groups[draft.group] : draftCounts?.total);
    const printView = view === 'today' ? 'full' : view;
    const currentMeal = date ? { date, time } : null;
    const planning = !print && !archive && view === 'meal';
    const title = planning ? 'In de keuken' : print
        ? view === 'meal'
            ? 'Keukenblad'
            : 'Kampmenu'
        : 'Menu';

    return (
        <KitchenScreen
            organisation={organisation}
            title={title}
            description={planning ? kitchenHelp : 'Plan gerechten per eetmoment en bekijk de porties op het keukenblad.'}
            wide={!planning}
        >
            <Feedback text={error} />
            {blocked ? (
                <Link className="underline" href={root + '/projects'}>
                    Terug naar Proviand-projecten
                </Link>
            ) : !date ? (
                <p>
                    Leg de start- en einddatum van dit project vast in Kompas.
                </p>
            ) : (
                <>
                    {planning && currentMeal && (
                        <MealWorkspace key={revision} organisation={organisation} project={project}
                            date={date} time={time} times={times} mode="plan"
                            planning={{
                                today,
                                add: canPlan ? () => edit(currentMeal) : undefined,
                                open: (dish) => show(currentMeal, dish),
                                counts: (scope) => showBreakdown({ ...currentMeal, scope }),
                                reload,
                            }}
                        />
                    )}
                    {print && (
                        <style>
                            {view === 'meal'
                                ? '@media print { @page { size: portrait; } }'
                                : '@media print { @page { size: landscape; } }'}
                        </style>
                    )}
                    {!planning && <header className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                            <h2 className="text-lg font-semibold">
                                {project.name}
                            </h2>
                            <p>
                                {view === 'meal' && sheet
                                    ? dateLabel(date) +
                                      ' · ' +
                                      (times[time] ??
                                          'Tussendoortje voormiddag')
                                    : project.startsOn +
                                      ' t/m ' +
                                      project.endsOn}
                            </p>
                        </div>
                        {print ? (
                            <Button
                                className="print:hidden"
                                onClick={printCurrent}
                            >
                                Afdrukken
                            </Button>
                        ) : (
                            <div className="flex flex-wrap items-center gap-2 print:hidden">
                                {today && (
                                    <Button
                                        asChild
                                        variant={
                                            view === 'today'
                                                ? 'default'
                                                : 'outline'
                                        }
                                    >
                                        <Link
                                            href={base + params('today')}
                                            aria-current={
                                                view === 'today'
                                                    ? 'page'
                                                    : undefined
                                            }
                                        >
                                            Vandaag
                                        </Link>
                                    </Button>
                                )}
                                <Button
                                    asChild
                                    variant={
                                        view === 'full' ? 'default' : 'outline'
                                    }
                                >
                                    <Link
                                        href={
                                            base +
                                            params(
                                                'full',
                                                { date },
                                                view === 'meal'
                                                    ? momentId({ date, time })
                                                    : undefined,
                                            )
                                        }
                                        aria-current={
                                            view === 'full' ? 'page' : undefined
                                        }
                                    >
                                        Volledig menu
                                    </Link>
                                </Button>
                                <details className="relative">
                                    <summary className="cursor-pointer rounded-md border px-3 py-2 text-sm">
                                        Meer
                                    </summary>
                                    <div className="absolute right-0 z-30 grid min-w-48 gap-2 rounded-md border bg-background p-3 shadow-sm">
                                        <a
                                            className="underline"
                                            href={
                                                base +
                                                '/print' +
                                                params(
                                                    printView,
                                                    printView === 'meal'
                                                        ? { date, time }
                                                        : undefined,
                                                )
                                            }
                                            target="_blank"
                                            rel="noreferrer"
                                        >
                                            {view === 'meal'
                                                ? 'Keukenblad afdrukken'
                                                : 'Menu afdrukken'}
                                        </a>
                                    </div>
                                </details>
                            </div>
                        )}
                    </header>}
                    {view !== 'meal' && (
                        <MenuCalendar
                            days={days}
                            times={times}
                            actions={
                                print
                                    ? null
                                    : {
                                          open: show,
                                          add: canPlan ? edit : null,
                                          people: showBreakdown,
                                      }
                            }
                        />
                    )}
                    {!planning && view === 'meal' && sheet && (
                        <>
                            {sheet.review && <p role="alert">Porties nog te verdelen. Controleer de gerechten via ‘In de keuken’.</p>}
                            {!print && currentMeal && (
                                <div className="flex flex-wrap items-end gap-3">
                                    <DayNavigation
                                        date={date}
                                        min={project.startsOn}
                                        max={project.endsOn}
                                        previous={
                                            project.startsOn &&
                                            date > project.startsOn
                                                ? shift(date, -1)
                                                : null
                                        }
                                        next={
                                            project.endsOn &&
                                            date < project.endsOn
                                                ? shift(date, 1)
                                                : null
                                        }
                                        href={(day) =>
                                            base +
                                            params('meal', { date: day, time })
                                        }
                                        onDate={(day) =>
                                            router.visit(
                                                base +
                                                    params('meal', {
                                                        date: day,
                                                        time,
                                                    }),
                                            )
                                        }
                                    />
                                    <label className="grid gap-1">
                                        Eetmoment
                                        <select
                                            className={selectClass}
                                            value={time}
                                            onChange={(event) =>
                                                router.visit(
                                                    base +
                                                        params('meal', {
                                                            date,
                                                            time: event.target
                                                                .value,
                                                        }),
                                                )
                                            }
                                        >
                                            {Object.entries({
                                                ...times,
                                                ...(time === 'morning-snack'
                                                    ? {
                                                          'morning-snack':
                                                              'Tussendoortje voormiddag',
                                                      }
                                                    : {}),
                                            }).map(([value, name]) => (
                                                <option
                                                    key={value}
                                                    value={value}
                                                >
                                                    {name}
                                                </option>
                                            ))}
                                        </select>
                                    </label>
                                    <Button
                                        variant="outline"
                                        aria-haspopup="dialog"
                                        onClick={() => showBreakdown({ ...currentMeal, scope: 'all' })}
                                    >
                                        Bekijk eters
                                    </Button>
                                </div>
                            )}
                            <MealCounts
                                large
                                label={dateLabel(date) + ' · ' + (times[time] ?? 'Tussendoortje voormiddag')}
                                groups={sheet.groups}
                                total={sheet.total}
                                onSelect={!print && currentMeal
                                    ? (scope) => showBreakdown({ ...currentMeal, scope })
                                    : undefined}
                            />
                            {sheet.dishes.length === 0 && (
                                <p>Nog geen gerecht gepland.</p>
                            )}
                            {orderedDishes(sheet.dishes).map((dish) => (
                                <DishSheet
                                    key={dish.id}
                                    dish={dish}
                                    onOpen={!print && currentMeal ? () => show(currentMeal, dish) : undefined}
                                />
                            ))}
                        </>
                    )}
                    {breakdown && (
                        <MealPortionsDialog
                            canMenu
                            projectUrl={projectUrl}
                            selection={breakdown}
                            mealLabel={times[breakdown.time] ?? 'Tussendoortje voormiddag'}
                            archive={archive}
                            onClose={() => setBreakdown(null)}
                        />
                    )}
                    {detail && (
                        <Dialog
                            open
                            onOpenChange={(open) => {
                                if (!open) setDetail(null);
                            }}
                        >
                            <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
                                <DialogTitle>{detail.dish.name}</DialogTitle>
                                <DialogDescription>
                                    {dateLabel(detail.date)} · {times[detail.time] ?? 'Tussendoortje voormiddag'}
                                </DialogDescription>
                                <Feedback text={error} />
                                {!archive && (detail.dish.group === 'vegi' || detail.dish.group === 'needs') && (
                                    <Link className="font-medium text-primary-text underline" href={projectUrl + '/service?' +
                                        new URLSearchParams({ date: detail.date, time: detail.time, mode: 'serve' })}>
                                        Bekijk de verdeling per persoon in de keuken
                                    </Link>
                                )}
                                <DishSheet dish={detail.dish} showTitle={false} />
                                <div className="flex flex-wrap gap-2">
                                    <Button asChild variant="outline">
                                        <a
                                            href={
                                                base +
                                                '/print' +
                                                params('meal', detail)
                                            }
                                            target="_blank"
                                            rel="noreferrer"
                                        >
                                            Keukenblad afdrukken
                                        </a>
                                    </Button>
                                    {canPlan && (
                                        <Button
                                            variant="outline"
                                            onClick={() =>
                                                edit(detail, detail.dish)
                                            }
                                        >
                                            Gerecht wijzigen
                                        </Button>
                                    )}
                                    {canPlan && !archiveDish && (
                                        <Button
                                            variant="ghost"
                                            onClick={() => setArchiveDish(true)}
                                        >
                                            Uit het menu halen
                                        </Button>
                                    )}
                                    {canPlan && archiveDish && (
                                        <Button
                                            disabled={busy}
                                            onClick={() => {
                                                setBusy(true);
                                                void kitchenRequest(
                                                    base +
                                                        '/dishes/' +
                                                        detail.dish.id,
                                                    'DELETE',
                                                    {
                                                        version:
                                                            detail.dish.version,
                                                    },
                                                )
                                                    .then(() => {
                                                        setDetail(null);
                                                        reload();
                                                    })
                                                    .catch(fail)
                                                    .finally(() =>
                                                        setBusy(false),
                                                    );
                                            }}
                                        >
                                            Gerecht archiveren
                                        </Button>
                                    )}
                                    <Button
                                        variant="ghost"
                                        onClick={() => setDetail(null)}
                                    >
                                        {planning ? 'Terug naar Plannen' : 'Terug naar menu'}
                                    </Button>
                                </div>
                            </DialogContent>
                        </Dialog>
                    )}
                    {draft && (
                        <Dialog
                            open
                            onOpenChange={(open) => {
                                if (!open) setDraft(null);
                            }}
                        >
                            <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
                                <DialogTitle>
                                    {draft.version
                                        ? 'Gerecht wijzigen'
                                        : 'Gerecht toevoegen'}
                                </DialogTitle>
                                <Feedback text={error} />
                                <form
                                    className="grid gap-3"
                                    onSubmit={(event) => {
                                        event.preventDefault();
                                        if (!chosen || busy) return;
                                        setBusy(true);
                                        setError(null);
                                        void kitchenRequest(
                                            base + '/dishes/' + draft.id,
                                            'PUT',
                                            {
                                                date: draft.date,
                                                time: draft.time,
                                                recipe: draft.recipe,
                                                recipeVersion: chosen.version,
                                                fixed: draft.fixed,
                                                group: draft.group,
                                                course: draft.course,
                                                version: draft.version,
                                            },
                                        )
                                            .then(() => {
                                                setDraft(null);
                                                reload();
                                            })
                                            .catch(fail)
                                            .finally(() => setBusy(false));
                                    }}
                                >
                                    <label className="grid gap-1">
                                        Datum
                                        <Input
                                            type="date"
                                            min={project.startsOn ?? undefined}
                                            max={project.endsOn ?? undefined}
                                            required
                                            value={draft.date}
                                            onChange={(event) =>
                                                setDraft({
                                                    ...draft,
                                                    date: event.target.value,
                                                })
                                            }
                                        />
                                    </label>
                                    <label className="grid gap-1">
                                        Eetmoment
                                        <select
                                            className={selectClass}
                                            value={draft.time}
                                            onChange={(event) =>
                                                setDraft({
                                                    ...draft,
                                                    time: event.target.value,
                                                })
                                            }
                                        >
                                            {Object.entries({
                                                ...times,
                                                ...(draft.time ===
                                                'morning-snack'
                                                    ? {
                                                          'morning-snack':
                                                              'Tussendoortje voormiddag',
                                                      }
                                                    : {}),
                                            }).map(([key, label]) => (
                                                <option key={key} value={key}>
                                                    {label}
                                                </option>
                                            ))}
                                        </select>
                                    </label>
                                    <label className="grid gap-1">
                                        Zoek recept
                                        <Input
                                            type="search"
                                            value={search}
                                            onChange={(event) =>
                                                setSearch(event.target.value)
                                            }
                                        />
                                    </label>
                                    <label className="grid gap-1">
                                        Recept
                                        <select
                                            required
                                            className={selectClass}
                                            value={draft.recipe}
                                            onChange={(event) =>
                                                setDraft({
                                                    ...draft,
                                                    recipe: event.target.value,
                                                })
                                            }
                                        >
                                            <option value="">
                                                Kies een recept
                                            </option>
                                            {choices
                                                .filter(
                                                    (choice) =>
                                                        choice.id ===
                                                            draft.recipe ||
                                                        choice.name
                                                            .toLocaleLowerCase(
                                                                'nl-BE',
                                                            )
                                                            .includes(
                                                                search
                                                                    .trim()
                                                                    .toLocaleLowerCase(
                                                                        'nl-BE',
                                                                    ),
                                                            ),
                                                )
                                                .map((choice) => (
                                                    <option
                                                        key={choice.id}
                                                        value={choice.id}
                                                    >
                                                        {choice.name}
                                                    </option>
                                                ))}
                                        </select>
                                    </label>
                                    {choices.length === 0 && (
                                        <p>
                                            Er zijn nog geen recepten om te
                                            kiezen.
                                        </p>
                                    )}
                                    <label className="grid gap-1">
                                        Gang
                                        <select
                                            className={selectClass}
                                            value={draft.course ?? ''}
                                            onChange={(event) =>
                                                setDraft({
                                                    ...draft,
                                                    course: (event.target
                                                        .value ||
                                                        null) as Course | null,
                                                })
                                            }
                                        >
                                            <option value="">
                                                Gang niet bepaald
                                            </option>
                                            {Object.entries(courses).map(
                                                ([key, label]) => (
                                                    <option
                                                        key={key}
                                                        value={key}
                                                    >
                                                        {label}
                                                    </option>
                                                ),
                                            )}
                                        </select>
                                    </label>
                                    <label className="grid gap-1">
                                        Porties
                                        <select
                                            className={selectClass}
                                            value={
                                                draft.fixed !== null
                                                    ? 'fixed'
                                                    : (draft.group ?? 'all')
                                            }
                                            onChange={(event) => {
                                                const value = event.target.value;
                                                const group = countColumns.find(
                                                    (column) => column.key === value,
                                                )?.key;
                                                setDraft({
                                                    ...draft,
                                                    fixed:
                                                        value === 'fixed'
                                                            ? (draft.fixed ?? 0)
                                                            : null,
                                                    group:
                                                        group && group !== 'total'
                                                            ? group
                                                            : null,
                                                });
                                            }}
                                        >
                                            {countColumns.map(({ key, label }) => (
                                                <option
                                                    key={key}
                                                    value={key === 'total' ? 'all' : key}
                                                >
                                                    {key === 'total'
                                                        ? 'Voor alle eters'
                                                        : 'Voor eetgroep ' + label}
                                                </option>
                                            ))}
                                            <option value="fixed">
                                                Ander aantal porties
                                            </option>
                                        </select>
                                    </label>
                                    {draft.fixed !== null && (
                                        <label className="grid gap-1">
                                            Vast aantal
                                            <Input
                                                type="number"
                                                min={0}
                                                max={100000}
                                                required
                                                value={draft.fixed}
                                                onChange={(event) =>
                                                    setDraft({
                                                        ...draft,
                                                        fixed:
                                                            event.target
                                                                .valueAsNumber ||
                                                            0,
                                                    })
                                                }
                                            />
                                        </label>
                                    )}
                                    <p aria-live="polite">
                                        {draftPortions == null
                                            ? 'Porties onbekend'
                                            : draftPortions + ' porties'}
                                    </p>
                                    <div className="flex justify-end gap-2">
                                        <Button
                                            type="button"
                                            variant="outline"
                                            onClick={() => setDraft(null)}
                                        >
                                            Annuleren
                                        </Button>
                                        <Button
                                            disabled={busy || !chosen}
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

type ServiceProps = Pick<Props, 'organisation' | 'project' | 'date' | 'time' | 'times'> & {
    service: true;
    mode: 'cook' | 'serve';
};
type ServiceMeal = {
    sheet: Sheet;
    people: ServicePerson[] | null;
    expired: boolean;
    totalOverride: number | null;
    stale: boolean;
    confirmed?: boolean;
    canSave: boolean;
    version?: number;
    stamp?: string;
    assignments?: { key: string; dish: string }[];
    ordinary?: string | null;
};

function PersonNeeds({ person }: { person: ServicePerson }) {
    return (
        <div className="min-w-0 space-y-1 break-words">
            <h4 className="font-semibold">{person.name}</h4>
            <DietSummary diet={person} />
            {person.projectInstruction && <p className="text-sm whitespace-pre-wrap">{person.projectInstruction}</p>}
            {person.mealChoice === 'undecided' && <p>Maaltijdkeuze nog onbekend</p>}
            {person.changed && <strong className="text-destructive">Fiche gewijzigd. Controleer eerst de gegevens bij Eters.</strong>}
        </div>
    );
}

function RecipeDetails({ dish }: { dish: Dish }) {
    const [open, setOpen] = useState(false);
    return <>
        <Button type="button" variant="outline" aria-haspopup="dialog" aria-label={'Recept en bereiding · ' + dish.name}
            onClick={() => setOpen(true)} className="min-h-11 w-fit">Recept</Button>
        {open && <Dialog open onOpenChange={setOpen}>
            <DialogContent className="max-h-[88dvh] min-w-0 overflow-y-auto sm:max-w-2xl print:hidden">
                <DialogTitle className="break-words">{dish.name}</DialogTitle>
                <DialogDescription>Recept en bereiding · {dish.portions === null ? 'Aantal nog te controleren' : dish.portions + ' porties'}</DialogDescription>
                <DishSheet dish={dish} showTitle={false} />
            </DialogContent>
        </Dialog>}
    </>;
}

function scaledDish(dish: Dish, portions: number | null): Dish {
    return { ...dish, portions, ingredients: dish.ingredients.map((item) => ({
        ...item, quantity: portions === null ? null : item.baseQuantity * portions / dish.baseServings,
    })) };
}

function SharedMain({ meal, people, mains, draft, apply }: {
    meal: ServiceMeal;
    people: ServicePerson[];
    mains: Dish[];
    draft: Allocation;
    apply: (next: Allocation) => void;
}) {
    const [open, setOpen] = useState(false);
    const [keys, setKeys] = useState<string[]>([]);
    const [dishId, setDishId] = useState('');
    const selected = people.filter((p) => keys.includes(p.key));
    const next = shareDish(draft, people, mains, keys, dishId);
    const proposal = next && distribution(meal, next);
    const dish = mains.find((item) => item.id === dishId);
    const close = () => {
        setKeys([]);
        setDishId('');
        setOpen(false);
    };
    if (!open) return (
        <Button className="min-h-11 max-sm:px-2" variant="outline" aria-haspopup="dialog" onClick={() => setOpen(true)}>
            Samen koken
        </Button>
    );
    return (
        <Dialog open onOpenChange={(value) => { if (!value) close(); }}>
          <DialogContent className="max-h-[90dvh] min-w-0 overflow-y-auto sm:max-w-2xl print:hidden">
            <DialogTitle>Samen koken · {keys.length} gekozen</DialogTitle>
            <DialogDescription>Vink minstens twee personen aan. Vergelijk hun volledige fiches en controleer ook de andere gangen.</DialogDescription>
            {selected.length > 0 && <details className="rounded-lg border bg-primary-subtle p-2 text-sm">
                <summary className="cursor-pointer font-semibold">Gekozen op alle pagina’s · {selected.length}</summary>
                <p className="mt-1 max-h-28 overflow-auto break-words">{selected.map((person) => person.name).join(' · ')}</p>
                <button type="button" className="min-h-11 underline" onClick={() => { setKeys([]); setDishId(''); }}>Selectie wissen</button>
            </details>}
            <ModulePages label="Samen koken" items={people} size={4} key={meal.stamp}>
                {(pageRows) => (
                    <div className="grid min-w-0 gap-2 sm:grid-cols-2">
                        {pageRows.map((p) => <div key={p.key} className="min-w-0 space-y-2 rounded-lg border bg-background p-3">
                            <PersonNeeds person={p} />
                            <label className="flex items-center gap-2 text-sm">
                                <input type="checkbox" className="size-5 shrink-0" disabled={p.changed} checked={keys.includes(p.key)}
                                    aria-label={'Samen koken voor ' + p.name}
                                    onChange={(event) => {
                                        setKeys(event.target.checked ? [...keys, p.key] : keys.filter((key) => key !== p.key));
                                        setDishId('');
                                    }} />
                                {mains.find((dish) => dish.id === draft.selected[p.key])?.name ?? 'Nog geen keuze'}
                            </label>
                        </div>)}
                    </div>
                )}
            </ModulePages>
            {keys.length >= 2 && <>
                <label className="grid min-w-0 gap-1">
                    Gedeeld hoofdgerecht
                    <select className={selectClass} value={dishId} onChange={(event) => setDishId(event.target.value)}>
                        <option value="">Kies een gerecht voor deze groep</option>
                        {mains.map((dish) => {
                            const blocked = selected.some((p) => p.conflicts[dish.id]);
                            return <option key={dish.id} value={dish.id} disabled={blocked}>
                                {dish.name} · {groupLabel(dish)}{blocked ? ' · geblokkeerd' : ''}
                            </option>;
                        })}
                    </select>
                </label>
                {mains.map((dish) => {
                    const conflicts = selected.filter((p) => p.conflicts[dish.id]);
                    return conflicts.length > 0 && <p key={dish.id} className="text-sm font-medium text-destructive">
                        {dish.name} is geblokkeerd voor {conflicts.map((p) => p.name + ' (' + p.conflicts[dish.id].join(', ') + ')').join(' · ')}.
                    </p>;
                })}
                {proposal && dish && <div className="min-w-0 rounded-lg border p-3">
                    <p className="text-sm font-medium">
                        {proposal.ready ? 'Voorstel voor dit gerecht · ' + proposal.portions[dish.id] + ' porties in totaal' :
                            'De porties zijn pas bekend als de volledige verdeling klopt.'}
                    </p>
                    <RecipeDetails dish={scaledDish(dish, proposal.ready ? proposal.portions[dish.id] : null)} />
                </div>}
                <p className="text-sm">Dit vervangt hun huidige keuze in het voorstel. Controleer het recept en de producten voor je de hele maaltijd bevestigt.</p>
                <Button disabled={!next} onClick={() => {
                    if (next) { apply(next); close(); }
                }}>Voorstel aanpassen voor {keys.length} eters</Button>
            </>}
            <Button variant="outline" onClick={close}>Annuleren</Button>
          </DialogContent>
        </Dialog>
    );
}

type ServicePrint = {
    recipes: boolean;
    count: number;
    total: number;
    groups: { dish: Dish; members: ServicePerson[] }[];
    other: Dish[];
};

export function ServiceReport({ report, title }: { report: ServicePrint; title: string }) {
    return <div className="hidden print:block">
        <h2 className="text-lg font-bold">{title} · {report.recipes ? 'Recepten per groep' : 'Uitdelen'}</h2>
        <p>Vertrouwelijk · {report.count} van {report.total} personen met aandachtspunten</p>
        {report.recipes && <p>Hoeveelheden gelden voor alle porties van elk getoond gerecht, ook bij een filter.</p>}
        <p>Controleer voor het uitdelen alle gangen, etiketten, kruiscontact en persoonlijke afspraken.</p>
        {report.groups.map(({ dish, members }) => (
            <section key={dish.id} className="mt-4 border-t pt-3">
                <header className="break-after-avoid">
                    <h3 className="text-lg font-bold">{dish.name}</h3>
                    <p>{members.length} op deze lijst · {dish.portions} porties in totaal</p>
                </header>
                {members.map((person) => <div key={person.key} className="break-inside-avoid py-2">
                    <div className="flex items-start gap-2">
                        <span className="mt-1 size-4 shrink-0 border border-black" aria-hidden="true" />
                        <PersonNeeds person={person} />
                    </div>
                    {report.other.filter((d) => person.conflicts[d.id]).map((d) =>
                        <p key={d.id} className="font-semibold">Controle nodig · {d.name} vermeldt {person.conflicts[d.id].join(', ')}.</p>)}
                </div>)}
                {report.recipes && <DishSheet dish={dish} showTitle={false} />}
            </section>
        ))}
        {report.other.length > 0 && <p className="mt-4 border-t pt-2">
            Andere gangen zonder toewijzing per persoon · {report.other.map((d) => d.name).join(' · ')}. Zie het keukenblad.
        </p>}
    </div>;
}

const kitchenHelp = 'Kies een dag en eetmoment. Plan gerechten bij Plannen, open recepten bij Koken en controleer de porties bij Verdelen. Na bevestiging wordt Verdelen de taak Uitdelen.';

type PlanningActions = {
    today: string | null;
    add?: () => void;
    open: (dish: Dish) => void;
    counts: (scope: MealBreakdown['scope']) => void;
    reload: () => void;
};

type WorkspaceProps = Pick<ServiceProps, 'organisation' | 'project' | 'date' | 'time' | 'times'> & (
    { mode: 'plan'; planning: PlanningActions } |
    { mode: ServiceProps['mode']; planning?: never }
);

function MealPanel({ title, actions, children }: { title: string; actions: ReactNode; children: ReactNode }) {
    return (
        <section aria-label={title} className="min-w-0 rounded-xl border bg-card">
            <header className="flex min-h-16 flex-wrap items-center justify-between gap-2 rounded-t-xl border-b bg-muted/50 px-3 py-2">
                <h3 className="text-base font-semibold">{title}</h3>
                <div className="flex min-w-0 flex-wrap items-center gap-2">{actions}</div>
            </header>
            <div className="grid min-w-0 grid-cols-1 divide-y [&>nav]:px-3 [&>nav]:py-1">{children}</div>
        </section>
    );
}

function MealRow({ children, controls }: { children: ReactNode; controls: ReactNode }) {
    return (
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 p-3">
            <div className="grid min-w-0 flex-1 basis-56 gap-1 [overflow-wrap:anywhere]">{children}</div>
            <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2 max-sm:w-full">{controls}</div>
        </div>
    );
}

function MealWorkspace({ organisation, project, date, time, times, mode: initial, planning }: WorkspaceProps) {
    const base = kitchen(organisation.id) + '/projects/' + project.id;
    const query = new URLSearchParams({ date: date ?? '', time }).toString();
    const url = base + '/service/meal';
    const [mode, setMode] = useState(initial);
    const [meal, setMeal] = useState<ServiceMeal | null>(null);
    const [draft, setDraft] = useState<Allocation>({ ordinary: '', selected: {} });
    const [type, setType] = useState('');
    const [substance, setSubstance] = useState('');
    const [search, setSearch] = useState('');
    const [checked, setChecked] = useState(false);
    const [busy, setBusy] = useState(false);
    const [dirty, setDirty] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [printing, setPrinting] = useState<ServicePrint | null>(null);
    const [served, setServed] = useState<string[]>([]);
    const [view, setView] = useState<'diners' | 'groups' | 'ordinary' | 'print' | 'filters' | 'dishes' | 'review' | null>(null);
    const [status, setStatus] = useState('');
    const [dishFilter, setDishFilter] = useState('');
    const [dishPeople, setDishPeople] = useState('');
    const clearFilters = useCallback(() => {
        setSearch('');
        setType('');
        setSubstance('');
        setStatus('');
        setDishFilter('');
    }, []);
    const pending = dirty || served.length > 0;
    const discard = dirty ? 'Je voorstel is nog niet bewaard. Wil je het verlaten?' :
        'De uitdeelvinkjes gelden alleen op dit scherm. Wil je ze wissen?';
    useEffect(() => {
        if (!pending) return;
        const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = true; };
        const unsubscribe = router.on('before', () => window.confirm(discard));
        window.addEventListener('beforeunload', warn);
        return () => { unsubscribe(); window.removeEventListener('beforeunload', warn); };
    }, [pending, discard]);
    const sequence = useRef(0);

    const refresh = useCallback(async (payload?: unknown) => {
        if (!date) return;
        const id = ++sequence.current;
        setBusy(true);
        setError(null);
        if (!payload) setMeal(null);
        try {
            const result = payload
                ? await kitchenRequest<ServiceMeal>(url, 'PUT', payload)
                : await kitchenRequest<ServiceMeal>(url + '?' + query);
            if (sequence.current !== id) return;
            setMeal(result);
            setDraft(propose(result));
            setServed([]);
            setChecked(false);
            setDirty(false);
            setView(null);
            setDishPeople('');
            clearFilters();
            if (!result.people) setMode((current) => current === 'serve' ? 'cook' : current);
        } catch (reason) {
            if (sequence.current !== id) return;
            if (!(reason instanceof KitchenRequestError) || reason.status !== 422) setMeal(null);
            setError(reason instanceof KitchenRequestError ? reason.message : 'Laden mislukt. Vernieuw de maaltijd.');
        } finally {
            if (sequence.current === id) setBusy(false);
        }
    }, [date, url, query, clearFilters]);

    useEffect(() => {
        void refresh();
        const clear = () => {
            ++sequence.current;
            setMeal(null);
            clearFilters();
            setView(null);
            setDishPeople('');
            setPrinting(null);
        };
        const restore = (event: PageTransitionEvent) => { if (event.persisted) void refresh(); };
        window.addEventListener('pagehide', clear);
        window.addEventListener('pageshow', restore);
        return () => {
            ++sequence.current;
            window.removeEventListener('pagehide', clear);
            window.removeEventListener('pageshow', restore);
        };
    }, [refresh, clearFilters]);

    // Re-check the active meal when a cook returns from another tab. Preserve
    // an unsaved selection only while the data and the permissions still match.
    useEffect(() => {
        if (!meal || !date || busy || printing) return;
        let current = true;
        const recheck = async () => {
            if (document.visibilityState !== 'visible') return;
            try {
                const fresh = await kitchenRequest<ServiceMeal>(url + '?' + query);
                if (!current) return;
                if (fresh.stamp !== meal.stamp || fresh.version !== meal.version || fresh.canSave !== meal.canSave || !fresh.people) {
                    setDraft(propose(fresh));
                    setServed([]);
                    setChecked(false);
                    setDirty(false);
                    clearFilters();
                    setView(null);
                    setDishPeople('');
                    if (!fresh.people) setMode((current) => current === 'serve' ? 'cook' : current);
                    setMeal(fresh);
                }
            } catch {
                if (current) {
                    setMeal(null);
                    setError('Controle mislukt. Vernieuw de maaltijd.');
                }
            }
        };
        document.addEventListener('visibilitychange', recheck);
        return () => {
            current = false;
            document.removeEventListener('visibilitychange', recheck);
        };
    }, [meal, date, busy, printing, query, url, clearFilters]);

    const mealUrl = (day: string, slot: string, task: WorkspaceProps['mode']) =>
        task === 'plan'
            ? base + '/menu?' + new URLSearchParams({ view: 'meal', date: day, time: slot })
            : base + '/service?' + new URLSearchParams({ date: day, time: slot, mode: task });
    const selectMeal = (day: string, slot = time) => mealUrl(day, slot, mode);
    const people = meal?.people ?? [];
    const dishes = orderedDishes(meal?.sheet.dishes ?? []);
    const mains = mainDishes(dishes);
    const active = Boolean(meal?.confirmed && !dirty);
    const changeMode = (next: WorkspaceProps['mode']) => {
        if (!date) return;
        // Crossing into or out of planning refreshes the menu rights and recipe choices.
        if (next !== mode && (planning || next === 'plan')) {
            router.visit(mealUrl(date, time, next), { preserveScroll: true });
            return;
        }
        if (next === 'plan') return;
        clearFilters();
        setView(null);
        setDishPeople('');
        setMode(next);
        router.replace({ url: mealUrl(date, time, next),
            preserveScroll: true, preserveState: true });
    };
    const visible = people.filter((p) => {
        if (mode !== 'serve') return true;
        const assigned = draft.selected[p.key];
        const done = active ? served.includes(p.key) : meal?.canSave && !!assigned;
        if (status === 'open' && done || status === 'done' && !done) return false;
        if (dishFilter && dishFilter !== assigned) return false;
        return matchesPerson(p, type, search, substance);
    });
    const substances = new Map(people.flatMap((p) => p.needs.map((n) => [n.substance, n.name] as const)));
    const allocation = meal && distribution(meal, draft);
    const hasPlan = people.length > 0 || meal?.sheet.review || meal?.stale || meal?.confirmed;
    const editable = Boolean(meal?.canSave && hasPlan && !active);
    const filterCount = [type, status, dishFilter, substance, search.trim()].filter(Boolean).length;
    const filtered = mode === 'serve' && people.length > 0 && filterCount > 0;
    const changed = people.some((p) => p.changed);
    const flagged = people.filter((p) => dishes.some((d) => p.conflicts[d.id])).length;
    const showPreview = Boolean(!planning && editable && allocation?.ready && !active && !changed);
    const prepared = (dish: Dish): Dish => {
        if (planning) return dish;
        const portions = allocation?.portions[dish.id];
        if (portions === undefined) return dish;
        if (!showPreview) return dirty ? scaledDish(dish, null) : dish;
        return scaledDish(dish, portions);
    };
    const update = (next: Allocation) => {
        setDraft(next);
        setServed([]);
        setChecked(false);
        setDirty(true);
        setError(null);
    };
    const confirmPlan = () => {
        if (!meal || !allocation?.ready || !checked || !editable || changed || busy || filtered) return;
        setView(null);
        void refresh({
            date, time, checked, version: meal.version, stamp: meal.stamp, ordinary: draft.ordinary || null,
            assignments: people.map(({ key }) => ({ key, dish: draft.selected[key] })),
        });
    };
    const printNames = async (recipes: boolean) => {
        if (!meal || !active || busy || !visible.length) return;
        const keys = visible.map((p) => p.key);
        setBusy(true);
        setError(null);
        const id = ++sequence.current;
        try {
            const fresh = await kitchenRequest<ServiceMeal>(url + '?' + query);
            if (sequence.current !== id) return;
            const grouped = confirmedGroups(meal, fresh, keys);
            if (!fresh.people || !grouped) {
                setMeal(null);
                setError('De gegevens of je toegang zijn gewijzigd. Vernieuw voor je afdrukt.');
                return;
            }
            const all = orderedDishes(fresh.sheet.dishes);
            const primary = mainDishes(all);
            const report = {
                recipes, count: keys.length, total: fresh.people.length,
                groups: primary.flatMap((dish) => {
                    const members = grouped.get(dish.id);
                    return members ? [{ dish, members }] : [];
                }),
                other: all.filter((d) => !primary.includes(d)),
            };
            flushSync(() => {
                setView(null);
                setPrinting(report);
            });
            window.print();
        } catch {
            if (sequence.current === id) {
                setMeal(null);
                setError('De namen konden niet opnieuw gecontroleerd worden. Vernieuw de maaltijd.');
            }
        } finally {
            setPrinting(null);
            if (sequence.current === id) setBusy(false);
        }
    };
    const dishName = (id: string) => mains.find((d) => d.id === id)?.name ?? 'Nog te kiezen';
    const review = people.length > 0 && !active;
    const showShared = editable && !busy && visible.length >= 2 && mains.length > 0;
    const mainTotal = mains.reduce((sum, d) => sum + (d.portions ?? 0), 0);
    const mismatch = meal && mains.length > 0 && !meal.stale && meal.sheet.total !== null &&
        mains.every((d) => d.portions !== null) && mainTotal !== meal.sheet.total;
    const title = date ? dateLabel(date) + ' · ' + (times[time] ?? 'Tussendoortje voormiddag') : project.name;
    const fullMenu = date ? base + '/menu?' + new URLSearchParams({ view: 'full', date, focus: momentId({ date, time }) }) : base + '/menu';
    return (
        <>
            {!date ? <p>Vul eerst de begin- en einddatum van het project in.</p> : (
                <div className="grid min-w-0 grid-cols-1 gap-2 sm:gap-4 print:hidden [html:has(&)]:[scrollbar-gutter:stable]">
                    <div className="flex flex-wrap items-end gap-2">
                        <div className="min-w-0 max-sm:w-full">
                            <DayNavigation date={date} min={project.startsOn} max={project.endsOn}
                                previous={project.startsOn && date > project.startsOn ? shift(date, -1) : null}
                                next={project.endsOn && date < project.endsOn ? shift(date, 1) : null}
                                href={(day) => selectMeal(day)} onDate={(day) => router.visit(selectMeal(day))} />
                        </div>
                        <label className="grid min-w-0 flex-1 gap-1 sm:flex-initial"><span className="sr-only sm:not-sr-only">Eetmoment</span>
                            <select className={selectClass} value={time} onChange={(event) => router.visit(selectMeal(date, event.target.value))}>
                                {Object.entries(times).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                                {time === 'morning-snack' && !times[time] && <option value={time}>Tussendoortje voormiddag</option>}
                            </select>
                        </label>
                        <Button className="min-h-11 min-w-11 max-sm:px-2" variant="outline" disabled={busy} aria-label="Vernieuwen" onClick={() => {
                            if (planning) planning.reload();
                            else if (!pending || window.confirm(discard)) void refresh();
                        }}><RefreshCw aria-hidden="true" className="sm:hidden" /><span className="hidden sm:inline">Vernieuwen</span></Button>
                    </div>
                    {error && <p role="alert" className="text-destructive">{error}</p>}
                    {busy && <p role="status">{meal ? 'Gegevens controleren…' : 'Maaltijd laden…'}</p>}
                    {meal && allocation && <>
                        <ModuleTasks label="Maaltijd" tasks={[
                            { label: 'Plannen', icon: ClipboardList, active: mode === 'plan', select: () => changeMode('plan') },
                            { label: 'Koken', icon: ChefHat, active: mode === 'cook', select: () => changeMode('cook') },
                            ...(meal.people ? [{ label: active ? 'Uitdelen' : 'Verdelen', icon: HandPlatter,
                                active: mode === 'serve', select: () => changeMode('serve') }] : []),
                        ]} />
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <h2 className="text-sm font-semibold sm:text-base">{title}</h2>
                            <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs font-medium text-primary-text underline sm:text-sm">
                                <Link href={fullMenu} aria-label="Volledig menu"><span className="hidden sm:inline">Volledig menu</span><span className="sm:hidden">Menu</span></Link>
                                <Link href={base + '/menu/print?view=meal&' + query} aria-label="Keukenblad zonder namen">Keukenblad<span className="hidden sm:inline"> zonder namen</span></Link>
                            </div>
                        </div>
                        <ModuleTotals label="Hele maaltijd" totals={[
                            { label: 'Eters', value: meal.sheet.total, icon: Users, tone: 'primary', dialog: true, onSelect: () => setView('diners') },
                            ...(meal.people ? [{ label: active && mode === 'serve' ? 'Wachtend' : 'Aparte borden',
                                value: active && mode === 'serve' ? people.length - served.length : people.length,
                                icon: HandPlatter, tone: 'attention' as const, onSelect: () => {
                                    changeMode('serve');
                                    if (active && mode === 'serve') setStatus('open');
                                } }] : []),
                            { label: 'Gerechten', value: dishes.length, icon: CookingPot, tone: 'ready', dialog: true, onSelect: () => setView('dishes') },
                        ]} />
                        {dirty && <p className="text-sm" role="status">Nog niet bewaard. Bevestig de verdeling bij Verdelen voordat je een andere maaltijd opent.</p>}
                        {flagged > 0 && <p role="status" className="rounded-lg border border-warning/40 bg-warning/10 p-2 text-sm font-semibold text-warning-text">
                            Controleer de vermelde stoffen bij {flagged} {flagged === 1 ? 'persoon' : 'personen'} voor de hele maaltijd, ook bij een filter.
                        </p>}
                        {meal.totalOverride != null && <p className="text-sm">Ingesteld totaal · {meal.totalOverride}</p>}
                        {planning && view === 'groups' && <Dialog open onOpenChange={(open) => { if (!open) setView(null); }}>
                            <DialogContent className="max-h-[85dvh] overflow-y-auto print:hidden">
                                <DialogTitle>Eetgroepen</DialogTitle>
                                <DialogDescription>{title} · Kies een groep om de telling te bekijken.</DialogDescription>
                                <MealCounts large groups={meal.sheet.groups} total={meal.sheet.total} label={title}
                                    onSelect={(scope) => { setView(null); planning.counts(scope); }} />
                            </DialogContent>
                        </Dialog>}
                        {view === 'diners' && <MealPortionsDialog projectUrl={base} selection={{ date, time, scope: 'all' }}
                            mealLabel={times[time]} onClose={() => setView(null)} />}
                        {view === 'dishes' && <Dialog open onOpenChange={(open) => { if (!open) setView(null); }}>
                            <DialogContent className="max-h-[85dvh] overflow-y-auto print:hidden">
                                <DialogTitle>Gerechten</DialogTitle>
                                <DialogDescription>{title} · {active ? 'Verdeling bevestigd' : 'Controleer de verdeling'}</DialogDescription>
                                {!dishes.length && <p>Nog geen gerechten gepland.</p>}
                                <ModulePages items={dishes} label="Gerechten">
                                    {(rows) => <div className="divide-y">{rows.map((d) => <div key={d.id} className="flex items-center justify-between gap-2 py-2">
                                        <span className="min-w-0 break-words">{d.name} · {prepared(d).portions ?? '—'} porties</span>
                                        <RecipeDetails dish={prepared(d)} />
                                    </div>)}</div>}
                                </ModulePages>
                            </DialogContent>
                        </Dialog>}
                        {meal.expired && <p>De bewaartermijn van de voedingsgegevens is verstreken.</p>}
                        {!meal.expired && !meal.people && <p>Je ziet het anonieme keukenblad. Voor namen en voedingsnoden zijn extra rechten nodig.</p>}
                        {meal.sheet.review && !meal.stale && <p role="alert" className="rounded-lg border p-3 font-semibold">
                            Meerdere hoofdgerechten voor dezelfde groep. Open Verdelen en kies de porties of vraag het aan de keukenverantwoordelijke.
                        </p>}
                        {meal.stale && <p role="alert" className="rounded-lg border p-3 font-semibold">De maaltijd is gewijzigd. Controleer en bevestig de verdeling opnieuw.</p>}
                        {mismatch && !showPreview && <p role="alert" className="rounded-lg border p-3 font-semibold">
                            Het menu telt {mainTotal} hoofdporties voor {meal.sheet.total} eters. Controleer de verdeling voor je kookt.
                        </p>}
                        {meal.people && <>
                            {people.length === 0 && <p className="text-sm">Voor dit eetmoment staan er geen persoonlijke aandachtspunten op de lijst.</p>}
                        </>}
                        {mode !== 'serve' ? <>
                            {mode === 'cook' && people.some((person) => !draft.selected[person.key] || (!editable && !active)) && (
                                <button type="button" className="min-h-11 rounded-xl border border-warning/40 bg-warning/10 p-3 text-left font-semibold text-warning-text"
                                    onClick={() => changeMode('serve')}>Nog in te delen · Bekijk alle aandachtspunten</button>
                            )}
                            {changed && <p role="alert" className="text-destructive">Er zijn fiches gewijzigd. Controleer die eerst bij Eters.</p>}
                            <MealPanel title={planning ? 'Gerechten plannen' : 'Gerechten bereiden'} actions={planning ? <>
                                {planning.today && <Button asChild variant="outline"><Link href={base + '/menu?view=today'}>Vandaag</Link></Button>}
                                <Button variant="outline" aria-haspopup="dialog" onClick={() => setView('groups')}>Eetgroepen</Button>
                                {planning.add && <Button aria-haspopup="dialog" onClick={planning.add}>+ Gerecht</Button>}
                            </> : meal.people && <Button variant="outline" onClick={() => changeMode('serve')}>Bekijk per persoon</Button>}>
                                {active && <p role="status" className="px-3 py-2 text-sm font-medium">Verdeling bevestigd · {meal.sheet.total} hoofdporties</p>}
                                {review && mode === 'cook' && <p role="status" className="px-3 py-2 text-sm">
                                    {showPreview ? 'Voorstel voor de hele maaltijd. Controleer de recepten en bevestig bij Verdelen.' :
                                        dirty ? 'Verdeling nog open. Controleer de keuzes voor je de hoeveelheden gebruikt.' :
                                        'Verdeling nog open. De recepten tonen de aantallen uit Menu.'}
                                </p>}
                                {!dishes.length && <p className="p-3 text-sm">Nog geen gerecht gepland. {!planning &&
                                    <button className="underline" onClick={() => changeMode('plan')}>Naar Plannen</button>}</p>}
                                <ModulePages items={dishes} label="Gerechten van deze maaltijd">{(pageDishes) => <>{pageDishes.map((item) => {
                                    const dish = prepared(item);
                                    const group = planning ? [] : people.filter((p) => draft.selected[p.key] === dish.id && (editable || active));
                                    const conflicts = planning ? [] : people.filter((person) => person.conflicts[item.id]);
                                    return <MealRow key={dish.id} controls={<>
                                        <strong className="text-sm tabular-nums">{dish.portions ?? 'Onbekend'} porties</strong>
                                        <RecipeDetails dish={dish} />
                                        {planning?.add && <Button variant="outline" aria-haspopup="dialog" aria-label={'Beheren · ' + dish.name}
                                            onClick={() => planning.open(dish)}>Beheren</Button>}
                                    </>}>
                                        <h4 className="font-semibold">{dish.name}</h4>
                                        <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                                            {dish.course && <span>{courses[dish.course]}</span>}
                                            <span className={'rounded-md px-2 py-0.5 text-xs font-medium ' + dishColumn(dish).tone}>{groupLabel(dish)}</span>
                                            {showPreview && mains.includes(item) && <span>Voorstel</span>}
                                        </div>
                                        {!!conflicts.length && <p className="font-medium text-destructive">
                                            Controle nodig · {conflicts.map((p) => p.name + ' (' + p.conflicts[dish.id].join(', ') + ')').join(' · ')}
                                        </p>}
                                        {group.length > 0 && <button className="min-h-11 justify-self-start text-sm font-semibold text-primary-text underline" type="button"
                                            aria-haspopup="dialog" onClick={() => setDishPeople(dish.id)}>Voor wie? · {group.length} aparte {group.length === 1 ? 'portie' : 'porties'}</button>}
                                        {group.length > 0 && dishPeople === dish.id && <Dialog open onOpenChange={(open) => { if (!open) setDishPeople(''); }}>
                                            <DialogContent className="max-h-[85dvh] overflow-y-auto print:hidden">
                                                <DialogTitle>{dish.name}</DialogTitle>
                                                <DialogDescription>{title} · {active ? 'Bevestigd' : 'Voorstel, nog niet bevestigd'}</DialogDescription>
                                                <ModulePages label="Aparte porties" items={group} size={4}>
                                                    {(rows) => <div className="divide-y">{rows.map((p) => <div key={p.key} className="py-2"><PersonNeeds person={p} /></div>)}</div>}
                                                </ModulePages>
                                            </DialogContent>
                                        </Dialog>}
                                    </MealRow>;
                                })}</>}</ModulePages>
                            </MealPanel>
                        </> : meal.people && <>
                            {!dishes.length && <p>Er staan nog geen gerechten op het menu. <button className="underline" onClick={() => changeMode('plan')}>Naar Plannen</button></p>}
                            <MealPanel title={active ? 'Borden uitdelen' : 'Borden verdelen'} actions={<>
                                {active && <Button variant="outline" aria-haspopup="dialog" onClick={() => setView('print')}>
                                    {meal.canSave ? 'Afdrukken of aanpassen' : 'Afdrukken'}
                                </Button>}
                                {editable && <Button className="h-auto min-h-11 max-w-full whitespace-normal" disabled={busy}
                                    aria-haspopup="dialog" onClick={() => { clearFilters(); setView('review'); }}>
                                    {filtered ? 'Wis filters en controleer alles' : 'Controleer verdeling'}
                                </Button>}
                            </>}>
                                {!active && <div className="px-3 py-2 text-sm">
                                    {editable && <strong role="status" className="mr-2 text-primary-text">
                                        {allocation.missing ? allocation.missing + ' zonder keuze' :
                                            changed ? 'Gewijzigde fiches nakijken' : allocation.ready ? 'Klaar voor controle' : 'Porties nakijken'}
                                    </strong>}
                                    Controleer alle gangen, etiketten, kruiscontact en persoonlijke afspraken zelf.
                                </div>}
                                {active && people.length > 0 && <p role="status" className="px-3 py-2 text-sm">
                                    <strong>{served.length} van {people.length} uitgedeeld.</strong> Vinkjes vervallen bij wijzigen of herladen.
                                </p>}
                                {(allocation.rest > 0 || showShared) && <div className="flex flex-wrap items-center gap-2 px-3 py-1.5">
                                    {allocation.rest > 0 && <Button variant="outline" className="min-h-11 max-sm:px-2"
                                        aria-haspopup="dialog" onClick={() => setView('ordinary')}>{allocation.rest} overige eters</Button>}
                                    {editable && allocation.needsOrdinary && <span className="text-sm font-semibold text-warning-text">Kies een hoofdgerecht</span>}
                                    {showShared && (
                                        <SharedMain key={JSON.stringify([type, substance, search, status, dishFilter, meal.stamp, meal.version])}
                                            meal={meal} people={visible} mains={mains} draft={draft} apply={update} />
                                    )}
                                </div>}
                                {allocation.rest > 0 && view === 'ordinary' && <Dialog open onOpenChange={(open) => { if (!open) setView(null); }}>
                                    <DialogContent className="max-h-[85dvh] overflow-y-auto print:hidden">
                                        <DialogTitle>{allocation.rest} overige eters</DialogTitle>
                                        <DialogDescription>{title} · Deze keuze geldt voor alle eters zonder apart bord.</DialogDescription>
                                        {editable ? <label className="grid min-w-0 gap-2">Hoofdgerecht voor de overige eters
                                            <select className={selectClass} value={draft.ordinary} disabled={busy}
                                                onChange={(event) => update({ ...draft, ordinary: event.target.value })}>
                                                <option value="">Kies het gewone hoofdgerecht</option>
                                                {mains.filter((d) => !d.group || d.group === 'ordinary').map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                                            </select>
                                        </label> : <strong>{active ? dishName(draft.ordinary) : 'Zie Menu'}</strong>}
                                        {draft.ordinary && (active || editable) && mains.filter((dish) => dish.id === draft.ordinary).map((dish) =>
                                            <RecipeDetails key={dish.id} dish={prepared(dish)} />)}
                                        <Button onClick={() => setView(null)}>Terug naar de borden</Button>
                                    </DialogContent>
                                </Dialog>}
                                {people.length > 0 && <>
                                    <div className="flex min-w-0 flex-wrap items-center gap-2 px-3 py-1.5">
                                        <Input className="min-h-11 min-w-32 flex-1" type="search" autoComplete="off" placeholder="Zoek op naam"
                                            aria-label="Zoek op naam" value={search} onChange={(e) => setSearch(e.target.value)} />
                                        <Button className="min-h-11" variant="outline" aria-haspopup="dialog" onClick={() => setView('filters')}>
                                            <ListFilter aria-hidden="true" /> Filters{filterCount ? ' (' + filterCount + ')' : ''}
                                        </Button>
                                        {filtered && <Button variant="ghost" onClick={clearFilters}>Wis filters</Button>}
                                    </div>
                                    {view === 'filters' && <Dialog open onOpenChange={(open) => { if (!open) setView(null); }}>
                                        <DialogContent className="max-h-[88dvh] overflow-y-auto print:hidden">
                                            <DialogTitle>Filters</DialogTitle>
                                            <DialogDescription>{title} · Porties blijven voor de hele maaltijd.</DialogDescription>
                                            <fieldset className="grid min-w-0 gap-3" disabled={busy}>
                                                <legend className="sr-only">Personen selecteren</legend>
                                                <label className="grid gap-1">Status
                                                    <select className={selectClass} value={status} onChange={(e) => setStatus(e.target.value)}>
                                                        <option value="">Alle personen</option>
                                                        <option value="open">{active ? 'Nog uit te delen' : 'Nog te verdelen'}</option>
                                                        <option value="done">{active ? 'Uitgedeeld' : 'Gekozen'}</option>
                                                    </select>
                                                </label>
                                                {(active || editable) && <label className="grid min-w-0 gap-1">Hoofdgerecht
                                                    <select className={selectClass} value={dishFilter} onChange={(e) => setDishFilter(e.target.value)}>
                                                        <option value="">Alle gerechten</option>
                                                        {mains.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                                                    </select>
                                                </label>}
                                                <label className="grid gap-1">Type
                                                    <select className={selectClass} value={type} onChange={(event) => setType(event.target.value)}>
                                                        <option value="">Alle voedingsnoden</option>
                                                        <option value="combined">Combinaties</option>
                                                        <option value="allergy">Allergie</option>
                                                        <option value="intolerance">Intolerantie</option>
                                                        <option value="wish">Eetvoorkeur</option>
                                                        {Object.entries(wishes).map(([key, label]) => <option key={key} value={'wish/' + key}>{label}</option>)}
                                                    </select>
                                                </label>
                                                {substances.size > 0 && <label className="grid min-w-0 gap-1">Stof
                                                    <select className={selectClass} value={substance} onChange={(event) => setSubstance(event.target.value)}>
                                                        <option value="">Alle stoffen</option>
                                                        {Array.from(substances, ([key, label]) => <option key={key} value={key}>{label}</option>)}
                                                    </select>
                                                </label>}
                                            </fieldset>
                                            <div className="flex flex-wrap justify-between gap-2">
                                                <Button variant="ghost" onClick={clearFilters}>Wis filters</Button>
                                                <Button onClick={() => setView(null)}>Toon {visible.length} van {people.length}</Button>
                                            </div>
                                        </DialogContent>
                                    </Dialog>}
                                    {filtered && <p role="status" className="px-3 py-2 text-sm">
                                        {visible.length} van {people.length} personen · Alleen de lijst is gefilterd.
                                        {!visible.length && (status === 'open' && active && served.length === people.length
                                            ? ' Alle aparte borden zijn uitgedeeld op dit scherm.'
                                            : status === 'open' && editable && !allocation.missing
                                                ? ' Iedereen heeft een gerecht. Wis de filters voor de volledige controle.'
                                                : ' Niemand past bij deze filters.')}
                                    </p>}
                                </>}
                                <ModulePages key={JSON.stringify([type, substance, search, status, dishFilter, active])}
                                    label="Personen" items={visible} size={4}>{(rows) => <>{rows.map((person) => {
                                        const selected = mains.find((d) => d.id === draft.selected[person.key] && (editable || active));
                                        return <MealRow key={person.key} controls={<>
                                            {editable ? <label className="grid min-w-0 max-w-full flex-1 gap-1 text-sm"><span className="sr-only">Hoofdgerecht voor {person.name}</span>
                                                <select className={selectClass + ' min-w-0 max-w-full sm:max-w-96'} value={draft.selected[person.key] ?? ''} disabled={busy || person.changed}
                                                    onChange={(event) => update({ ...draft, selected: { ...draft.selected, [person.key]: event.target.value } })}>
                                                    <option value="">Kies een gerecht</option>
                                                    {mains.map((d) => <option key={d.id} value={d.id} disabled={Boolean(person.conflicts[d.id])}>
                                                        {d.name} · {groupLabel(d)}{person.conflicts[d.id] ? ' · nakijken' : ''}
                                                    </option>)}
                                                </select>
                                            </label> : null}
                                            {selected && <RecipeDetails dish={prepared(selected)} />}
                                            {active && selected && <label className="flex min-h-11 min-w-0 items-center gap-2 font-semibold">
                                                <input type="checkbox" className="size-5 shrink-0" checked={served.includes(person.key)}
                                                    onChange={(event) => {
                                                        const given = event.target.checked;
                                                        setServed((keys) => given ? [...keys, person.key] : keys.filter((key) => key !== person.key));
                                                    }} />
                                                <span><span className="sr-only">{selected.name} </span>Uitgedeeld<span className="sr-only"> aan {person.name}</span></span>
                                            </label>}
                                        </>}>
                                            <PersonNeeds person={person} />
                                            {!editable && <strong>{selected?.name ?? 'Geen bevestigde toewijzing'}</strong>}
                                            {editable && selected && <span className="text-sm font-medium sm:hidden">{selected.name}</span>}
                                            {dishes.filter((d) => person.conflicts[d.id]).map((d) => <p key={d.id} className="font-medium text-destructive">
                                                {d.name} vermeldt {person.conflicts[d.id].join(', ')}. Controleer het recept en de producten.
                                            </p>)}
                                        </MealRow>;
                                    })}</>}</ModulePages>
                                {dishes.filter((d) => !mains.includes(d)).map((dish) => (
                                    <MealRow key={dish.id} controls={<RecipeDetails dish={dish} />}>{dish.name}</MealRow>
                                ))}
                            </MealPanel>
                            {active && view === 'print' && <Dialog open onOpenChange={(open) => { if (!open) setView(null); }}>
                                <DialogContent className="max-h-[85dvh] overflow-y-auto print:hidden">
                                    <DialogTitle>{meal.canSave ? 'Afdrukken of verdeling aanpassen' : 'Afdrukken'}</DialogTitle>
                                    <DialogDescription>{title} · Verdeling bevestigd · {meal.sheet.total} hoofdporties</DialogDescription>
                                    <Link className="text-sm text-primary-text underline" href={base + '/menu/print?view=meal&' + query}>Keukenblad zonder namen</Link>
                                        {visible.length > 0 && <div className="flex flex-wrap items-center gap-2">
                                            <span className="text-sm font-medium">Vertrouwelijk · {visible.length} van {people.length} met aandachtspunten</span>
                                            <Button variant="outline" disabled={busy} onClick={() => void printNames(false)}>Print met namen ({visible.length})</Button>
                                            <Button variant="outline" disabled={busy} onClick={() => void printNames(true)}>Print met recepten ({visible.length})</Button>
                                        </div>}
                                        {meal.canSave && <div className="flex flex-wrap items-center gap-2">
                                            <Button variant="outline" disabled={busy} onClick={() => {
                                                if (served.length && !window.confirm(discard)) return;
                                                setView(null); clearFilters(); update(draft);
                                            }}>Verdeling aanpassen</Button>
                                            {served.length > 0 && <span>Bij aanpassen verdwijnen de uitdeelvinkjes.</span>}
                                        </div>}
                                </DialogContent>
                            </Dialog>}
                            {editable && !active && view === 'review' && <Dialog open onOpenChange={(open) => { if (!open) setView(null); }}>
                                <DialogContent className="max-h-[88dvh] overflow-y-auto print:hidden">
                                <DialogTitle>Controle voor de hele maaltijd</DialogTitle>
                                <DialogDescription>{title} · {meal.sheet.total ?? 'Onbekend'} eters</DialogDescription>
                                {changed && <p role="alert" className="text-destructive">Er zijn fiches gewijzigd. Controleer die eerst bij Eters.</p>}
                                <p>Kies per persoon één hoofdgerecht. De tekstcontrole herkent alleen bepaalde vermeldingen. Controleer alle gangen, etiketten, kruiscontact en persoonlijke afspraken.</p>
                                {!mains.length && <p>Plan eerst een hoofdgerecht in Menu.</p>}
                                {allocation.countsInvalid && <p>De aantallen en de namenlijst komen niet overeen. Controleer Eters.</p>}
                                {allocation.missing > 0 && <p>Nog {allocation.missing} personen zonder keuze.</p>}
                                {allocation.needsOrdinary && <p>Kies een gerecht voor de overige eters.</p>}
                                {allocation.fixedMismatch && <p>De vaste porties kloppen niet met deze verdeling. Pas ze aan in Menu.</p>}
                                {filtered && <p>Wis de filters om de volledige lijst te controleren.</p>}
                                {allocation.ready && mains.map((d) => <p key={d.id}>{allocation.portions[d.id]} × {d.name}</p>)}
                                <label className="flex items-start gap-2">
                                    <input type="checkbox" className="mt-1" checked={checked} disabled={busy || !allocation.ready || filtered || changed}
                                        onChange={(event) => setChecked(event.target.checked)} />
                                    Ik heb alle voedingsnoden, producten en gangen gecontroleerd.
                                </label>
                                {error && <p className="text-destructive">{error}</p>}
                                <Button disabled={!checked || !allocation.ready || filtered || changed || busy} onClick={confirmPlan}>Verdeling bevestigen</Button>
                                </DialogContent>
                            </Dialog>
                            }
                            {!meal.canSave && !active && <p>Een medewerker met bewerkrechten voor menu en voedingsnoden kan deze verdeling bevestigen.</p>}
                        </>}
                    </>}
                </div>
            )}
            {printing && date && <ServiceReport report={printing}
                title={project.name + ' · ' + new Intl.DateTimeFormat('nl-BE', { dateStyle: 'full', timeZone: 'UTC' }).format(new Date(date)) + ' · ' + times[time]} />}
        </>
    );
}

export default function MenuPage(props: Props | ServiceProps) {
    if ('service' in props) {
        return (
            <KitchenScreen organisation={props.organisation} title="In de keuken" description={kitchenHelp}>
                <MealWorkspace key={[props.project.id, props.date, props.time, props.mode].join(':')} {...props} />
            </KitchenScreen>
        );
    }
    return (
        <KitchenMenu
            key={[props.project.id, props.view, props.date, props.time].join(
                ':',
            )}
            {...props}
        />
    );
}

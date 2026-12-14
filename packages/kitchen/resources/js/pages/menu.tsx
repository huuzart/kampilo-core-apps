import { Link, router } from '@inertiajs/react';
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
import { useCallback, useEffect, useState } from 'react';
import { flushSync } from 'react-dom';
import { DayNavigation } from './day-navigation';
import { selectClass } from './diet-fields';
import { kitchenRequest, KitchenRequestError } from './kitchen-request';
import {
    Feedback,
    kitchen,
    KitchenScreen,
    MealDietList,
    type MealDietPerson,
    type Organisation,
} from './shared';

type View = 'full' | 'today' | 'meal';
type Group = 'ordinary' | 'vegi' | 'needs';
type Course = 'starter' | 'main' | 'dessert' | 'other';
type Moment = { date: string; time: string };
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
    total: number | null;
    groups: Record<Group, number | null>;
    dishes: Dish[];
};
type Draft = Moment & {
    id: string;
    recipe: string;
    recipeVersion: number;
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
    canPeople: boolean;
    canNamesReport: boolean;
    canNeedsDetail: boolean;
};

const groups = { ordinary: 'Gewoon', vegi: 'Vegi', needs: 'Intoleranties' };
const countColumns = [
    {
        key: 'ordinary',
        label: 'Vlees',
        short: 'Vlees',
        hint: 'Gewone maaltijd zonder vegi-keuze, allergie of intolerantie.',
        tone: 'bg-amber-100 text-amber-950 dark:bg-amber-950 dark:text-amber-100',
    },
    {
        key: 'vegi',
        label: 'Vegi',
        short: 'Vegi',
        hint: 'Vegetarisch of veganistisch, zonder allergie of intolerantie.',
        tone: 'bg-emerald-100 text-emerald-950 dark:bg-emerald-950 dark:text-emerald-100',
    },
    {
        key: 'needs',
        label: 'Intolerantie',
        short: 'Intol.',
        hint: 'Eters met een allergie of intolerantie, ook als zij vegi eten.',
        tone: 'bg-violet-100 text-violet-950 dark:bg-violet-950 dark:text-violet-100',
    },
    {
        key: 'total',
        label: 'Totaal',
        short: 'Totaal',
        hint: 'Alle aanwezige eters, ook met een nog onbekende keuze.',
        tone: 'bg-sky-100 text-sky-950 dark:bg-sky-950 dark:text-sky-100',
    },
] as const;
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

function groupLabel(dish: Card): string {
    if (dish.fixed !== null) return 'Vaste porties';
    return dish.group ? groups[dish.group] : 'Iedereen';
}

function momentId(moment: Moment): string {
    return moment.date + '-' + moment.time;
}

function dateLabel(date: string): string {
    return dayLabel.format(new Date(date + 'T00:00:00Z'));
}

function DishSheet({ dish }: { dish: Dish }) {
    return (
        <article className="grid gap-3 rounded-lg border p-4 print:break-inside-avoid print:border-0 print:px-0">
            <header>
                <h3 className="text-lg font-semibold">{dish.name}</h3>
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
    people: ((moment: Moment) => string) | null;
    needs: ((moment: Moment) => void) | null;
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
            <div
                className="grid grid-cols-4 gap-1"
                role="group"
                aria-label={'Eetgroepen · ' + dateLabel(date) + ' · ' + label}
            >
                {countColumns.map(
                    ({ key, label: group, short, hint, tone }) => {
                        const count =
                            key === 'total' ? cell.total : cell.groups[key];
                        const classes =
                            'grid min-w-0 justify-items-center gap-0.5 rounded px-0.5 py-1 text-[0.625rem] leading-tight print:bg-transparent print:p-0 print:text-black ' +
                            tone;
                        const name = group + ': ' + (count ?? 'onbekend');
                        const content = (
                            <>
                                <span>{short}</span>
                                <strong className="text-xs tabular-nums">
                                    {count ?? '—'}
                                </strong>
                            </>
                        );
                        return key === 'needs' &&
                            actions?.needs &&
                            count !== null ? (
                            <button
                                key={key}
                                type="button"
                                className={
                                    classes +
                                    ' cursor-pointer hover:ring-1 hover:ring-current focus-visible:outline-2 focus-visible:outline-offset-2'
                                }
                                title={hint}
                                aria-label={
                                    name +
                                    ' · ' +
                                    dateLabel(date) +
                                    ' · ' +
                                    label +
                                    ' · Bekijk personen'
                                }
                                aria-haspopup="dialog"
                                onClick={() => actions.needs?.(moment)}
                            >
                                {content}
                            </button>
                        ) : (
                            <div
                                key={key}
                                className={classes}
                                title={hint}
                                role="group"
                                aria-label={name}
                            >
                                {content}
                            </div>
                        );
                    },
                )}
            </div>
            {cell.dishes.length === 0 && (
                <span className="text-sm text-muted-foreground">—</span>
            )}
            {cell.dishes.map((dish) => (
                <div
                    key={dish.id}
                    className="rounded-md border bg-background p-2 text-sm print:border-0 print:p-0"
                >
                    {actions ? (
                        <button
                            type="button"
                            className="w-full cursor-pointer text-left hover:underline"
                            onClick={() => actions.open(moment, dish)}
                        >
                            <strong className="break-words">{dish.name}</strong>
                            <span className="block">
                                {dish.portions ?? 'Onbekend'} porties
                            </span>
                        </button>
                    ) : (
                        <>
                            <strong>{dish.name}</strong>
                            <span className="block">
                                {dish.portions ?? 'Onbekend'} porties
                            </span>
                        </>
                    )}
                    <span className="block text-xs text-muted-foreground">
                        {groupLabel(dish)} · v{dish.recipeVersion}
                    </span>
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
            {actions?.people && (
                <Link
                    className="text-xs underline"
                    href={actions.people(moment)}
                >
                    Bekijk eters
                </Link>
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
        canPeople,
        canNamesReport,
        canNeedsDetail,
    } = props;
    const root = kitchen(organisation.id);
    const base = root + '/projects/' + project.id + '/menu';
    const [draft, setDraft] = useState<Draft | null>(null);
    const [detail, setDetail] = useState<(Moment & { dish: Dish }) | null>(
        null,
    );
    const [needs, setNeeds] = useState<{
        moment: Moment;
        people?: MealDietPerson[];
        error?: string;
    } | null>(null);
    const needsMoment = needs?.moment;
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
            setPrinted(null);
            setNeeds(null);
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

    useEffect(() => {
        if (!needsMoment || !canNeedsDetail) return;
        let current = true;
        const query = new URLSearchParams({
            date: needsMoment.date,
            time: needsMoment.time,
            category: 'needs',
        });
        const url = root + '/projects/' + project.id + '/day/details?' + query;
        void kitchenRequest<{ people: MealDietPerson[] }>(url)
            .then(({ people }) => {
                if (current) setNeeds({ moment: needsMoment, people });
            })
            .catch((failure: unknown) => {
                if (!current) return;
                if (
                    failure instanceof KitchenRequestError &&
                    failure.accessLost
                )
                    fail(failure);
                else
                    setNeeds({
                        moment: needsMoment,
                        error: 'De voedingsgegevens konden niet worden geladen.',
                    });
            });
        return () => {
            current = false;
        };
    }, [needsMoment, canNeedsDetail, root, project.id, fail]);

    const show = (moment: Moment, card: Card) => {
        setError(null);
        void kitchenRequest<{ sheet: Sheet | null }>(
            base + params('meal', moment),
        )
            .then(({ sheet: current }) => {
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
            .catch(fail);
    };
    const edit = (moment: Moment, dish?: Card) => {
        setDetail(null);
        setSearch('');
        setError(null);
        setDraft({
            ...moment,
            id: dish?.id ?? crypto.randomUUID(),
            recipe: dish?.recipeId ?? '',
            recipeVersion: dish?.recipeVersion ?? 0,
            fixed: dish?.fixed ?? null,
            group: dish?.group ?? null,
            course: dish?.course ?? null,
            version: dish?.version ?? 0,
        });
    };
    const people = (moment: Moment) =>
        root +
        '/projects/' +
        project.id +
        '/day?' +
        new URLSearchParams({
            date: moment.date,
            menuView: view,
            menuTime: moment.time,
            menuDate: moment.date,
        }) +
        '#moment-' +
        moment.time;
    const reload = () => router.reload();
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
    const title = print
        ? view === 'meal'
            ? 'Keukenblad'
            : 'Kampmenu'
        : 'Menu';

    return (
        <KitchenScreen
            organisation={organisation}
            title={title}
            description="Plan gerechten per eetmoment en bekijk de porties op het keukenblad."
            wide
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
                    {print && (
                        <style>
                            {view === 'meal'
                                ? '@media print { @page { size: portrait; } }'
                                : '@media print { @page { size: landscape; } }'}
                        </style>
                    )}
                    <header className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                            <h2 className="text-lg font-semibold">
                                {project.name}
                            </h2>
                            <p>
                                {view === 'meal' && sheet
                                    ? dateLabel(date) +
                                      ' · ' +
                                      (times[time] ??
                                          'Tussendoortje voormiddag') +
                                      ' · ' +
                                      (sheet.total === null
                                          ? 'Totaal onbekend'
                                          : sheet.total + ' eters')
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
                                        {canNamesReport && view === 'meal' && (
                                            <Link
                                                className="underline"
                                                href={
                                                    root +
                                                    '/reports/dietary-needs/' +
                                                    project.id +
                                                    '?' +
                                                    new URLSearchParams({
                                                        date,
                                                        time,
                                                        ...(archive
                                                            ? { archive: '1' }
                                                            : {}),
                                                    })
                                                }
                                            >
                                                Voedingsnoden met namen
                                            </Link>
                                        )}
                                    </div>
                                </details>
                            </div>
                        )}
                    </header>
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
                                          people: canPeople ? people : null,
                                          needs: canNeedsDetail
                                              ? (moment) => setNeeds({ moment })
                                              : null,
                                      }
                            }
                        />
                    )}
                    {needs && canNeedsDetail && (
                        <Dialog
                            open
                            onOpenChange={(open) => {
                                if (!open) setNeeds(null);
                            }}
                        >
                            <DialogContent className="max-h-[90vh] overflow-y-auto">
                                <DialogTitle>
                                    Intoleranties en allergieën
                                </DialogTitle>
                                <DialogDescription>
                                    {project.name} ·{' '}
                                    {dateLabel(needs.moment.date)} ·{' '}
                                    {times[needs.moment.time]}
                                </DialogDescription>
                                {needs.error ? (
                                    <Feedback text={needs.error} />
                                ) : needs.people ? (
                                    <MealDietList people={needs.people} />
                                ) : (
                                    <p role="status">Voedingsgegevens laden…</p>
                                )}
                            </DialogContent>
                        </Dialog>
                    )}
                    {view === 'meal' && sheet && (
                        <>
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
                                    {canPlan && (
                                        <Button
                                            onClick={() => edit(currentMeal)}
                                        >
                                            + Gerecht
                                        </Button>
                                    )}
                                    {canPeople && (
                                        <Link
                                            className="underline"
                                            href={people(currentMeal)}
                                        >
                                            Bekijk eters
                                        </Link>
                                    )}
                                </div>
                            )}
                            {sheet.dishes.length === 0 && (
                                <p>Nog geen gerecht gepland.</p>
                            )}
                            {sheet.dishes.map((dish) => (
                                <div key={dish.id} className="grid gap-2">
                                    <DishSheet dish={dish} />
                                    {canPlan && currentMeal && (
                                        <Button
                                            variant="outline"
                                            className="w-fit"
                                            onClick={() =>
                                                show(currentMeal, dish)
                                            }
                                        >
                                            Gerecht beheren
                                        </Button>
                                    )}
                                </div>
                            ))}
                        </>
                    )}
                    {detail && (
                        <Dialog
                            open
                            onOpenChange={(open) => {
                                if (!open) setDetail(null);
                            }}
                        >
                            <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
                                <DialogTitle>
                                    {dateLabel(detail.date)} ·{' '}
                                    {times[detail.time] ??
                                        'Tussendoortje voormiddag'}
                                </DialogTitle>
                                <Feedback text={error} />
                                <DishSheet dish={detail.dish} />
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
                                    {canPeople && (
                                        <Button asChild variant="outline">
                                            <Link href={people(detail)}>
                                                Bekijk eters
                                            </Link>
                                        </Button>
                                    )}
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
                                        Terug naar menu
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
                                        setBusy(true);
                                        setError(null);
                                        void kitchenRequest(
                                            base + '/dishes/' + draft.id,
                                            'PUT',
                                            {
                                                date: draft.date,
                                                time: draft.time,
                                                recipe: draft.recipe,
                                                recipeVersion:
                                                    draft.recipeVersion,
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
                                            onChange={(event) => {
                                                const choice = choices.find(
                                                    (item) =>
                                                        item.id ===
                                                        event.target.value,
                                                );
                                                setDraft({
                                                    ...draft,
                                                    recipe: choice?.id ?? '',
                                                    recipeVersion:
                                                        choice?.version ?? 0,
                                                });
                                            }}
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
                                    {chosen && (
                                        <p>
                                            Receptversie {draft.recipeVersion}{' '}
                                            {chosen.version !==
                                                draft.recipeVersion && (
                                                <Button
                                                    type="button"
                                                    variant="outline"
                                                    size="sm"
                                                    onClick={() =>
                                                        setDraft({
                                                            ...draft,
                                                            recipeVersion:
                                                                chosen.version,
                                                        })
                                                    }
                                                >
                                                    Versie {chosen.version}{' '}
                                                    overnemen
                                                </Button>
                                            )}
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
                                                const value =
                                                    event.target.value;
                                                setDraft({
                                                    ...draft,
                                                    fixed:
                                                        value === 'fixed'
                                                            ? (draft.fixed ?? 0)
                                                            : null,
                                                    group:
                                                        value in groups
                                                            ? (value as Group)
                                                            : null,
                                                });
                                            }}
                                        >
                                            <option value="all">
                                                Voor alle eters
                                            </option>
                                            {Object.entries(groups).map(
                                                ([key, label]) => (
                                                    <option
                                                        key={key}
                                                        value={key}
                                                    >
                                                        Voor eetgroep {label}
                                                    </option>
                                                ),
                                            )}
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
                                            disabled={busy || !draft.recipe}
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

export default function MenuPage(props: Props) {
    return (
        <KitchenMenu
            key={[props.project.id, props.view, props.date, props.time].join(
                ':',
            )}
            {...props}
        />
    );
}

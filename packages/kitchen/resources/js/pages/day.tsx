import { Link, router } from '@inertiajs/react';
import { Button } from '@kampilo/ui/components/button';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogTitle,
} from '@kampilo/ui/components/dialog';
import { Input } from '@kampilo/ui/components/input';
import { ChevronRight } from 'lucide-react';
import { useCallback, useRef, useState } from 'react';
import { selectClass } from './diet-fields';
import { kitchenRequest, KitchenRequestError } from './kitchen-request';
import {
    countColumns,
    Feedback,
    kitchen,
    KitchenScreen,
    MealCounts,
    MealPortionsDialog,
    type MealGroup,
    type MealBreakdown,
    type Organisation,
} from './shared';

type Meal = {
    time: string;
    label: string;
    counts: {
        total: number | null;
        totalOverride: number | null;
        special: number | null;
        version: number;
    };
};
type CountChange = { time: string; total: number | null; version: number };
type CalendarDay = {
    date: string;
    totals: Record<string, number | null>;
    groups: Record<string, Record<MealGroup, number | null>>;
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
    rows: Meal[];
    days: CalendarDay[];
    times: Record<string, string>;
    canCount: boolean;
    canMenu: boolean;
    menuDate: string | null;
    menuView: string | null;
    menuTime: string | null;
    crewSettingsUrl?: string | null;
};

const dayLabel = new Intl.DateTimeFormat('nl-BE', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
});

function MealLabels() {
    return (
        <span
            data-meal-labels=""
            className="grid grid-cols-4 text-center text-[0.6875rem] font-semibold xl:text-xs"
        >
            {countColumns.map(({ key, short, tone, hint }) => (
                <span key={key} className={'py-1.5 ' + tone} title={hint}>
                    {short}
                </span>
            ))}
        </span>
    );
}

function DayCountForm({
    rows,
    date,
    days,
    busy,
    onCancel,
    onSave,
}: {
    rows: Meal[];
    date: string;
    days: CalendarDay[];
    busy: boolean;
    onCancel: () => void;
    onSave: (changes: CountChange[]) => void;
}) {
    const [draft, setDraft] = useState<Record<string, string>>({});
    const copyDays = days.filter((day) => day.date !== date);
    const changes = rows.flatMap(({ time, counts }) => {
        const value = draft[time];
        const total = value === '' ? null : Number(value);
        return value === undefined || total === counts.totalOverride
            ? []
            : [{ time, total, version: counts.version }];
    });

    return (
        <form
            className="grid gap-4"
            onSubmit={(event) => {
                event.preventDefault();
                if (!busy && changes.length > 0) onSave(changes);
            }}
        >
            <p className="text-sm text-muted-foreground">
                Vul het totaal in, inclusief speciale porties. Een leeg veld gebruikt de automatische telling.
                Bij een vast totaal vervangt een gewone portie elke weggevallen speciale portie.
                Verlaag het totaal als er minder mensen mee-eten.
            </p>
            {copyDays.length > 0 && (
                <label className="grid gap-1 text-sm font-medium sm:max-w-xs">
                    Kopieer aantallen van
                    <select
                        className={selectClass}
                        disabled={busy}
                        value=""
                        onChange={(event) => {
                            const source = copyDays.find(
                                (day) => day.date === event.target.value,
                            )?.totals;
                            if (source) {
                                setDraft(
                                    Object.fromEntries(
                                        rows.map(({ time }) => [
                                            time,
                                            String(source[time] ?? ''),
                                        ]),
                                    ),
                                );
                            }
                        }}
                    >
                        <option value="">Kies een kampdag</option>
                        {copyDays.map((day) => (
                            <option key={day.date} value={day.date}>
                                {dayLabel.format(new Date(day.date))}
                            </option>
                        ))}
                    </select>
                </label>
            )}
            <div className="grid gap-2 sm:grid-cols-2">
                {rows.map(({ time, label, counts }) => (
                    <label
                        className="grid gap-1 text-sm font-medium"
                        key={time}
                    >
                        {label}
                        <Input
                            type="number"
                            min={draft[time] === undefined ? 0 : counts.special ?? 0}
                            max={100000}
                            step={1}
                            disabled={busy}
                            placeholder={draft[time] === '' ? 'Automatisch' : String(counts.total ?? '')}
                            value={draft[time] ?? counts.totalOverride ?? ''}
                            onChange={(event) => {
                                const value = event.target.value;
                                setDraft((current) => ({
                                    ...current,
                                    [time]: value,
                                }));
                            }}
                        />
                        {draft[time] === '' ? (
                            <span className="text-xs text-muted-foreground">Na bewaren wordt dit aantal automatisch berekend.</span>
                        ) : draft[time] !== undefined ? (
                            <span className="text-xs text-muted-foreground">Minstens {counts.special ?? 0} voor speciale porties.</span>
                        ) : counts.totalOverride !== null && counts.special !== null && counts.special > counts.totalOverride ? (
                            <span className="text-xs text-destructive">
                                Ingesteld op {counts.totalOverride}, maar er zijn {counts.special} speciale porties.
                                Controleer het totaal.
                            </span>
                        ) : (
                            <span className="text-xs text-muted-foreground">
                                {counts.totalOverride === null ? 'Automatisch' : 'Vast totaal'} · {counts.total ?? '—'} eters,
                                waarvan {counts.special ?? '—'} speciaal
                            </span>
                        )}
                    </label>
                ))}
            </div>
            <div className="flex flex-wrap justify-end gap-2">
                <Button
                    type="button"
                    variant="outline"
                    disabled={busy}
                    onClick={onCancel}
                >
                    Annuleren
                </Button>
                <Button type="submit" disabled={busy || changes.length === 0}>
                    Aantallen bewaren
                </Button>
            </div>
        </form>
    );
}

function KitchenDay(
    props: Props & {
        date: string;
        onClose: () => void;
        onAccessLost: () => void;
        restoreFocus: () => void;
    },
) {
    const { organisation, project, date, rows, days, canCount } = props;
    const base = kitchen(organisation.id) + '/projects/' + project.id + '/day';
    const [saving, setSaving] = useState(false);
    const [failure, setFailure] = useState<string | null>(null);

    async function saveCounts(changes: CountChange[]) {
        setFailure(null);
        setSaving(true);
        try {
            await kitchenRequest(base + '/counts', 'PUT', { date, changes });
            props.onClose();
        } catch (error) {
            setFailure(error instanceof Error ? error.message : 'De aantallen konden niet worden bewaard.');
            if (error instanceof KitchenRequestError && error.accessLost) {
                props.onAccessLost();
            }
        } finally {
            setSaving(false);
        }
    }

    return (
        <Dialog open onOpenChange={(open) => { if (!open && !saving) props.onClose(); }}>
            <DialogContent
                className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl"
                onCloseAutoFocus={(event) => {
                    event.preventDefault();
                    props.restoreFocus();
                }}
            >
                <DialogTitle>Eters · {dayLabel.format(new Date(date))}</DialogTitle>
                <DialogDescription>{project.name}</DialogDescription>
                <Feedback text={failure} />
                {canCount ? (
                    <DayCountForm
                        rows={rows}
                        date={date}
                        days={days}
                        busy={saving}
                        onCancel={props.onClose}
                        onSave={saveCounts}
                    />
                ) : (
                    <dl className="grid gap-2 sm:grid-cols-2">
                        {rows.map(({ time, label, counts }) => (
                            <div key={time} className="flex items-center justify-between gap-2 rounded-md border p-3">
                                <dt>{label}</dt>
                                <dd className="font-semibold tabular-nums">{counts.total ?? '—'}</dd>
                            </div>
                        ))}
                    </dl>
                )}
            </DialogContent>
        </Dialog>
    );
}

export default function Day(props: Props) {
    const {
        organisation,
        project,
        date,
        days,
        times,
        canMenu,
        menuView,
        menuDate,
        menuTime,
    } = props;
    const root = kitchen(organisation.id);
    const base = `${root}/projects/${project.id}/day`;
    const menu = `${root}/projects/${project.id}/menu`;
    const menuContext =
        menuView && menuDate && menuTime
            ? { menuView, menuDate, menuTime }
            : null;
    const [selectedDate, setSelectedDate] = useState(date ?? menuDate ?? days[0]?.date);
    const displayedDate = days.some((day) => day.date === selectedDate) ? selectedDate : days[0]?.date;
    const [blocked, setBlocked] = useState(false);
    const [breakdown, setBreakdown] = useState<MealBreakdown | null>(null);
    const loseAccess = useCallback(() => setBlocked(true), []);
    const dayCells = useRef<Record<string, HTMLTableCellElement | null>>({});
    const calendarQuery = menuContext
        ? '?' + new URLSearchParams(menuContext)
        : '';

    return (
        <KitchenScreen
            organisation={organisation}
            title="Eters"
            description="Klik op een eetgroep voor de details of op Totaal voor alle eters. Open de kampdag om de aantallen te wijzigen."
            wide
        >
            {blocked ? (
                <>
                    <Feedback text="Je hebt geen toegang meer tot deze gegevens." />
                    <Button asChild variant="outline" className="w-fit">
                        <Link href={root + '/projects'}>
                            Terug naar Proviand-projecten
                        </Link>
                    </Button>
                </>
            ) : (
                <>
                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <h2 className="font-semibold">{project.name}</h2>
                        {props.crewSettingsUrl && (
                            <Button asChild variant="outline">
                                <Link href={props.crewSettingsUrl}>Afwezigheden</Link>
                            </Button>
                        )}
                        {canMenu && menuContext && (
                            <Button asChild variant="outline">
                                <Link
                                    href={
                                        menu +
                                        '?' +
                                        new URLSearchParams({
                                            view: menuContext.menuView,
                                            date: menuContext.menuDate,
                                            time: menuContext.menuTime,
                                            focus: `${menuContext.menuDate}-${menuContext.menuTime}`,
                                        })
                                    }
                                >
                                    Terug naar menu
                                </Link>
                            </Button>
                        )}
                    </div>
                    {days.length === 0 ? (
                        <p>
                            Leg de start- en einddatum van dit project vast in
                            Kompas.
                        </p>
                    ) : (
                        <div className="grid min-w-0 gap-3">
                        {days.length > 1 && <label className="grid gap-1 text-sm font-semibold md:hidden print:hidden">Kampdag
                            <select className={selectClass} value={displayedDate} onChange={(e) => setSelectedDate(e.target.value)}>
                                {days.map((day) => <option value={day.date} key={day.date}>{dayLabel.format(new Date(day.date))}</option>)}
                            </select>
                        </label>}
                        <div className="min-w-0 rounded-lg border border-black bg-card md:max-h-[80dvh] md:overflow-auto dark:border-neutral-400">
                            <table className="block w-full border-separate border-spacing-0 text-sm md:table md:min-w-[68rem] md:table-fixed">
                                <caption className="sr-only">
                                    Aantal eters per kampdag, eetmoment en eetgroep
                                </caption>
                                <thead className="sticky top-0 z-20 hidden bg-muted text-left md:table-header-group">
                                    <tr>
                                        <th scope="col" className="sticky left-0 z-10 w-28 bg-muted px-3 py-3">
                                            Kampdag
                                        </th>
                                        {Object.entries(times).map(
                                            ([time, label]) => (
                                                <th
                                                    key={time}
                                                    scope="col"
                                                    className="border-l border-black p-0 text-center align-bottom dark:border-neutral-400"
                                                >
                                                    <span className="grid min-h-12 place-items-center px-2 py-1 leading-tight">
                                                        {label}
                                                    </span>
                                                    <MealLabels />
                                                </th>
                                            ),
                                        )}
                                    </tr>
                                </thead>
                                <tbody className="block md:table-row-group">
                                    {days.map((day) => (
                                        <tr
                                            key={day.date}
                                            className={(day.date === displayedDate ? 'block ' : 'hidden ') + 'border-t border-black first:border-t-0 md:table-row md:border-t-0 md:even:bg-muted/40 md:focus-within:bg-muted md:hover:bg-muted dark:border-neutral-400 print:table-row'}
                                        >
                                            <th
                                                scope="row"
                                                className="sticky top-0 z-10 grid grid-cols-[7rem_1fr] items-center border-black bg-muted p-0 text-left whitespace-nowrap md:top-auto md:left-0 md:table-cell md:border-t md:bg-card dark:border-neutral-400"
                                                ref={(element) => {
                                                    dayCells.current[day.date] =
                                                        element;
                                                }}
                                            >
                                                <Link
                                                    href={
                                                        base +
                                                        '?' +
                                                        new URLSearchParams({
                                                            date: day.date,
                                                            ...menuContext,
                                                        })
                                                    }
                                                    preserveScroll
                                                    className="flex min-h-11 items-center gap-1 px-2 font-semibold text-primary hover:underline md:min-h-10"
                                                    aria-haspopup="dialog"
                                                >
                                                    {dayLabel.format(
                                                        new Date(day.date),
                                                    )}
                                                    <ChevronRight
                                                        className="size-4"
                                                        aria-hidden="true"
                                                    />
                                                </Link>
                                                <span className="md:hidden">
                                                    <MealLabels />
                                                </span>
                                            </th>
                                            {Object.entries(times).map(([time, label]) => (
                                                <td
                                                    key={time}
                                                    className="grid min-w-0 grid-cols-[7rem_1fr] border-t border-black p-0 text-center md:table-cell md:border-l dark:border-neutral-400"
                                                >
                                                    <span className="self-center px-2 text-left text-xs leading-tight font-medium md:hidden">
                                                        {label}
                                                    </span>
                                                    <MealCounts
                                                        inTable
                                                        label={dayLabel.format(new Date(day.date)) + ' · ' + label}
                                                        groups={day.groups[time]}
                                                        total={day.totals[time]}
                                                        onSelect={(scope) => setBreakdown({ date: day.date, time, scope })}
                                                    />
                                                    {canMenu && (day.totals[time] ?? 0) > 0 && (
                                                        <Link
                                                            href={`${root}/projects/${project.id}/service?` + new URLSearchParams({ date: day.date, time })}
                                                            className="col-span-2 flex min-h-9 items-center justify-center gap-1 text-xs font-medium text-primary hover:underline print:hidden"
                                                            aria-label={'In de keuken · ' + dayLabel.format(new Date(day.date)) + ' · ' + label}
                                                        >
                                                            In de keuken <ChevronRight className="size-3" aria-hidden="true" />
                                                        </Link>
                                                    )}
                                                </td>
                                            ))}
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                        </div>
                    )}
                    {breakdown && (
                        <MealPortionsDialog
                            projectUrl={`${root}/projects/${project.id}`}
                            selection={breakdown}
                            mealLabel={times[breakdown.time]}
                            canMenu={canMenu}
                            onClose={() => setBreakdown(null)}
                        />
                    )}
                    {date && props.rows.length > 0 && (
                        <KitchenDay
                            key={project.id + ':' + date}
                            {...props}
                            date={date}
                            onClose={() =>
                                router.visit(base + calendarQuery, {
                                    preserveScroll: true,
                                    preserveState: true,
                                    replace: true,
                                })
                            }
                            onAccessLost={loseAccess}
                            restoreFocus={() =>
                                dayCells.current[date]
                                    ?.querySelector('a')
                                    ?.focus()
                            }
                        />
                    )}
                </>
            )}
        </KitchenScreen>
    );
}

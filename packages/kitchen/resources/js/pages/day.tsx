import { Link, router } from '@inertiajs/react';
import { Button } from '@kampilo/ui/components/button';
import { Input } from '@kampilo/ui/components/input';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogTitle,
} from '@kampilo/ui/components/dialog';
import { ChevronRight } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { selectClass } from './diet-fields';
import { kitchenRequest, KitchenRequestError } from './kitchen-request';
import {
    type PersonResult,
    type RosterPerson,
    RosterPersonDialog,
} from './roster-person-dialog';
import {
    Feedback,
    kitchen,
    KitchenScreen,
    MealDietList,
    type MealDietPerson,
    type Organisation,
    type Substance,
} from './shared';

type Meal = {
    time: string;
    label: string;
    counts: {
        ordinary: number | null;
        vegi: number | null;
        needs: number | null;
        total: number | null;
        undecided: number | null;
        defaultOrdinary: number;
        override: number | null;
        version: number;
    };
    preview: number | null;
};
type Row = RosterPerson & { presence: Record<string, boolean> };
type Detail = {
    meal: Meal;
    category: 'vegi' | 'needs';
    people: MealDietPerson[];
};
type Editor = {
    selection?: { date: string; time: string; label: string };
    editing?: PersonResult;
};
type Change = {
    contact: string;
    revision: string;
    time: string;
    present: boolean | null;
};
type CountChange = { time: string; ordinary: number | null; version: number };
type CalendarDay = { date: string; totals: Record<string, number | null> };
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
    canPeople: boolean;
    canDiet: boolean;
    canRoster: boolean;
    canAttend: boolean;
    canEditDiet: boolean;
    canUseContactDiet: boolean;
    canFind: boolean;
    canConvert: boolean;
    canMenu: boolean;
    menuDate: string | null;
    menuView: string | null;
    menuTime: string | null;
    rosterActive: boolean;
    expired: boolean;
    substances: Substance[];
};

const headings = {
    vegi: 'Vegi',
    needs: 'Intoleranties en allergieën',
};
const dayLabel = new Intl.DateTimeFormat('nl-BE', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
});

function DayCountForm({
    rows,
    busy,
    onCancel,
    onSave,
}: {
    rows: Meal[];
    busy: boolean;
    onCancel: () => void;
    onSave: (changes: CountChange[]) => void;
}) {
    const [draft, setDraft] = useState<Record<string, string>>({});
    const changes = rows.flatMap(({ time, counts }) => {
        const value = draft[time];
        const ordinary = value === '' ? null : Number(value);
        return value === undefined || ordinary === counts.override
            ? []
            : [{ time, ordinary, version: counts.version }];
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
                Stel het anonieme aantal per eetmoment in. Een leeg veld
                gebruikt de projectstandaard.
            </p>
            <div className="grid gap-2 sm:grid-cols-2">
                {rows.map(({ time, label, counts }) => (
                    <label
                        className="grid gap-1 text-sm font-medium"
                        key={time}
                    >
                        {label}
                        <Input
                            type="number"
                            min={0}
                            max={100000}
                            step={1}
                            disabled={busy}
                            placeholder={`Standaard: ${counts.defaultOrdinary}`}
                            value={draft[time] ?? counts.override ?? ''}
                            onChange={(event) => {
                                const value = event.target.value;
                                setDraft((current) => ({
                                    ...current,
                                    [time]: value,
                                }));
                            }}
                        />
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
    const {
        organisation,
        project,
        date,
        rows,
        canCount,
        canPeople,
        canDiet,
        canRoster,
        canAttend,
        canFind,
        canConvert,
        canMenu,
        expired,
        rosterActive,
        onAccessLost,
    } = props;
    const root = kitchen(organisation.id);
    const base = root + '/projects/' + project.id + '/day';
    const menu = root + '/projects/' + project.id + '/menu';
    const [people, setPeople] = useState<Row[] | null>(null);
    const [detail, setDetail] = useState<Detail | null>(null);
    const [editor, setEditor] = useState<Editor | null>(null);
    const [changes, setChanges] = useState<Record<string, Change>>({});
    const [selected, setSelected] = useState<string[]>([]);
    const [editing, setEditing] = useState(false);
    const [editingCounts, setEditingCounts] = useState(false);
    const [savingCounts, setSavingCounts] = useState(false);
    const [reviewed, setReviewed] = useState(false);
    const [busy, setBusy] = useState(false);
    const [failure, setFailure] = useState<string | null>(null);

    const fail = useCallback(
        (error: unknown) => {
            setFailure(
                error instanceof Error ? error.message : 'De actie is mislukt.',
            );
            if (error instanceof KitchenRequestError && error.accessLost) {
                onAccessLost();
            }
        },
        [onAccessLost],
    );
    const fetchRoster = useCallback(() => {
        setBusy(true);
        void kitchenRequest<{ people: Row[] }>(
            base + '/roster?date=' + encodeURIComponent(date),
        )
            .then((result) => setPeople(result.people))
            .catch(fail)
            .finally(() => setBusy(false));
    }, [base, date, fail]);
    useEffect(() => {
        if (props.menuTime && canPeople && !expired) fetchRoster();
    }, [props.menuTime, canPeople, expired, fetchRoster]);
    const showDetail = (meal: Meal, category: Detail['category']) => {
        const query = new URLSearchParams({ date, time: meal.time, category });
        void kitchenRequest<Pick<Detail, 'people'>>(base + '/details?' + query)
            .then((result) => setDetail({ ...result, meal, category }))
            .catch(fail);
    };
    const editPerson = (id: string, selection?: Editor['selection']) => {
        void kitchenRequest<NonNullable<Editor['editing']>>(
            base + '/people/' + id,
        )
            .then((editing) => setEditor({ editing, selection }))
            .catch(fail);
    };
    const saveChange = (row: Row, time: string, present: boolean | null) => {
        const key = row.contactId + ':' + time;
        setChanges((previous) => ({
            ...previous,
            [key]: {
                contact: row.contactId,
                revision: row.revision,
                time,
                present,
            },
        }));
    };
    const reload = () => {
        router.reload();
        if (people !== null) fetchRoster();
        if (detail) showDetail(detail.meal, detail.category);
    };

    const saveCounts = (countChanges: CountChange[]) => {
        setFailure(null);
        setSavingCounts(true);
        void kitchenRequest(base + '/counts', 'PUT', {
            date,
            changes: countChanges,
        })
            .then(() => {
                router.reload({
                    onSuccess: () => setEditingCounts(false),
                    onFinish: () => setSavingCounts(false),
                });
            })
            .catch((error: unknown) => {
                setSavingCounts(false);
                fail(error);
            });
    };

    return (
        <Dialog
            open
            onOpenChange={(open) => {
                if (!open && !savingCounts) props.onClose();
            }}
        >
            <DialogContent
                className="max-h-[90dvh] min-w-0 overflow-y-auto sm:max-w-4xl"
                onCloseAutoFocus={(event) => {
                    event.preventDefault();
                    props.restoreFocus();
                }}
            >
                <DialogTitle className="pr-6">
                    Eters · {dayLabel.format(new Date(date))}
                </DialogTitle>
                <DialogDescription>{project.name}</DialogDescription>
                <Feedback text={failure} />
                {expired && (
                    <p>
                        De bewaartermijn van de persoonsgebonden telling is
                        verstreken.
                    </p>
                )}
                {editingCounts ? (
                    <DayCountForm
                        rows={rows}
                        busy={savingCounts}
                        onCancel={() => setEditingCounts(false)}
                        onSave={saveCounts}
                    />
                ) : (
                    <div className="grid min-w-0 gap-3">
                        {canCount && (
                            <Button
                                className="justify-self-start"
                                onClick={() => setEditingCounts(true)}
                            >
                                Aantallen aanpassen
                            </Button>
                        )}
                        <div className="overflow-x-auto">
                            <table className="w-full border-collapse text-sm">
                                <caption className="sr-only">
                                    Telling per eetmoment op {date}
                                </caption>
                                <thead>
                                    <tr className="border-b text-left">
                                        {[
                                            'Eetmoment',
                                            'Vlees',
                                            'Vegi',
                                            'Intoleranties',
                                            'Totaal eters',
                                        ].map((label) => (
                                            <th
                                                key={label}
                                                scope="col"
                                                className="px-3 py-2"
                                            >
                                                {label}
                                            </th>
                                        ))}
                                        {canMenu && (
                                            <th
                                                className="px-3 py-2"
                                                scope="col"
                                            >
                                                Menu
                                            </th>
                                        )}
                                    </tr>
                                </thead>
                                <tbody>
                                    {rows.map((meal) => (
                                        <tr
                                            key={meal.time}
                                            id={'moment-' + meal.time}
                                            className={
                                                'border-b ' +
                                                (props.menuTime === meal.time
                                                    ? 'bg-muted/50'
                                                    : '')
                                            }
                                        >
                                            <th
                                                className="px-3 py-2 text-left"
                                                scope="row"
                                            >
                                                {meal.label}
                                            </th>
                                            <td className="px-3 py-2">
                                                {meal.counts.ordinary ??
                                                    'Onbekend'}
                                            </td>
                                            {(['vegi', 'needs'] as const).map(
                                                (category) => (
                                                    <td
                                                        key={category}
                                                        className="px-3 py-2"
                                                    >
                                                        {canDiet && !expired ? (
                                                            <Button
                                                                variant="link"
                                                                onClick={() =>
                                                                    showDetail(
                                                                        meal,
                                                                        category,
                                                                    )
                                                                }
                                                                aria-label={
                                                                    headings[
                                                                        category
                                                                    ] +
                                                                    ' · ' +
                                                                    meal.label
                                                                }
                                                            >
                                                                {meal.counts[
                                                                    category
                                                                ] ?? 'Onbekend'}
                                                            </Button>
                                                        ) : (
                                                            (meal.counts[
                                                                category
                                                            ] ?? 'Onbekend')
                                                        )}
                                                    </td>
                                                ),
                                            )}
                                            <td className="px-3 py-2">
                                                <strong>
                                                    {meal.counts.total ??
                                                        'Onbekend'}
                                                </strong>
                                                {(meal.counts.undecided ?? 0) >
                                                    0 && (
                                                    <span className="block text-xs text-muted-foreground">
                                                        {meal.counts.undecided}{' '}
                                                        keuze(s) open
                                                    </span>
                                                )}
                                            </td>
                                            {canMenu && (
                                                <td className="px-3 py-2">
                                                    <Link
                                                        className="underline"
                                                        href={
                                                            menu +
                                                            '?' +
                                                            new URLSearchParams(
                                                                {
                                                                    date,
                                                                    time: meal.time,
                                                                },
                                                            )
                                                        }
                                                    >
                                                        Menu
                                                    </Link>
                                                </td>
                                            )}
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </div>
                )}
                <Link
                    className="text-sm underline"
                    href={
                        root +
                        '/projects/' +
                        project.id +
                        '/diners?' +
                        new URLSearchParams({ date, time: 'morning-snack' })
                    }
                >
                    Tussendoortje voormiddag bekijken
                </Link>
                {canConvert && !rosterActive && !expired && (
                    <details className="grid gap-3 rounded-lg border p-4">
                        <summary className="cursor-pointer font-semibold">
                            Overstappen op de keukenlijst
                        </summary>
                        <ul className="mb-3 grid gap-1">
                            {rows.map((meal) => (
                                <li key={meal.time}>
                                    {meal.label} · Huidig{' '}
                                    {meal.counts.total ?? 'onbekend'} ·
                                    Keukenlijst {meal.preview ?? 'onbekend'}
                                </li>
                            ))}
                        </ul>
                        <p>
                            Vergelijk de dagtotalen en de afwijkende
                            eetmomenten. Na de overstap telt enkel de
                            keukenlijst. De vroegere anonieme invoer blijft
                            bewaard.
                        </p>
                        <label className="my-3 flex items-center gap-2">
                            <input
                                type="checkbox"
                                checked={reviewed}
                                onChange={(event) =>
                                    setReviewed(event.target.checked)
                                }
                            />{' '}
                            Ik heb de tellingen gecontroleerd
                        </label>
                        <Button
                            disabled={!reviewed || busy}
                            onClick={() => {
                                setBusy(true);
                                void kitchenRequest(base + '/convert', 'POST', {
                                    reviewed,
                                })
                                    .then(reload)
                                    .catch(fail)
                                    .finally(() => setBusy(false));
                            }}
                        >
                            Keukenlijst gebruiken als telbron
                        </Button>
                    </details>
                )}
                {rosterActive && (
                    <details className="rounded-lg border p-4">
                        <summary className="cursor-pointer">
                            Historische anonieme invoer
                        </summary>
                        <ul>
                            {rows.map((meal) => (
                                <li key={meal.time}>
                                    {meal.label} ·{' '}
                                    {meal.counts.override ??
                                        meal.counts.defaultOrdinary}
                                </li>
                            ))}
                        </ul>
                    </details>
                )}
                {canPeople && !expired && (
                    <section
                        className="grid gap-3"
                        aria-labelledby="kitchen-roster"
                    >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <h2
                                id="kitchen-roster"
                                className="text-lg font-semibold"
                            >
                                Keukenlijst
                            </h2>
                            <div className="flex gap-2">
                                {canRoster && canFind && (
                                    <Button onClick={() => setEditor({})}>
                                        Persoon toevoegen
                                    </Button>
                                )}
                                {people === null && (
                                    <Button
                                        variant="outline"
                                        disabled={busy}
                                        onClick={fetchRoster}
                                    >
                                        Keukenlijst openen
                                    </Button>
                                )}
                                {people !== null && canAttend && !editing && (
                                    <Button
                                        variant="outline"
                                        onClick={() => setEditing(true)}
                                    >
                                        Aanwezigheden bewerken
                                    </Button>
                                )}
                            </div>
                        </div>
                        {people?.length === 0 && <p>De keukenlijst is leeg.</p>}
                        {people !== null && people.length > 0 && (
                            <div className="overflow-x-auto">
                                <table className="w-full border-collapse text-sm">
                                    <thead>
                                        <tr className="border-b text-left">
                                            {editing && (
                                                <th scope="col">Selecteer</th>
                                            )}
                                            <th scope="col">Persoon</th>
                                            {rows.map((meal) => (
                                                <th
                                                    key={meal.time}
                                                    scope="col"
                                                    className="px-2 py-2"
                                                >
                                                    {meal.label}
                                                    {editing && (
                                                        <select
                                                            aria-label={
                                                                'Groepsactie voor ' +
                                                                meal.label
                                                            }
                                                            className={
                                                                selectClass
                                                            }
                                                            value=""
                                                            disabled={
                                                                selected.length ===
                                                                0
                                                            }
                                                            onChange={(
                                                                event,
                                                            ) => {
                                                                const value =
                                                                    event.target
                                                                        .value;
                                                                for (const row of people.filter(
                                                                    (item) =>
                                                                        selected.includes(
                                                                            item.contactId,
                                                                        ),
                                                                )) {
                                                                    saveChange(
                                                                        row,
                                                                        meal.time,
                                                                        value ===
                                                                            'default'
                                                                            ? null
                                                                            : value ===
                                                                                  'yes',
                                                                    );
                                                                }
                                                            }}
                                                        >
                                                            <option
                                                                value=""
                                                                disabled
                                                            >
                                                                Geselecteerden
                                                            </option>
                                                            <option value="yes">
                                                                Aanwezig
                                                            </option>
                                                            <option value="no">
                                                                Afwezig
                                                            </option>
                                                            <option value="default">
                                                                Projectstandaard
                                                            </option>
                                                        </select>
                                                    )}
                                                </th>
                                            ))}
                                            {canRoster && (
                                                <th scope="col">Wijzigen</th>
                                            )}
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {people.map((person) => (
                                            <tr
                                                key={person.contactId}
                                                className="border-b"
                                            >
                                                {editing && (
                                                    <td>
                                                        <input
                                                            aria-label={
                                                                'Selecteer ' +
                                                                person.name
                                                            }
                                                            type="checkbox"
                                                            checked={selected.includes(
                                                                person.contactId,
                                                            )}
                                                            onChange={(event) =>
                                                                setSelected(
                                                                    event.target
                                                                        .checked
                                                                        ? [
                                                                              ...selected,
                                                                              person.contactId,
                                                                          ]
                                                                        : selected.filter(
                                                                              (
                                                                                  item,
                                                                              ) =>
                                                                                  item !==
                                                                                  person.contactId,
                                                                          ),
                                                                )
                                                            }
                                                        />
                                                    </td>
                                                )}
                                                <th
                                                    scope="row"
                                                    className="text-left"
                                                >
                                                    {person.name}
                                                </th>
                                                {rows.map((meal) => {
                                                    const change =
                                                        changes[
                                                            person.contactId +
                                                                ':' +
                                                                meal.time
                                                        ];
                                                    const override = change
                                                        ? change.present
                                                        : (person.presence[
                                                              meal.time
                                                          ] ?? null);
                                                    const present =
                                                        override ??
                                                        person.defaultPresent;
                                                    return (
                                                        <td
                                                            key={meal.time}
                                                            className="px-2 py-2"
                                                        >
                                                            {editing ? (
                                                                <div className="flex items-center gap-1">
                                                                    <input
                                                                        aria-label={
                                                                            person.name +
                                                                            ' · ' +
                                                                            meal.label
                                                                        }
                                                                        type="checkbox"
                                                                        checked={
                                                                            present
                                                                        }
                                                                        onChange={(
                                                                            event,
                                                                        ) =>
                                                                            saveChange(
                                                                                person,
                                                                                meal.time,
                                                                                event
                                                                                    .target
                                                                                    .checked,
                                                                            )
                                                                        }
                                                                    />
                                                                    {override !==
                                                                        null && (
                                                                        <Button
                                                                            type="button"
                                                                            variant="ghost"
                                                                            size="sm"
                                                                            onClick={() =>
                                                                                saveChange(
                                                                                    person,
                                                                                    meal.time,
                                                                                    null,
                                                                                )
                                                                            }
                                                                            aria-label={
                                                                                'Projectstandaard terugzetten voor ' +
                                                                                person.name +
                                                                                ' · ' +
                                                                                meal.label
                                                                            }
                                                                        >
                                                                            Standaard
                                                                        </Button>
                                                                    )}
                                                                </div>
                                                            ) : present ? (
                                                                'Aanwezig'
                                                            ) : (
                                                                'Afwezig'
                                                            )}
                                                        </td>
                                                    );
                                                })}
                                                {canRoster && (
                                                    <td>
                                                        <Button
                                                            variant="ghost"
                                                            onClick={() =>
                                                                editPerson(
                                                                    person.contactId,
                                                                )
                                                            }
                                                        >
                                                            Wijzigen
                                                        </Button>
                                                    </td>
                                                )}
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        )}
                        {editing && (
                            <div className="flex gap-2">
                                <Button
                                    variant="outline"
                                    onClick={() => {
                                        setEditing(false);
                                        setChanges({});
                                        setSelected([]);
                                    }}
                                >
                                    Annuleren
                                </Button>
                                <Button
                                    disabled={
                                        busy ||
                                        Object.keys(changes).length === 0
                                    }
                                    onClick={() => {
                                        setBusy(true);
                                        void kitchenRequest(
                                            base + '/attendance',
                                            'PUT',
                                            {
                                                date,
                                                changes: Object.values(changes),
                                            },
                                        )
                                            .then(() => {
                                                setChanges({});
                                                setSelected([]);
                                                setEditing(false);
                                                reload();
                                            })
                                            .catch(fail)
                                            .finally(() => setBusy(false));
                                    }}
                                >
                                    Aanwezigheden bewaren
                                </Button>
                            </div>
                        )}
                    </section>
                )}
                {detail && !editor && (
                    <Dialog
                        open
                        onOpenChange={(open) => {
                            if (!open) setDetail(null);
                        }}
                    >
                        <DialogContent className="max-h-[90vh] overflow-y-auto">
                            <DialogTitle>
                                {headings[detail.category]}
                            </DialogTitle>
                            <DialogDescription>
                                {project.name} · {date} · {detail.meal.label}
                            </DialogDescription>
                            <MealDietList
                                people={detail.people}
                                onEdit={
                                    canRoster
                                        ? (id) =>
                                              editPerson(id, {
                                                  date,
                                                  time: detail.meal.time,
                                                  label: detail.meal.label,
                                              })
                                        : undefined
                                }
                            />
                            {canRoster && canFind && canAttend && (
                                <Button
                                    onClick={() =>
                                        setEditor({
                                            selection: {
                                                date,
                                                time: detail.meal.time,
                                                label: detail.meal.label,
                                            },
                                        })
                                    }
                                >
                                    Persoon toevoegen
                                </Button>
                            )}
                        </DialogContent>
                    </Dialog>
                )}
                {editor && (
                    <RosterPersonDialog
                        organisation={organisation}
                        projectName={project.name}
                        base={base}
                        canFind={canFind}
                        canEditDiet={props.canEditDiet}
                        canUseContactDiet={props.canUseContactDiet}
                        canAttend={canAttend}
                        substances={props.substances}
                        {...editor}
                        onClose={() => setEditor(null)}
                        onFailure={fail}
                        onSaved={() => {
                            setEditor(null);
                            reload();
                        }}
                    />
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
    const [blocked, setBlocked] = useState(false);
    const loseAccess = useCallback(() => setBlocked(true), []);
    const dayCells = useRef<Record<string, HTMLTableCellElement | null>>({});
    const calendarQuery = menuContext
        ? '?' + new URLSearchParams(menuContext)
        : '';

    return (
        <KitchenScreen
            organisation={organisation}
            title="Eters"
            description="Open een kampdag om de tellingen en aanwezigheden per eetmoment te bekijken of aan te passen."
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
                        <div className="min-w-0 overflow-x-auto rounded-lg border bg-background">
                            <table className="w-full min-w-xl border-collapse text-sm">
                                <caption className="sr-only">
                                    Totaal aantal eters per kampdag en eetmoment
                                </caption>
                                <thead className="bg-muted text-left">
                                    <tr>
                                        <th scope="col" className="px-4 py-3">
                                            Kampdag
                                        </th>
                                        {Object.entries(times).map(
                                            ([time, label]) => (
                                                <th
                                                    key={time}
                                                    scope="col"
                                                    className="px-3 py-3 text-center"
                                                >
                                                    {label}
                                                </th>
                                            ),
                                        )}
                                    </tr>
                                </thead>
                                <tbody>
                                    {days.map((day) => (
                                        <tr
                                            key={day.date}
                                            className="border-t hover:bg-muted/40"
                                        >
                                            <th
                                                scope="row"
                                                className="text-left whitespace-nowrap"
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
                                                    className="flex items-center gap-2 px-4 py-3 font-semibold text-primary hover:underline"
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
                                            </th>
                                            {Object.keys(times).map((time) => (
                                                <td
                                                    key={time}
                                                    className="px-3 py-3 text-center tabular-nums"
                                                >
                                                    {day.totals[time] ?? '—'}
                                                </td>
                                            ))}
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    )}
                    {date && props.rows.length > 0 && (
                        <KitchenDay
                            key={project.id + ':' + date}
                            {...props}
                            date={date}
                            onClose={() =>
                                router.visit(base + calendarQuery, {
                                    preserveScroll: true,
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

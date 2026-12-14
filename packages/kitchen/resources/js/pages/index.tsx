import { router, useHttp } from '@inertiajs/react';
import { Button } from '@kampilo/ui/components/button';
import { Card, CardContent } from '@kampilo/ui/components/card';
import { Input } from '@kampilo/ui/components/input';
import { Label } from '@kampilo/ui/components/label';
import { useState } from 'react';
import { flushSync } from 'react-dom';
import { CatalogPicker } from '@/components/contacts/catalog-picker';
import type { ContactReference } from '@/components/contacts/catalog-types';
import { DietFields, selectClass } from './diet-fields';
import { kitchenRequest, KitchenRequestError } from './kitchen-request';
import {
    DietSummary,
    emptyDiet,
    errorMessage,
    Feedback,
    kitchen,
    KitchenScreen,
    wishes,
    type Diet,
    type Organisation,
    type Substance,
} from './shared';

type Project = {
    id: string;
    name: string;
    startsOn: string;
    endsOn: string;
    archived: boolean;
};
type Counts = {
    ordinary: number | null;
    special: number | null;
    total: number | null;
    defaultOrdinary: number;
    override: number | null;
    version: number;
    expired: boolean;
    source: 'legacy' | 'roster';
};
type Person = Diet & {
    name: string;
    contactId: string;
    child: boolean;
    presence: boolean | null;
    revision: string;
    changed: boolean;
    projectInstruction: string | null;
};
type Mode = 'diners' | 'servings' | 'named';
type Props = {
    organisation: Organisation;
    project: Project;
    counts: Counts;
    people: Person[] | null;
    mode: Mode;
    date: string | null;
    time: string | null;
    times: Record<string, string>;
    pageUrl: string;
    canEdit: boolean;
    canLookup: boolean;
    canCount: boolean;
    substances: Substance[];
};

function MealPicker({
    project,
    date,
    time,
    times,
    pageUrl,
}: Pick<Props, 'project' | 'date' | 'time' | 'times' | 'pageUrl'>) {
    const [day, setDay] = useState(date ?? project.startsOn);
    const [meal, setMeal] = useState(time ?? 'lunch');
    const archive = project.archived ? { archive: '1' } : {};
    return (
        <form
            className="flex flex-wrap items-end gap-3 print:hidden"
            onSubmit={(event) => {
                event.preventDefault();
                router.get(pageUrl, { date: day, time: meal, ...archive });
            }}
        >
            <div className="space-y-2">
                <Label htmlFor="kitchen-date">Projectdag</Label>
                <Input
                    required
                    type="date"
                    id="kitchen-date"
                    min={project.startsOn}
                    max={project.endsOn}
                    value={day}
                    onChange={(event) => setDay(event.target.value)}
                />
            </div>
            <div className="space-y-2">
                <Label htmlFor="kitchen-meal">Eetmoment</Label>
                <select
                    id="kitchen-meal"
                    className={selectClass}
                    value={meal}
                    onChange={(event) => setMeal(event.target.value)}
                >
                    {Object.entries(times).map(([key, label]) => (
                        <option key={key} value={key}>
                            {label}
                        </option>
                    ))}
                </select>
            </div>
            <Button type="submit" variant="outline">
                Toon eetmoment
            </Button>
            {date && (
                <Button
                    type="button"
                    variant="ghost"
                    onClick={() => router.get(pageUrl, archive)}
                >
                    Projectstandaard
                </Button>
            )}
        </form>
    );
}

function CountEditor({
    base,
    counts,
    date,
    time,
}: {
    base: string;
    counts: Counts;
    date: string | null;
    time: string | null;
}) {
    const form = useHttp({
        ordinary: date ? counts.override : counts.ordinary,
        date,
        time,
        version: counts.version,
    });
    const [failure, setFailure] = useState<string | null>(null);
    return (
        <form
            className="flex flex-wrap items-end gap-3 print:hidden"
            onSubmit={(event) => {
                event.preventDefault();
                setFailure(null);
                void form
                    .put(base + '/count', {
                        onSuccess: () => router.reload(),
                        onError: (errors) =>
                            setFailure(
                                String(
                                    Object.values(errors)[0] ?? errorMessage,
                                ),
                            ),
                    })
                    .catch(() => setFailure(errorMessage));
            }}
        >
            <div className="space-y-2">
                <Label htmlFor="ordinary-count">
                    Aantal gewone eters (anoniem)
                </Label>
                <Input
                    id="ordinary-count"
                    type="number"
                    min={0}
                    max={100000}
                    required={!date}
                    placeholder={
                        date
                            ? 'Standaard: ' + counts.defaultOrdinary
                            : undefined
                    }
                    value={form.data.ordinary ?? ''}
                    onChange={(event) =>
                        form.setData(
                            'ordinary',
                            event.target.value === ''
                                ? null
                                : Number(event.target.value),
                        )
                    }
                />
            </div>
            <Button disabled={form.processing}>Aantal opslaan</Button>
            <div className="basis-full">
                {date && (
                    <p className="text-sm text-muted-foreground">
                        Leeg neemt de projectstandaard over. Vul 0 in als hier
                        geen gewone eters mee-eten.
                    </p>
                )}
                <Feedback text={failure} />
            </div>
        </form>
    );
}

function PersonEditor({
    organisation,
    base,
    person,
    substances,
    onClose,
}: {
    organisation: Organisation;
    base: string;
    person?: Person;
    substances: Substance[];
    onClose: () => void;
}) {
    const [contact, setContact] = useState<ContactReference | null>(null);
    const [failure, setFailure] = useState<string | null>(null);
    const form = useHttp({
        wishes: person?.wishes ?? emptyDiet.wishes,
        needs: person?.needs ?? emptyDiet.needs,
        otherWish: person?.otherWish ?? null,
        instruction: person?.instruction ?? null,
        projectInstruction: person?.projectInstruction ?? null,
        child: person?.child ?? false,
        revision: person?.revision ?? null,
        useContact: false,
    });
    const id = person?.contactId ?? contact?.id;
    return (
        <form
            className="space-y-5 rounded-xl border p-4"
            onSubmit={(event) => {
                event.preventDefault();
                if (!id) return;
                setFailure(null);
                void form
                    .put(base + '/people/' + id, {
                        onSuccess: () => {
                            onClose();
                            router.reload();
                        },
                        onError: (errors) =>
                            setFailure(
                                String(
                                    Object.values(errors)[0] ?? errorMessage,
                                ),
                            ),
                    })
                    .catch(() => setFailure(errorMessage));
            }}
        >
            <h3 className="font-semibold">
                {person?.name ?? 'Contact toevoegen'}
            </h3>
            {!person && (
                <CatalogPicker
                    base={
                        '/organisations/' + organisation.id + '/contact-catalog'
                    }
                    kind="person"
                    value={contact}
                    onSelect={setContact}
                    disabled={form.processing}
                />
            )}
            {id && (
                <>
                    <label className="flex min-h-11 items-center gap-2 text-sm">
                        <input
                            type="checkbox"
                            checked={form.data.useContact}
                            onChange={(event) =>
                                form.setData('useContact', event.target.checked)
                            }
                        />{' '}
                        Bevestigde voedingsgegevens van het Contact overnemen
                    </label>
                    {!form.data.useContact && (
                        <DietFields
                            data={form.data}
                            substances={substances}
                            onChange={(diet) =>
                                form.setData({ ...form.data, ...diet })
                            }
                        />
                    )}
                    <div className="space-y-2">
                        <Label htmlFor="project-instruction">
                            Instructie voor dit project
                        </Label>
                        <Input
                            id="project-instruction"
                            maxLength={400}
                            value={form.data.projectInstruction ?? ''}
                            onChange={(event) =>
                                form.setData(
                                    'projectInstruction',
                                    event.target.value,
                                )
                            }
                        />
                    </div>
                </>
            )}
            <Feedback text={failure} />
            <div className="flex flex-wrap gap-2">
                <Button disabled={!id || form.processing}>
                    Bevestigen voor dit project
                </Button>
                <Button type="button" variant="outline" onClick={onClose}>
                    Sluiten
                </Button>
            </div>
        </form>
    );
}

function PersonActions({
    person,
    date,
    time,
    base,
    openEdit,
}: {
    person: Person;
    date: string | null;
    time: string | null;
    base: string;
    openEdit?: () => void;
}) {
    const [failure, setFailure] = useState<string | null>(null);
    const presence = useHttp({
        revision: person.revision,
        date,
        time,
        present: person.presence,
    });
    const remove = useHttp({ revision: person.revision });
    const url = base + '/people/' + person.contactId;
    return (
        <div className="space-y-2 print:hidden">
            {date && time && (
                <label className="flex flex-wrap items-center gap-2 text-sm">
                    <span>Aanwezig op dit eetmoment</span>
                    <select
                        className="min-h-11 rounded-md border bg-background px-2"
                        value={
                            person.presence === null
                                ? ''
                                : String(person.presence)
                        }
                        disabled={presence.processing}
                        onChange={(event) => {
                            const value = event.target.value;
                            presence.transform((data) => ({
                                ...data,
                                present: value === '' ? null : value === 'true',
                            }));
                            setFailure(null);
                            void presence
                                .put(url + '/presence', {
                                    onSuccess: () => router.reload(),
                                })
                                .catch(() => setFailure(errorMessage));
                        }}
                    >
                        <option value="">Standaard (eet mee)</option>
                        <option value="true">Eet mee</option>
                        <option value="false">Eet niet mee</option>
                    </select>
                </label>
            )}
            <div className="flex flex-wrap gap-2">
                {openEdit && (
                    <Button type="button" variant="outline" onClick={openEdit}>
                        Aanpassen
                    </Button>
                )}
                <Button
                    type="button"
                    variant="ghost"
                    disabled={remove.processing}
                    onClick={() => {
                        if (
                            window.confirm(
                                'Dit Contact uit de eters van dit project verwijderen?',
                            )
                        ) {
                            void remove
                                .delete(url, {
                                    onSuccess: () => router.reload(),
                                })
                                .catch(() => setFailure(errorMessage));
                        }
                    }}
                >
                    Uit het project verwijderen
                </Button>
            </div>
            <Feedback text={failure} />
        </div>
    );
}

const titles = {
    diners: 'Eters & voedingsnoden',
    servings: 'Aantallen per maaltijd',
    named: 'Voedingsnoden met namen',
};

function DinersPage(props: Props) {
    const {
        organisation,
        project,
        date,
        time,
        times,
        mode,
        canEdit,
        canLookup,
        canCount,
        substances,
    } = props;
    const base =
        kitchen(organisation.id) + '/projects/' + project.id + '/diners';
    const [editing, setEditing] = useState<string | null>(null);
    const [filter, setFilter] = useState('');
    const [fresh, setFresh] = useState<{
        counts: Counts;
        people: Person[] | null;
    } | null>(null);
    const [printFailure, setPrintFailure] = useState<string | null>(null);
    const [blocked, setBlocked] = useState(false);
    const { counts, people } = fresh ?? props;
    const printReport = () => {
        const query = new URLSearchParams();
        if (date && time) {
            query.set('date', date);
            query.set('time', time);
        }
        if (project.archived) query.set('archive', '1');
        setPrintFailure(null);
        void kitchenRequest<{ counts: Counts; people: Person[] | null }>(
            props.pageUrl + '?' + query,
        )
            .then((report) => {
                flushSync(() => setFresh(report));
                window.print();
            })
            .catch((failure: unknown) => {
                setPrintFailure(
                    failure instanceof Error ? failure.message : errorMessage,
                );
                if (
                    failure instanceof KitchenRequestError &&
                    failure.accessLost
                ) {
                    setFresh(null);
                    setBlocked(true);
                }
            });
    };
    const filtered = people?.filter(
        (item) =>
            filter === '' ||
            item.wishes.some((wish) => 'wish:' + wish === filter) ||
            item.needs.some((need) => 'substance:' + need.substance === filter),
    );
    const filters = new Map(
        people?.flatMap((item) =>
            item.needs.map((need) => [need.substance, need.name] as const),
        ),
    );
    if (blocked) {
        return (
            <KitchenScreen
                organisation={organisation}
                title={titles[mode]}
                description="Open opnieuw een project waarvoor je toegang hebt."
            >
                <Feedback text={printFailure} />
                <Button asChild variant="outline">
                    <a href={kitchen(organisation.id) + '/projects'}>
                        Terug naar Proviand-projecten
                    </a>
                </Button>
            </KitchenScreen>
        );
    }
    return (
        <KitchenScreen
            organisation={organisation}
            title={titles[mode]}
            description="Vul het anonieme aantal in en bevestig elk Contact met een eetwens of voedingsnood eenmalig. Per eetmoment telt een Contact maximaal één keer."
        >
            <p className="font-semibold">
                {project.name}
                {project.archived ? ' · Archief' : ''}
                {date && time
                    ? ' · ' +
                      date.split('-').reverse().join('/') +
                      ' · ' +
                      times[time]
                    : ' · Projectstandaard'}
            </p>
            <MealPicker {...props} />
            <Card>
                <CardContent className="space-y-5">
                    <dl className="grid gap-3 sm:grid-cols-3">
                        {(
                            [
                                ['Gewone eters', counts.ordinary],
                                [
                                    'Personen met een eetwens of voedingsnood',
                                    counts.special,
                                ],
                                ['Totaal eters', counts.total],
                            ] as const
                        ).map(([label, total]) => (
                            <div
                                key={label}
                                className="rounded-xl border bg-card p-3"
                            >
                                <dt className="text-sm text-muted-foreground">
                                    {label}
                                </dt>
                                <dd className="text-2xl font-bold">
                                    {total ?? '—'}
                                </dd>
                            </div>
                        ))}
                    </dl>
                    {counts.expired && (
                        <p className="text-sm text-muted-foreground">
                            De bewaartermijn voor de persoonsgebonden telling is
                            verstreken.
                        </p>
                    )}
                    {counts.source === 'roster' && time === 'morning-snack' && (
                        <p className="text-sm text-muted-foreground">
                            Historische anonieme invoer voor het tussendoortje
                            voormiddag ·{' '}
                            {counts.override ?? counts.defaultOrdinary}
                        </p>
                    )}
                    {canCount && (
                        <CountEditor
                            key={counts.version}
                            base={base}
                            counts={counts}
                            date={date}
                            time={time}
                        />
                    )}
                    {mode !== 'diners' && (
                        <Button
                            type="button"
                            variant="outline"
                            className="print:hidden"
                            onClick={printReport}
                        >
                            Afdrukken
                        </Button>
                    )}
                    <Feedback text={printFailure} />
                </CardContent>
            </Card>
            {people !== null && (
                <Card>
                    <CardContent className="space-y-5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <h2 className="text-lg font-semibold">
                                Eters op naam
                            </h2>
                            {canEdit && canLookup && editing === null && (
                                <Button
                                    type="button"
                                    onClick={() => setEditing('new')}
                                >
                                    Contact toevoegen
                                </Button>
                            )}
                            {mode === 'named' && (
                                <label className="flex flex-wrap items-center gap-2 text-sm print:hidden">
                                    Filter
                                    <select
                                        className="min-h-11 rounded-md border bg-background px-2"
                                        value={filter}
                                        onChange={(event) =>
                                            setFilter(event.target.value)
                                        }
                                    >
                                        <option value="">
                                            Alle eetwensen en stoffen
                                        </option>
                                        {Object.entries(wishes).map(
                                            ([id, label]) => (
                                                <option
                                                    value={'wish:' + id}
                                                    key={id}
                                                >
                                                    {label}
                                                </option>
                                            ),
                                        )}
                                        {Array.from(filters, ([id, name]) => (
                                            <option
                                                value={'substance:' + id}
                                                key={id}
                                            >
                                                {name}
                                            </option>
                                        ))}
                                    </select>
                                </label>
                            )}
                        </div>
                        {canEdit && canLookup && editing === 'new' && (
                            <PersonEditor
                                organisation={organisation}
                                base={base}
                                substances={substances}
                                onClose={() => setEditing(null)}
                            />
                        )}
                        {filtered?.length === 0 && (
                            <p className="text-sm text-muted-foreground">
                                Geen eters op naam voor deze selectie.
                            </p>
                        )}
                        <ul className="divide-y">
                            {filtered?.map((person) => (
                                <li
                                    className="space-y-2 py-4"
                                    key={person.contactId}
                                >
                                    {canEdit &&
                                    canLookup &&
                                    editing === person.contactId ? (
                                        <PersonEditor
                                            organisation={organisation}
                                            base={base}
                                            person={person}
                                            substances={substances}
                                            onClose={() => setEditing(null)}
                                        />
                                    ) : (
                                        <>
                                            <h3 className="font-semibold">
                                                {person.name}
                                            </h3>
                                            <DietSummary diet={person} />
                                            {person.projectInstruction && (
                                                <p className="text-sm break-words whitespace-pre-wrap">
                                                    Projectinstructie:{' '}
                                                    {person.projectInstruction}
                                                </p>
                                            )}
                                            {person.changed && (
                                                <p className="text-sm font-medium text-warning-text">
                                                    Voedingsgegevens op het
                                                    Contact zijn gewijzigd.
                                                    Controleer de bevestigde
                                                    gegevens van dit project.
                                                </p>
                                            )}
                                            {canEdit && (
                                                <PersonActions
                                                    key={person.revision}
                                                    person={person}
                                                    date={date}
                                                    time={time}
                                                    base={base}
                                                    openEdit={
                                                        canLookup
                                                            ? () =>
                                                                  setEditing(
                                                                      person.contactId,
                                                                  )
                                                            : undefined
                                                    }
                                                />
                                            )}
                                        </>
                                    )}
                                </li>
                            ))}
                        </ul>
                    </CardContent>
                </Card>
            )}
        </KitchenScreen>
    );
}

export default function Diners(props: Props) {
    return (
        <DinersPage
            key={[
                props.organisation.id,
                props.project.id,
                props.mode,
                props.date,
                props.time,
            ].join(':')}
            {...props}
        />
    );
}

import { router } from '@inertiajs/react';
import { Button } from '@kampilo/ui/components/button';
import { Card, CardContent } from '@kampilo/ui/components/card';
import { Input } from '@kampilo/ui/components/input';
import { Label } from '@kampilo/ui/components/label';
import { useState } from 'react';
import { selectClass } from './diet-fields';
import { KitchenScreen, type Organisation } from './shared';

type Props = {
    organisation: Organisation;
    project: { id: string; name: string; startsOn: string; endsOn: string; archived: boolean };
    counts: { ordinary: number | null; special: number | null; total: number | null };
    date: string | null;
    time: string | null;
    times: Record<string, string>;
    pageUrl: string;
};

const reportDate = new Intl.DateTimeFormat('nl-BE', {
    dateStyle: 'full',
    timeZone: 'UTC',
});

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
            {date && (date !== day || time !== meal) && (
                <p role="status" className="w-full text-sm text-muted-foreground">
                    Klik op ‘Toon eetmoment’ om de aantallen bij te werken.
                </p>
            )}
        </form>
    );
}


export default function ServingReport({ organisation, project, counts, date, time, times, pageUrl }: Props) {
    const quantities = [
        ['Gewone porties', counts.ordinary],
        ['Speciale porties', counts.special],
        ['Totaal', counts.total],
    ] as const;

    return (
        <KitchenScreen organisation={organisation} title="Aantallen per maaltijd"
            description="Bekijk en druk de portietotalen van dit project af.">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="font-semibold">{project.name}</h2>
                <Button variant="outline" className="print:hidden" onClick={() => window.print()}>
                    Afdrukken
                </Button>
            </div>
            <MealPicker key={(date ?? '') + ':' + (time ?? '')} {...{ project, date, time, times, pageUrl }} />
            <Card>
                <CardContent className="grid gap-3">
                    {date && time ? (
                        <h3 className="text-lg font-semibold">
                            {times[time]} · {reportDate.format(new Date(date))}
                        </h3>
                    ) : (
                        <div>
                            <h3 className="text-lg font-semibold">Projectstandaard</h3>
                            <p className="text-sm text-muted-foreground">
                                Deze telling houdt geen rekening met wijzigingen per dag of eetmoment.
                                <span className="print:hidden"> Kies hierboven een dag en klik op ‘Toon eetmoment’ voor de aantallen van die maaltijd.</span>
                            </p>
                        </div>
                    )}
                    <dl className="grid gap-3 sm:grid-cols-3">
                        {quantities.map(([label, total]) => (
                            <div key={label} className="rounded-lg border p-3">
                                <dt className="text-sm text-muted-foreground">{label}</dt>
                                <dd className="text-2xl font-bold">{total ?? '—'}</dd>
                            </div>
                        ))}
                    </dl>
                </CardContent>
            </Card>
        </KitchenScreen>
    );
}

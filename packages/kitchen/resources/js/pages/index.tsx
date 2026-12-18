import { Link, router } from '@inertiajs/react';
import { Button } from '@kampilo/ui/components/button';
import { ModuleTotals } from '@kampilo/ui/components/module-overview';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@kampilo/ui/components/dialog';
import { HandPlatter, UsersRound, Utensils } from 'lucide-react';
import { Card, CardContent } from '@kampilo/ui/components/card';
import { Input } from '@kampilo/ui/components/input';
import { Label } from '@kampilo/ui/components/label';
import { useState } from 'react';
import { selectClass } from './diet-fields';
import { kitchen, KitchenScreen, type Organisation } from './shared';

type Props = {
    organisation: Organisation;
    project: { id: string; name: string; startsOn: string; endsOn: string; archived: boolean };
    counts: {
        ordinary: number | null; special: number | null; total: number | null; totalOverride: number | null;
        vegi: number | null; needs: number | null; undecided: number | null; expired: boolean;
    };
    date: string | null;
    time: string | null;
    times: Record<string, string>;
    pageUrl: string;
    canMenu?: boolean;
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
    serviceUrl,
}: Pick<Props, 'project' | 'date' | 'time' | 'times' | 'pageUrl'> & { serviceUrl: string | null }) {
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
            {serviceUrl && day && day >= project.startsOn && day <= project.endsOn && (
                <Button asChild>
                    <Link href={serviceUrl + '?' + new URLSearchParams({ date: day, time: meal })}>
                        In de keuken
                    </Link>
                </Button>
            )}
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


export default function ServingReport({ organisation, project, counts, date, time, times, pageUrl, canMenu }: Props) {
    const serviceUrl = canMenu && !project.archived ? kitchen(organisation.id) + '/projects/' + project.id + '/service' : null;
    const [detail, setDetail] = useState<'ordinary' | 'special' | 'total' | null>(null);
    const quantities = [
        ['Gewone porties', counts.ordinary],
        ['Speciale porties', counts.special],
        ['Totaal', counts.total],
    ] as const;
    const categories = [
        ['Vegi', counts.vegi],
        ['Allergieën en intoleranties', counts.needs],
        ['Keuze nog niet ingevuld', counts.undecided],
    ] as const;
    const rows = detail === 'special' ? categories : quantities;

    return (
        <KitchenScreen organisation={organisation} title="Aantallen per maaltijd"
            description="Bekijk en druk de portietotalen van dit project af.">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="font-semibold">{project.name}</h2>
                <Button variant="outline" className="print:hidden" onClick={() => window.print()}>
                    Afdrukken
                </Button>
            </div>
            {project.startsOn && project.endsOn && (
                <MealPicker key={project.id + ':' + date + ':' + time} {...{ project, date, time, times, pageUrl, serviceUrl }} />
            )}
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
                    <ModuleTotals label="Porties" totals={[
                        { label: 'Gewone porties', icon: Utensils, value: counts.ordinary, tone: 'primary', dialog: true, onSelect: () => setDetail('ordinary') },
                        { label: 'Speciale porties', icon: HandPlatter, value: counts.special, tone: 'attention', dialog: true, onSelect: () => setDetail('special') },
                        { label: 'Totaal', icon: UsersRound, value: counts.total, tone: 'ready', dialog: true, onSelect: () => setDetail('total') },
                    ]} />
                    {detail && <Dialog open onOpenChange={(open) => { if (!open) setDetail(null); }}>
                        <DialogContent className="max-h-[85dvh] overflow-y-auto print:hidden">
                            <DialogTitle>
                                {detail === 'ordinary' ? 'Gewone porties' : detail === 'special' ? 'Speciale porties' : 'Totaal'}
                                {' · '}{counts[detail] ?? 'Onbekend'}
                            </DialogTitle>
                            <DialogDescription>
                                {date && time ? times[time] + ' · ' + reportDate.format(new Date(date)) : 'Projectstandaard'}
                            </DialogDescription>
                            {counts.expired && <p>De bewaartermijn is verstreken. Ontbrekende aantallen zijn onbekend.</p>}
                            {detail === 'ordinary' && counts.totalOverride != null && <p>
                                Ingesteld totaal van {counts.totalOverride} eters. De speciale porties gaan er eerst af.
                            </p>}
                            {detail === 'special' && !counts.expired && <p>
                                Wie vegi eet en een allergie of intolerantie heeft, telt alleen bij allergieën en intoleranties.
                            </p>}
                            <dl className="divide-y rounded-xl border bg-card px-3">
                                {rows.map(([label, amount]) => <div key={label} className="flex items-center justify-between gap-2 py-3">
                                    <dt>{label}</dt><dd className="font-bold tabular-nums">{amount ?? 'Onbekend'}</dd>
                                </div>)}
                            </dl>
                        </DialogContent>
                    </Dialog>}
                    <dl className="hidden gap-3 print:grid print:grid-cols-3">
                        {quantities.map(([label, total]) => (
                            <div key={label} className="rounded-lg border p-3">
                                <dt className="text-sm text-muted-foreground">{label}</dt>
                                <dd className="text-2xl font-bold">{total ?? '—'}</dd>
                            </div>
                        ))}
                    </dl>
                    {date && counts.totalOverride != null && counts.total !== null && (
                        counts.total > counts.totalOverride ? (
                            <p role="alert" className="font-medium text-destructive">
                                Het ingestelde totaal van {counts.totalOverride} is te laag voor {counts.special} speciale porties.
                                Controleer de aanwezigen en pas het totaal aan bij Eters.
                            </p>
                        ) : (
                            <p className="text-sm text-muted-foreground">
                                Vast totaal van {counts.totalOverride} eters. Bij minder speciale porties stijgt het aantal gewone porties.
                                Verlaag het totaal bij Eters als er ook minder mensen mee-eten.
                            </p>
                        )
                    )}
                </CardContent>
            </Card>
        </KitchenScreen>
    );
}

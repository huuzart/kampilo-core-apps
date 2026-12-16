import { Head } from '@inertiajs/react';
import { ContextHelp, SectionHeading } from '@kampilo/ui';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@kampilo/ui/components/dialog';
import { useEffect, useState, type ReactNode } from 'react';
import { kitchenRequest } from './kitchen-request';

export type Organisation = { id: string; name: string };
export type Substance = {
    id: string;
    name: string;
    archived: boolean;
    version: number;
};
export type Need = {
    substance: string;
    name: string;
    type: 'allergy' | 'intolerance';
};
export const wishes = {
    vegetarian: 'Vegetarisch',
    vegan: 'Veganistisch',
    halal: 'Halal',
    other: 'Andere eetwens',
} as const;
export type Diet = {
    wishes: (keyof typeof wishes)[];
    otherWish: string | null;
    needs: Need[];
    instruction: string | null;
};
export const errorMessage =
    'Opslaan is niet gelukt. Controleer je rechten en laad de laatste versie.';
export const kitchen = (id: string) => '/organisations/' + id + '/kitchen';

export function KitchenScreen({
    organisation,
    title,
    description,
    children,
    wide = false,
}: {
    organisation: Organisation;
    title: string;
    description: string;
    children: ReactNode;
    wide?: boolean;
}) {
    return (
        <div
            className={
                'mx-auto grid w-full min-w-0 gap-6 p-4 sm:p-8 ' +
                (wide ? '' : 'max-w-5xl')
            }
        >
            <Head title={title} />
            <div className="flex flex-wrap items-start justify-between gap-3">
                <SectionHeading eyebrow={organisation.name} title={title} />
                <ContextHelp
                    compact
                    topic={{
                        title,
                        description,
                        steps: [
                            'Controleer de organisatie en het geselecteerde project bovenaan.',
                        ],
                        access: 'Je rechten bepalen welke keukeninformatie en acties zichtbaar zijn.',
                    }}
                />
            </div>
            {children}
        </div>
    );
}

export function DietSummary({ diet }: { diet: Diet }) {
    return (
        <div className="space-y-1 text-sm">
            {diet.wishes.length > 0 && (
                <p>
                    {diet.wishes
                        .map((wish) =>
                            wish === 'other' ? diet.otherWish : wishes[wish],
                        )
                        .join(', ')}
                </p>
            )}
            {diet.needs.length > 0 && (
                <ul>
                    {diet.needs.map((item) => (
                        <li key={item.substance + ':' + item.type}>
                            {item.name} ·{' '}
                            {item.type === 'allergy'
                                ? 'Allergie'
                                : 'Intolerantie'}
                        </li>
                    ))}
                </ul>
            )}
            {diet.instruction && (
                <p className="break-words whitespace-pre-wrap">
                    {diet.instruction}
                </p>
            )}
        </div>
    );
}

const portionLabels = {
    ordinary: 'Gewoon',
    vegi: 'Vegi',
    needs: 'Intoleranties en allergieën',
    undecided: 'Keuze niet ingevuld',
    total: 'Totaal',
} as const;

type PortionGroup = keyof typeof portionLabels;
export type MealMoment = { date: string; time: string };
export type MealBreakdown = MealMoment & { scope: 'all' | 'ordinary' | 'vegi' | 'needs' };

type BreakdownData = {
    counts: Partial<Record<PortionGroup, number | null>>;
    people: Partial<Record<'vegi' | 'needs', string[]>> | null;
};

const portionDate = new Intl.DateTimeFormat('nl-BE', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
});

export function MealPortions({
    projectUrl,
    selection,
    archive,
}: {
    projectUrl: string;
    selection: MealBreakdown;
    archive?: boolean;
}) {
    const { date, time, scope } = selection;
    const url = projectUrl + '/day/meal?' + new URLSearchParams({
        date, time, scope, ...(archive ? { archive: '1' } : {}),
    });
    const [data, setData] = useState<BreakdownData | null>(null);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        let active = true;
        void kitchenRequest<BreakdownData>(url)
            .then((response) => { if (active) setData(response); })
            .catch((failure: unknown) => {
                if (active) setError(failure instanceof Error ? failure.message : 'De telling is niet beschikbaar.');
            });
        return () => { active = false; };
    }, [url]);

    if (error) return <Feedback text={error} />;
    if (!data) return <p role="status">Eters laden…</p>;

    const groups = (Object.keys(portionLabels) as PortionGroup[]).filter(
        (group) => group in data.counts && (group !== 'undecided' || (data.counts[group] ?? 0) > 0),
    );
    const namesRestricted = data.people === null && ((data.counts.vegi ?? 0) + (data.counts.needs ?? 0)) > 0;
    return (
        <div className="grid gap-2">
            {namesRestricted && (
                <p className="text-sm text-muted-foreground">Namen zijn zichtbaar met toegang tot voedingsnoden.</p>
            )}
            <dl className="divide-y rounded-lg border">
                {groups.map((group) => {
                    const count = data.counts[group];
                    const names = group === 'vegi' || group === 'needs' ? data.people?.[group] : undefined;
                    return (
                        <div className="grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1 px-4 py-2" key={group}>
                            <dt className="font-medium">{portionLabels[group]}</dt>
                            <dd className="tabular-nums">{count ?? '—'}</dd>
                            {names && names.length > 0 && (
                                <dd className="col-span-2">
                                    <ul className="list-inside list-disc text-sm">
                                        {names.map((name, index) => <li key={index}>{name}</li>)}
                                    </ul>
                                </dd>
                            )}
                        </div>
                    );
                })}
            </dl>
        </div>
    );
}

export function MealPortionsDialog({
    projectUrl, selection, mealLabel, archive, onClose,
}: {
    projectUrl: string;
    selection: MealBreakdown;
    mealLabel: string;
    archive?: boolean;
    onClose: () => void;
}) {
    return (
        <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
            <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-md">
                <DialogTitle>Eters · {mealLabel}</DialogTitle>
                <DialogDescription>{portionDate.format(new Date(selection.date))}</DialogDescription>
                <MealPortions projectUrl={projectUrl} selection={selection} archive={archive} />
            </DialogContent>
        </Dialog>
    );
}

export function Feedback({ text }: { text: string | null }) {
    return text ? (
        <p role="alert" className="text-sm text-destructive">
            {text}
        </p>
    ) : null;
}

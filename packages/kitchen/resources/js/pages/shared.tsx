import { Head, Link } from '@inertiajs/react';
import { ContextHelp, SectionHeading } from '@kampilo/ui';
import { ModulePages } from '@kampilo/ui/components/module-overview';
import { Button } from '@kampilo/ui/components/button';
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
                'mx-auto grid w-full min-w-0 gap-4 p-3 sm:p-5 ' +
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

export const countColumns = [
    {
        key: 'ordinary',
        label: 'Vlees',
        short: 'Vlees',
        hint: 'Gewone maaltijd zonder vegi-keuze, allergie of intolerantie.',
        tone: 'bg-amber-100 text-amber-950 dark:bg-amber-950 dark:text-amber-100 print:bg-amber-100! print:text-black!',
    },
    {
        key: 'vegi',
        label: 'Vegi',
        short: 'Vegi',
        hint: 'Vegetarisch of veganistisch, zonder allergie of intolerantie.',
        tone: 'bg-emerald-100 text-emerald-950 dark:bg-emerald-950 dark:text-emerald-100 print:bg-emerald-100! print:text-black!',
    },
    {
        key: 'needs',
        label: 'Intolerantie',
        short: 'Intol.',
        hint: 'Eters met een allergie of intolerantie, ook als zij vegi eten.',
        tone: 'bg-violet-100 text-violet-950 dark:bg-violet-950 dark:text-violet-100 print:bg-violet-100! print:text-black!',
    },
    {
        key: 'total',
        label: 'Totaal',
        short: 'Totaal',
        hint: 'Alle aanwezige eters, ook met een nog onbekende keuze.',
        tone: 'bg-sky-100 text-sky-950 dark:bg-sky-950 dark:text-sky-100 print:bg-sky-100! print:text-black!',
    },
] as const;

export type MealGroup = Exclude<(typeof countColumns)[number]['key'], 'total'>;
export type MealMoment = { date: string; time: string };
export type MealBreakdown = MealMoment & { scope: 'all' | MealGroup };

export function MealCounts({
    label,
    groups,
    total,
    onSelect,
    large = false,
    inTable = false,
}: {
    label: string;
    groups: Record<MealGroup, number | null>;
    total: number | null;
    onSelect?: (scope: MealBreakdown['scope']) => void;
    large?: boolean;
    inTable?: boolean;
}) {
    return (
        <div
            className={inTable ? 'grid grid-cols-4' : 'grid grid-cols-4 gap-1 print:[print-color-adjust:exact]'}
            role="group"
            aria-label={'Eetgroepen · ' + label}
        >
            {countColumns.map(({ key, label: group, short, hint, tone }) => {
                const count = key === 'total' ? total : groups[key];
                const name = group + ': ' + (count ?? 'onbekend');
                const classes = inTable
                    ? 'grid min-h-11 min-w-0 place-items-center -outline-offset-2 md:min-h-10 ' +
                      (key === 'total'
                          ? 'bg-sky-50 text-sky-950 hover:bg-sky-100 dark:bg-sky-950/60 dark:text-sky-100 dark:hover:bg-sky-900'
                          : 'hover:bg-foreground/10')
                    : 'grid min-w-0 justify-items-center gap-0.5 rounded px-0.5 leading-tight ' +
                      (large ? 'py-2 text-xs sm:text-sm ' : 'py-1 text-[0.625rem] ') +
                      tone;
                const content = inTable ? (
                    <strong
                        className={
                            'tabular-nums ' +
                            (key === 'total' ? 'font-bold ' : 'font-medium ') +
                            (count === 0 || count === null ? 'text-muted-foreground ' : '') +
                            ((count ?? 0) >= 10000 ? 'text-[0.625rem] tracking-tight' : 'text-sm')
                        }
                    >
                        {count ?? '—'}
                    </strong>
                ) : (
                    <>
                        {large ? (
                            <span>
                                <span className="sm:hidden">{short}</span>
                                <span className="hidden sm:inline">{group}</span>
                            </span>
                        ) : <span>{short}</span>}
                        <strong className={large ? 'text-lg tabular-nums' : 'text-xs tabular-nums'}>
                            {count ?? '—'}
                        </strong>
                    </>
                );
                return onSelect ? (
                    <button
                        key={key}
                        type="button"
                        className={classes + ' cursor-pointer hover:underline focus-visible:outline-2'}
                        title={inTable ? label + ' · ' + name : hint}
                        aria-label={name}
                        aria-haspopup="dialog"
                        onClick={() => onSelect(key === 'total' ? 'all' : key)}
                    >
                        {content}
                    </button>
                ) : (
                    <div key={key} className={classes} title={hint} role="group" aria-label={name}>
                        {content}
                    </div>
                );
            })}
        </div>
    );
}

const breakdownColumns = [
    ...countColumns.filter(({ key }) => key !== 'total'),
    { key: 'undecided', label: 'Keuze niet ingevuld', tone: 'bg-muted text-foreground' },
    ...countColumns.filter(({ key }) => key === 'total'),
] as const;
type PortionGroup = (typeof breakdownColumns)[number]['key'];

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

    const groups = breakdownColumns.filter(
        ({ key }) => key in data.counts && (key !== 'undecided' || (data.counts[key] ?? 0) > 0),
    );
    const namesRestricted = data.people === null && ((data.counts.vegi ?? 0) + (data.counts.needs ?? 0)) > 0;
    return (
        <div className="grid gap-2">
            {namesRestricted && (
                <p className="text-sm text-muted-foreground">Namen zijn zichtbaar met toegang tot voedingsnoden.</p>
            )}
            <dl className="grid gap-1.5">
                {groups.map(({ key: group, label, tone }) => {
                    const count = data.counts[group];
                    const names = group === 'vegi' || group === 'needs' ? data.people?.[group] : undefined;
                    return (
                        <div className={'grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1 rounded-md px-4 py-2 ' + tone} key={group}>
                            <dt className="font-medium">{group === 'needs' ? 'Intoleranties en allergieën' : label}</dt>
                            <dd className="tabular-nums">{count ?? '—'}</dd>
                            {names && names.length > 0 && (
                                <dd className="col-span-2">
                                    <ModulePages items={names} label={label} size={8}>
                                        {(rows) => <ul className="list-inside list-disc text-sm">
                                            {rows.map((name, index) => <li key={index}>{name}</li>)}
                                        </ul>}
                                    </ModulePages>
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
    projectUrl, selection, mealLabel, archive, canMenu, onClose,
}: {
    projectUrl: string;
    selection: MealBreakdown;
    mealLabel: string;
    archive?: boolean;
    canMenu?: boolean;
    onClose: () => void;
}) {
    return (
        <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
            <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-md">
                <DialogTitle>Eters · {mealLabel}</DialogTitle>
                <DialogDescription>{portionDate.format(new Date(selection.date))}</DialogDescription>
                {!archive && canMenu && (
                    <Button asChild>
                        <Link href={projectUrl + '/service?' + new URLSearchParams({
                            date: selection.date,
                            time: selection.time,
                        })}>
                            In de keuken
                        </Link>
                    </Button>
                )}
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

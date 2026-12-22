import { Head, router } from '@inertiajs/react';
import { ContextHelp, FieldError, SectionHeading } from '@kampilo/ui';
import { ModuleTasks } from '@kampilo/ui/components/module-overview';
import { Archive, CalendarDays, FolderOpen, LayoutGrid, NotebookText, UsersRound } from 'lucide-react';
import { Label } from '@kampilo/ui/components/label';
import { useId, type ReactNode } from 'react';

export type ProjectType = {
    public_id: string;
    name: string;
    app_ids: string[];
    version: number;
};
export const statuses = {
    concept: 'Concept',
    planned: 'Gepland',
    active: 'Actief',
    finished: 'Afgerond',
    cancelled: 'Geannuleerd',
};
export type Project = {
    public_id: string;
    type_id: string;
    type_name: string;
    name: string;
    starts_on: string;
    ends_on: string;
    status: keyof typeof statuses;
    location: string | null;
    age_group: string | null;
    notes: string | null;
    version: number;
    archived: boolean;
};
export type ProjectDetail = Project & { app_ids: string[] };
export type ScreenProps = {
    organisation: { id: string; name: string };
    permissions: { manage: boolean; manage_types: boolean };
    appOptions: Record<string, string>;
    registeredApps: string[];
};
export const projectLayout = {
    breadcrumbs: [{ title: 'Organisaties', href: '/dashboard' }],
};
export const pathFor = (organisation: ScreenProps['organisation']) =>
    `/organisations/${organisation.id}/projects`;
export function projectDate(value: string) {
    return new Intl.DateTimeFormat('nl-BE', {
        dateStyle: 'medium',
        timeZone: 'UTC',
    }).format(new Date(`${value}T00:00:00Z`));
}
export function Screen({
    title,
    organisation,
    help,
    action,
    children,
}: {
    title: string;
    organisation: ScreenProps['organisation'];
    help: string;
    action?: ReactNode;
    children: ReactNode;
}) {
    return (
        <div className="mx-auto grid w-full min-w-0 max-w-none grid-cols-1 content-start gap-3 p-3 sm:gap-4 sm:p-5 [overflow-wrap:anywhere] [html:has(&)]:[scrollbar-gutter:stable]">
            <Head title={title} />
            <div className={action ? "flex flex-wrap items-start justify-between gap-2" : "flex items-start justify-between gap-2"}>
                <SectionHeading eyebrow={organisation.name} title={title} />
                <div className="flex max-w-full flex-wrap items-center justify-end gap-2">
                    {action}
                    <ContextHelp
                        compact
                        topic={{
                            title,
                            description: help,
                            steps: [
                                'Controleer de organisatie bovenaan.',
                                'Sla wijzigingen op wanneer je klaar bent.',
                            ],
                            access: 'Kompas vereist actuele toegang binnen deze organisatie. Wijzigen vraagt een beheerrecht.',
                        }}
                    />
                </div>
            </div>
            {children}
        </div>
    );
}
export function ProjectTasks({ base, view }: {
    base: string; view: 'current' | 'archive' | 'types';
}) {
    return <ModuleTasks label="Kompas" tasks={[
        { label: 'Projecten', icon: CalendarDays, active: view === 'current', select: () => router.visit(base) },
        { label: 'Archief', icon: Archive, active: view === 'archive', select: () => router.visit(base + '?view=archive') },
        { label: 'Soorten', icon: FolderOpen, active: view === 'types', select: () => router.visit(base + '/configuration/types') },
    ]} />;
}

export function DetailTasks({ href, tab, team }: {
    href: string; tab: 'overview' | 'apps' | 'team'; team: boolean;
}) {
    return <ModuleTasks label="Projectbeheer" tasks={[
        { label: 'Overzicht', icon: NotebookText, active: tab === 'overview', select: () => router.visit(href) },
        { label: 'Apps', icon: LayoutGrid, active: tab === 'apps', select: () => router.visit(href + '/apps') },
        ...(team ? [{ label: 'Team', icon: UsersRound, active: tab === 'team', select: () => router.visit(href + '/team') }] : []),
    ]} />;
}

export function Field({
    label,
    error,
    children,
}: {
    label: string;
    error?: string;
    children: (props: {
        id: string;
        'aria-invalid': boolean;
        'aria-describedby'?: string;
    }) => ReactNode;
}) {
    const id = useId();
    return (
        <div className="min-w-0 space-y-2">
            <Label htmlFor={id}>{label}</Label>
            {children({
                id,
                'aria-invalid': !!error,
                'aria-describedby': error ? `${id}-error` : undefined,
            })}
            <FieldError id={`${id}-error`} message={error} />
        </div>
    );
}
export function Apps({
    legend,
    options,
    registered,
    selected,
    onChange,
    disabled,
    error,
}: {
    legend: string;
    options: ScreenProps['appOptions'];
    registered: string[];
    selected: string[];
    onChange: (selection: string[]) => void;
    disabled?: boolean;
    error?: string;
}) {
    return (
        <fieldset className="grid min-w-0 gap-2 sm:grid-cols-2" disabled={disabled}>
            <legend className="mb-2 font-semibold">{legend}</legend>
            <p className="text-sm text-muted-foreground sm:col-span-2">
                Je kunt deze apps alvast inplannen.
            </p>
            {Object.entries(options).map(([id, name]) => (
                <label
                    key={id}
                    className="flex min-h-12 cursor-pointer flex-wrap items-center gap-3 rounded-xl border p-3"
                >
                    <input
                        type="checkbox"
                        className="size-4 accent-primary focus-visible:ring-2 focus-visible:ring-ring"
                        checked={selected.includes(id)}
                        onChange={(event) =>
                            onChange(
                                event.target.checked
                                    ? [...selected, id]
                                    : selected.filter((item) => item !== id),
                            )
                        }
                    />
                    <span className="font-medium">{name}</span>
                    <span className="text-sm text-muted-foreground">
                        {registered.includes(id)
                            ? 'Geïnstalleerd'
                            : 'In voorbereiding'}
                    </span>
                </label>
            ))}
            <FieldError message={error} />
        </fieldset>
    );
}

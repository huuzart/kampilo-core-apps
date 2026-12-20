import { Link } from '@inertiajs/react';
import { StatusPill } from '@kampilo/ui';
import { Button } from '@kampilo/ui/components/button';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@kampilo/ui/components/dialog';
import { ModuleList, ModulePanel } from '@kampilo/ui/components/module-overview';
import { CalendarClock, CalendarDays, ChevronRight, MapPin, PlayCircle, SlidersHorizontal } from 'lucide-react';
import { useState } from 'react';
import { pathFor, projectDate, projectLayout, ProjectTasks, Screen, statuses, type Project, type ScreenProps } from './shared';

type Props = ScreenProps & {
    items: Project[];
    page: number;
    view: 'current' | 'archive';
    has_more: boolean;
};

const defaults = { type: '', status: '', year: '', order: 'recent' };
type Filters = typeof defaults;

function ProjectFilters({ items, value, onChange }: {
    items: Project[]; value: Filters; onChange: (selection: Filters) => void;
}) {
    const [open, setOpen] = useState(false);
    const [draft, setDraft] = useState(value);
    const types = new Map(items.map((item) => [item.type_id, item.type_name]));
    const years = [...new Set(items.map((item) => item.starts_on.slice(0, 4)))].sort().reverse();
    const count = (Object.keys(defaults) as (keyof Filters)[]).filter((key) => value[key] !== defaults[key]).length;
    const field = (key: keyof Filters, label: string, options: [string, string][]) => (
        <label className="grid min-w-0 gap-1 text-sm font-semibold">
            {label}
            <select className="min-h-11 w-full min-w-0 rounded-lg border border-input bg-card px-2 text-base font-normal"
                value={draft[key]} onChange={(event) => setDraft({ ...draft, [key]: event.target.value })}>
                {options.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select>
        </label>
    );
    return <Dialog open={open} onOpenChange={(next) => {
        if (next) setDraft(value);
        setOpen(next);
    }}>
        <DialogTrigger asChild>
            <Button className="min-h-11 px-3" variant={count ? 'secondary' : 'outline'}>
                <SlidersHorizontal aria-hidden="true" />Filters{count > 0 && ' · ' + count}
            </Button>
        </DialogTrigger>
        <DialogContent className="max-h-[85dvh] grid-cols-1 overflow-y-auto p-4 sm:p-6">
            <DialogTitle>Projecten filteren</DialogTitle>
            <DialogDescription>Filter en sorteer de projecten op deze pagina.</DialogDescription>
            {field('type', 'Projectsoort', [['', 'Alle soorten'], ...types])}
            {field('status', 'Status', [['', 'Alle statussen'], ...Object.entries(statuses)])}
            {field('year', 'Startjaar', [['', 'Alle jaren'], ...years.map((year): [string, string] => [year, year])])}
            {field('order', 'Sorteren', [['recent', 'Nieuwste startdatum eerst'], ['oldest', 'Oudste startdatum eerst'], ['name', 'Naam A–Z']])}
            <div className="flex flex-wrap justify-between gap-2">
                <Button variant="ghost" onClick={() => setDraft(defaults)}>Herstellen</Button>
                <DialogClose asChild><Button onClick={() => onChange(draft)}>Toepassen</Button></DialogClose>
            </div>
        </DialogContent>
    </Dialog>;
}

function Projects({ organisation, items, page, view, has_more, permissions }: Props) {
    const base = pathFor(organisation);
    const archive = view === 'archive';
    const [filters, setFilters] = useState(defaults);
    const visible = items.filter((item) =>
        (!filters.type || item.type_id === filters.type) &&
        (!filters.status || item.status === filters.status) &&
        (!filters.year || item.starts_on.startsWith(filters.year + '-')),
    );
    if (filters.order === 'name') visible.sort((a, b) => a.name.localeCompare(b.name, 'nl'));
    if (filters.order === 'oldest') visible.sort((a, b) => a.starts_on.localeCompare(b.starts_on));
    const title = archive ? 'Archief' : 'Projecten';
    const selection = [
        items.find((item) => item.type_id === filters.type)?.type_name,
        statuses[filters.status as Project['status']], filters.year,
        filters.order === 'name' ? 'Naam A–Z' : filters.order === 'oldest' ? 'Oudste eerst' : '',
    ].filter(Boolean).join(' · ');
    const create = permissions.manage && !archive && (
        <Button asChild><Link href={base + '/create'}>Project aanmaken</Link></Button>
    );

    return (
        <Screen organisation={organisation} title="Kompas"
            help="Kies Projecten, Archief of Soorten. Klik op een totaal om de lijst te beperken. Open een project voor de details.">
            <ProjectTasks base={base} view={view} />
            {items.length > 0 ? (
                <ModuleList items={visible} totalCount={items.length} label={title + ' · op deze pagina'}
                    controls={<ProjectFilters items={items} value={filters} onChange={setFilters} />}
                    panel={{ title, actions: create }}
                    filterKey={JSON.stringify(filters)} resetFilters={() => setFilters(defaults)}
                    search={{ placeholder: 'Zoek project', label: 'Zoek project, soort of plaats', text: (r) => [r.name, r.type_name, r.location, statuses[r.status]].join(' ') }}
                    all={{ name: 'Projecten', icon: CalendarDays }}
                    attention={{ name: archive ? 'Afgelast' : 'Gepland', icon: CalendarClock, matches: (r) => r.status === (archive ? 'cancelled' : 'planned') }}
                    ready={{ name: archive ? 'Afgerond' : 'Actief', icon: PlayCircle, matches: (r) => r.status === (archive ? 'finished' : 'active') }}
                    summary={selection}>
                    {(rows) => <ul className="divide-y">
                        {rows.map((item) => (
                            <li key={item.public_id}>
                                <Link href={base + '/' + item.public_id}
                                    className="flex min-h-16 min-w-0 items-center gap-2 rounded-lg p-3 hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring focus-visible:-outline-offset-2 sm:gap-4">
                                    <div className="grid min-w-0 flex-1 gap-1 sm:grid-cols-2 sm:items-center">
                                        <div>
                                            <h3 className="font-bold text-primary-text">{item.name}</h3>
                                            <p className="text-sm text-muted-foreground">{item.type_name}</p>
                                        </div>
                                        <div className="grid gap-1 text-sm">
                                            <span>{projectDate(item.starts_on)} – {projectDate(item.ends_on)}</span>
                                            {item.location && <span className="flex items-center gap-1 text-muted-foreground">
                                                <MapPin className="size-4 shrink-0" aria-hidden="true" />{item.location}
                                            </span>}
                                        </div>
                                    </div>
                                    <StatusPill tone={item.status === 'active' ? 'success' : item.status === 'planned' ? 'warning' : 'neutral'}>
                                        {statuses[item.status]}
                                    </StatusPill>
                                    <ChevronRight className="hidden size-5 shrink-0 text-primary-text sm:block" aria-hidden="true" />
                                </Link>
                            </li>
                        ))}
                    </ul>}
                </ModuleList>
            ) : (
                <ModulePanel title={title} actions={create}>
                    <p className="p-3 text-sm text-muted-foreground">
                        {archive ? 'Er zijn geen projecten in het archief.' : 'Er staan nog geen projecten op deze pagina.'}
                    </p>
                </ModulePanel>
            )}
            {(page > 1 || has_more) && (
                <nav aria-label="Projectpagina’s" className="flex flex-wrap gap-2">
                    {page > 1 && <Button variant="outline" asChild>
                        <Link href={base + '?view=' + view + '&page=' + (page - 1)}>Vorige reeks projecten</Link>
                    </Button>}
                    {has_more && <Button variant="outline" asChild>
                        <Link href={base + '?view=' + view + '&page=' + (page + 1)}>Volgende reeks projecten</Link>
                    </Button>}
                </nav>
            )}
        </Screen>
    );
}

export default function ProjectIndex(props: Props) {
    return <Projects key={JSON.stringify([props.organisation.id, props.view, props.page])} {...props} />;
}
ProjectIndex.layout = projectLayout;

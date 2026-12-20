import { Head, Link, router, useForm } from '@inertiajs/react';
import { ContextHelp, SectionHeading, StatusPill } from '@kampilo/ui';
import { Button } from '@kampilo/ui/components/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@kampilo/ui/components/dialog';
import { ModuleList, ModulePanel, ModuleTasks } from '@kampilo/ui/components/module-overview';
import { Archive, ChevronRight, FilePenLine, FilePlus2, NotebookPen, Plus, Search, SlidersHorizontal } from 'lucide-react';
import { useState } from 'react';
import { notesHelp } from './help';
import { recordDate, type NotesPermissions, type NotesRecord, type Organisation } from './types';

type Filters = { search: string; status: NotesRecord['status'] };
type Props = {
    organisation: Organisation;
    records: {
        data: NotesRecord[];
        links: { next: string | null; previous: string | null };
        meta: { per_page: number; has_more: boolean };
    };
    permissions: NotesPermissions;
    filters?: Filters;
};

const defaults = { from: '', until: '', order: 'created' };
type Selection = typeof defaults;
const orders = [
    ['created', 'Nieuwste eerst'],
    ['updated', 'Laatst gewijzigd'],
    ['title', 'Titel A–Z'],
    ['version', 'Hoogste versie eerst'],
];

// Compare calendar days in the same local time zone as the date in the list.
function localDay(value: string) {
    const date = new Date(value);
    return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
        .map((part) => String(part).padStart(2, '0')).join('-');
}

function NoteFilters({ value, onChange }: { value: Selection; onChange: (selection: Selection) => void }) {
    const [open, setOpen] = useState(false);
    const [draft, setDraft] = useState(value);
    const count = Number(!!value.from || !!value.until) + Number(value.order !== defaults.order);
    const input = 'min-h-11 w-full min-w-0 rounded-lg border border-input bg-card px-2 text-base font-normal';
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
            <DialogTitle>Notities filteren</DialogTitle>
            <DialogDescription>Filter en sorteer de notities op deze pagina. Beide datums tellen mee.</DialogDescription>
            <form className="grid min-w-0 grid-cols-1 gap-4 text-sm font-semibold" onSubmit={(event) => {
                event.preventDefault();
                onChange(draft);
                setOpen(false);
            }}>
                <label className="grid min-w-0 gap-1">
                    Gewijzigd vanaf
                    <input type="date" className={input} value={draft.from} max={draft.until || undefined}
                        onChange={(e) => setDraft({ ...draft, from: e.target.value })} />
                </label>
                <label className="grid min-w-0 gap-1">
                    Gewijzigd tot en met
                    <input type="date" className={input} value={draft.until} min={draft.from || undefined}
                        onChange={(e) => setDraft({ ...draft, until: e.target.value })} />
                </label>
                <label className="grid min-w-0 gap-1">
                    Sorteren
                    <select className={input} value={draft.order} onChange={(e) => setDraft({ ...draft, order: e.target.value })}>
                        {orders.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
                    </select>
                </label>
                <div className="flex flex-wrap justify-between gap-2">
                    <Button type="button" variant="ghost" onClick={() => setDraft(defaults)}>Herstellen</Button>
                    <Button type="submit">Toepassen</Button>
                </div>
            </form>
        </DialogContent>
    </Dialog>;
}

function Notes({ organisation, records, permissions, filters = { search: '', status: 'active' } }: Props) {
    const base = `/organisations/${organisation.id}/notes`;
    const archive = filters.status === 'archived';
    const title = archive ? 'Archief' : 'Notities';
    const search = useForm({ search: filters.search, status: filters.status });
    const [selection, setSelection] = useState(defaults);
    const pageUrl = (status: Filters['status'], cursor?: string) =>
        `${base}?${new URLSearchParams({ status, search: filters.search, ...(cursor ? { cursor } : {}) })}`;
    const showAll = () => {
        setSelection(defaults);
        search.setData('search', '');
        if (filters.search) router.visit(base + '?status=' + filters.status);
    };
    const filtered = records.data.filter((note) => {
        const day = localDay(note.updated_at);
        return (!selection.from || day >= selection.from) && (!selection.until || day <= selection.until);
    });
    if (selection.order === 'title') filtered.sort((a, b) => a.title.localeCompare(b.title, 'nl'));
    if (selection.order === 'updated') filtered.sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at));
    if (selection.order === 'version') filtered.sort((a, b) => b.version - a.version);
    const summary = [
        filters.search && 'Titel “' + filters.search + '”',
        selection.from && 'Vanaf ' + selection.from.split('-').reverse().join('/'),
        selection.until && 'Tot en met ' + selection.until.split('-').reverse().join('/'),
        selection.order !== defaults.order && orders.find(([key]) => key === selection.order)?.[1],
    ].filter(Boolean).join(' · ');
    const create = permissions.create && !archive && (
        <Button asChild><Link href={base + '/create'}><Plus aria-hidden="true" />Notitie toevoegen</Link></Button>
    );
    const controls = <>
        <form role="search" className="flex min-w-0 flex-1 items-center gap-1" onSubmit={(event) => {
            event.preventDefault();
            search.get(base, { preserveState: true, preserveScroll: true });
        }}>
            <input id="notes-search" type="search" className="min-h-11 min-w-0 flex-1 rounded-lg border border-input bg-card px-3 text-base sm:w-60 sm:flex-none sm:text-sm"
                aria-label="Zoek op titel" placeholder="Zoek titel" value={search.data.search}
                onChange={(event) => search.setData('search', event.target.value)}
                maxLength={120} aria-invalid={Boolean(search.errors.search)}
                aria-describedby={search.errors.search ? 'notes-search-error' : undefined} />
            <Button type="submit" className="size-11 shrink-0" variant="outline" aria-label="Zoeken"
                disabled={search.processing}><Search aria-hidden="true" /></Button>
        </form>
        {records.data.length > 0 && <NoteFilters value={selection} onChange={setSelection} />}
    </>;

    return <div className="mx-auto grid w-full min-w-0 max-w-5xl grid-cols-1 gap-3 p-3 sm:gap-4 sm:p-5 [overflow-wrap:anywhere] [html:has(&)]:[scrollbar-gutter:stable]">
        <Head title={`Memo · ${organisation.name}`} />
        <div className="flex items-start justify-between gap-2">
            <div><SectionHeading eyebrow={organisation.name} title="Memo" /><Link className="underline" href={base + '/knowledge'}>Kennisbank openen</Link></div>
            <ContextHelp compact topic={notesHelp.list} />
        </div>
        <ModuleTasks label="Memo" tasks={[
            { label: 'Actieve notities', icon: NotebookPen, active: !archive, select: () => router.visit(pageUrl('active')) },
            { label: 'Archief', icon: Archive, active: archive, select: () => router.visit(pageUrl('archived')) },
        ]} />
        {search.errors.search && <p id="notes-search-error" role="alert" className="text-sm text-destructive">{search.errors.search}</p>}
        {records.data.length > 0 ? (
            <ModuleList items={filtered} totalCount={records.data.length} label={title + ' · op deze pagina'}
                controls={controls} summary={summary} filterKey={JSON.stringify(selection)} resetFilters={showAll}
                panel={{ title, actions: create }}
                all={{ name: 'Notities', icon: NotebookPen }}
                attention={{ name: 'Eerste versie', icon: FilePlus2, matches: (note) => note.version === 1 }}
                ready={{ name: 'Herwerkt', icon: FilePenLine, matches: (note) => note.version > 1 }}>
                {(rows) => <ul className="divide-y">
                    {rows.map((note) => (
                        <li key={note.public_id}>
                            <Link href={base + '/' + note.public_id}
                                className="flex min-h-16 min-w-0 items-center gap-2 rounded-lg p-3 hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring focus-visible:-outline-offset-2 sm:gap-4">
                                <div className="grid min-w-0 flex-1 gap-1 sm:grid-cols-2 sm:items-center">
                                    <h3 className="font-bold text-primary-text">{note.title}</h3>
                                    <time dateTime={note.updated_at} className="text-sm text-muted-foreground">
                                        Gewijzigd {recordDate(note.updated_at)}
                                    </time>
                                </div>
                                <StatusPill tone={note.version === 1 ? 'warning' : 'success'}>Versie {note.version}</StatusPill>
                                <ChevronRight className="hidden size-5 shrink-0 text-primary-text sm:block" aria-hidden="true" />
                            </Link>
                        </li>
                    ))}
                </ul>}
            </ModuleList>
        ) : <>
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-medium text-muted-foreground">{title} · op deze pagina</p>
                <div className="flex min-w-0 items-center max-sm:w-full">{controls}</div>
            </div>
            <ModulePanel title={title} actions={create}>
                <div className="p-3 text-sm text-muted-foreground" role="status">
                    {filters.search ? <>
                        Geen notities gevonden voor “{filters.search}”.
                        <button className="ml-2 min-h-11 font-semibold text-primary-text underline" type="button" onClick={showAll}>Toon alles</button>
                    </> : archive ? 'Het archief is nog leeg.' : 'Er zijn nog geen actieve notities.'}
                </div>
            </ModulePanel>
        </>}
        {(records.links.previous || records.links.next) && (
            <nav aria-label="Notitiepagina’s" className="flex flex-wrap gap-2">
                {records.links.previous && <Button asChild variant="outline">
                    <Link href={pageUrl(filters.status, records.links.previous)}>Vorige reeks notities</Link>
                </Button>}
                {records.links.next && <Button asChild variant="outline">
                    <Link href={pageUrl(filters.status, records.links.next)}>Volgende reeks notities</Link>
                </Button>}
            </nav>
        )}
    </div>;
}

export default function NotesIndex(props: Props) {
    const { organisation, filters, records } = props;
    return <Notes key={JSON.stringify([organisation.id, filters?.status, filters?.search, records.links.previous, records.links.next])} {...props} />;
}

NotesIndex.layout = {
    breadcrumbs: [{ title: 'Organisaties', href: '/dashboard' }],
};

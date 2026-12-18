import { ModuleList } from '@kampilo/ui/components/module-overview';
import { NotebookPen as ListIcon, FilePlus2 as AttentionIcon, FilePenLine as ReadyIcon } from 'lucide-react';
import { notesHelp } from './help';
import { Head, Link, useForm } from '@inertiajs/react';
import {
    ContextHelp,
    EmptyState,
    SectionHeading,
    StatusPill,
} from '@kampilo/ui';
import { Button } from '@kampilo/ui/components/button';
import { Input } from '@kampilo/ui/components/input';
import { Label } from '@kampilo/ui/components/label';
import { Plus, Search } from 'lucide-react';
import {
    recordDate,
    type NotesPermissions,
    type NotesRecord,
    type Organisation,
} from './types';

type Filters = { search: string; status: 'active' | 'archived' };

export default function NotesIndex({
    organisation,
    records,
    permissions,
    filters = { search: '', status: 'active' },
}: {
    organisation: Organisation;
    records: {
        data: NotesRecord[];
        links: { next: string | null; previous: string | null };
        meta: { per_page: number; has_more: boolean };
    };
    permissions: NotesPermissions;
    filters?: Filters;
}) {
    const base = `/organisations/${organisation.id}/notes`;
    const search = useForm({ search: filters.search, status: filters.status });
    const pageUrl = (cursor: string) =>
        `${base}?${new URLSearchParams({ search: filters.search, status: filters.status, cursor }).toString()}`;

    return (
        <>
            <Head title={`Memo · ${organisation.name}`} />
            <div className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-4 p-3 sm:p-5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                    <SectionHeading eyebrow={organisation.name} title="Memo" />
                    <div className="flex flex-wrap items-center gap-2">
                        <ContextHelp compact topic={notesHelp.list} />
                        {permissions.create && (
                            <Button asChild>
                                <Link href={`${base}/create`}>
                                    <Plus className="size-4" aria-hidden="true" />
                                    Notitie toevoegen
                                </Link>
                            </Button>
                        )}
                    </div>
                </div>
                <form
                    className="rounded-xl border border-border bg-card p-3"
                    onSubmit={(event) => {
                        event.preventDefault();
                        search.get(base, {
                            preserveState: true,
                            preserveScroll: true,
                        });
                    }}
                >
                    <Label htmlFor="notes-search">Zoeken op titel</Label>
                    <div className="mt-1 flex items-center gap-2">
                        <Input
                            id="notes-search"
                            type="search"
                            value={search.data.search}
                            onChange={(event) =>
                                search.setData('search', event.target.value)
                            }
                            maxLength={120}
                            placeholder="Zoek een notitie"
                            aria-invalid={Boolean(search.errors.search)}
                            aria-describedby={
                                search.errors.search
                                    ? 'notes-search-error'
                                    : undefined
                            }
                        />
                        <Button
                            type="submit"
                            variant="outline"
                            disabled={search.processing}
                        >
                            <Search className="size-4" aria-hidden="true" />
                            <span className="sr-only sm:not-sr-only">{search.processing ? 'Zoeken…' : 'Zoeken'}</span>
                        </Button>
                    </div>
                    {search.errors.search && (
                        <p
                            id="notes-search-error"
                            role="alert"
                            className="mt-2 text-sm text-destructive"
                        >
                            {search.errors.search}
                        </p>
                    )}
                </form>
                <nav
                    aria-label="Notitiestatus filteren"
                    className="flex flex-wrap gap-2"
                >
                    <Button
                        variant={
                            filters.status === 'active' ? 'default' : 'outline'
                        }
                        asChild
                    >
                        <Link
                            href={`${base}?${new URLSearchParams({ status: 'active', search: filters.search }).toString()}`}
                            aria-current={
                                filters.status === 'active' ? 'page' : undefined
                            }
                        >
                            Actieve notities
                        </Link>
                    </Button>
                    <Button
                        variant={
                            filters.status === 'archived'
                                ? 'default'
                                : 'outline'
                        }
                        asChild
                    >
                        <Link
                            href={`${base}?${new URLSearchParams({ status: 'archived', search: filters.search }).toString()}`}
                            aria-current={
                                filters.status === 'archived'
                                    ? 'page'
                                    : undefined
                            }
                        >
                            Archief
                        </Link>
                    </Button>
                </nav>
                {records.data.length === 0 ? (
                    <EmptyState
                        title={
                            filters.search
                                ? 'Geen notities gevonden'
                                : filters.status === 'archived'
                                  ? 'Het archief is nog leeg'
                                  : 'Je eerste notitie begint hier'
                        }
                    >
                        <p>
                            {filters.search
                                ? 'Probeer een andere titel of maak je zoekopdracht korter.'
                                : filters.status === 'archived'
                                  ? 'Gearchiveerde notities blijven bewaard en zijn hier afzonderlijk zichtbaar.'
                                  : 'Memo maakt de samenwerking tussen de organisatie, rechten en meldingen zichtbaar.'}
                        </p>
                        {!filters.search &&
                            filters.status === 'active' &&
                            permissions.create && (
                                <Button asChild className="mt-4">
                                    <Link href={`${base}/create`}>
                                        Notitie toevoegen
                                    </Link>
                                </Button>
                            )}
                    </EmptyState>
                ) : (
                    <ModuleList key={JSON.stringify([filters.status, filters.search, records.links.previous])} items={records.data}
                        label="Memo · op deze pagina"
                        all={{ name: 'Notities', icon: ListIcon }}
                        attention={{ name: 'Eerste versie', icon: AttentionIcon, matches: (r) => r.version === 1 }}
                        ready={{ name: 'Herwerkt', icon: ReadyIcon, matches: (r) => r.version > 1 }}>
                        {(pageRows) => (
                            <section
                                aria-label="Notities"
                                className="overflow-hidden rounded-xl border border-border bg-card"
                            >
                                <div
                                    className="hidden grid-cols-[minmax(0,1fr)_7rem_11rem_4rem] gap-4 border-b border-border bg-muted px-6 py-3 text-xs font-semibold text-muted-foreground md:grid"
                                    aria-hidden="true"
                                >
                                    <span>Titel</span>
                                    <span>Status</span>
                                    <span>Laatst gewijzigd</span>
                                    <span>Versie</span>
                                </div>
                                <ul className="divide-y divide-border">
                                    {pageRows.map((record) => (
                                        <li
                                            key={record.public_id}
                                            className="grid min-w-0 gap-3 px-4 py-4 md:grid-cols-[minmax(0,1fr)_7rem_11rem_4rem] md:items-center md:gap-4 md:px-6"
                                        >
                                            <Link
                                                href={`${base}/${record.public_id}`}
                                                className="min-w-0 rounded-sm font-semibold text-primary-text underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
                                            >
                                                <span className="break-words">
                                                    {record.title}
                                                </span>
                                            </Link>
                                            <div>
                                                <StatusPill>
                                                    {record.status === 'active'
                                                        ? 'Actief'
                                                        : 'Gearchiveerd'}
                                                </StatusPill>
                                            </div>
                                            <time
                                                dateTime={record.updated_at}
                                                className="text-sm text-muted-foreground"
                                            >
                                                <span className="md:hidden">
                                                    Gewijzigd:{' '}
                                                </span>
                                                {recordDate(record.updated_at)}
                                            </time>
                                            <p className="text-sm text-muted-foreground">
                                                <span className="md:hidden">
                                                    Versie{' '}
                                                </span>
                                                {record.version}
                                            </p>
                                        </li>
                                    ))}
                                </ul>
                            </section>
                        )}
                    </ModuleList>
                )}
                {(records.links.next || records.links.previous) && (
                    <nav
                        aria-label="Recordpagina’s"
                        className="flex flex-wrap gap-2"
                    >
                        {records.links.previous && (
                            <Button asChild variant="outline">
                                <Link href={pageUrl(records.links.previous)}>
                                    Vorige notities
                                </Link>
                            </Button>
                        )}
                        {records.links.next && (
                            <Button asChild variant="outline">
                                <Link href={pageUrl(records.links.next)}>
                                    Volgende notities
                                </Link>
                            </Button>
                        )}
                    </nav>
                )}
            </div>
        </>
    );
}

NotesIndex.layout = {
    breadcrumbs: [{ title: 'Organisaties', href: '/dashboard' }],
};

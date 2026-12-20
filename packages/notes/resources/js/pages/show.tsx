import { notesHelp } from './help';
import { Head, Link, useForm } from '@inertiajs/react';
import {
    ContextHelp,
    RichTextViewer,
    SectionHeading,
    StatusPill,
} from '@kampilo/ui';
import { Button } from '@kampilo/ui/components/button';
import { ModulePanel } from '@kampilo/ui/components/module-overview';
import {
    Dialog,
    DialogClose,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
    DialogTrigger,
} from '@kampilo/ui/components/dialog';
import { Archive, ArrowLeft, Info, Pencil } from 'lucide-react';
import { useState } from 'react';
import {
    recordDate,
    type NotesPermissions,
    type NotesRecord,
    type Organisation,
} from './types';

export default function NotesShow({
    organisation,
    record,
    permissions,
}: {
    organisation: Organisation;
    record: NotesRecord;
    permissions: NotesPermissions;
}) {
    const base = `/organisations/${organisation.id}/notes`;
    const archive = useForm({ version: record.version });
    const [confirmOpen, setConfirmOpen] = useState(false);
    const archived = record.status === 'archived';
    const readable = permissions.note_read && ('internal_note' in record || 'internal_note_rich_text' in record);
    const actions = <>
        <Dialog>
            <DialogTrigger asChild>
                <Button variant="outline" className="min-h-11"><Info aria-hidden="true" />Gegevens</Button>
            </DialogTrigger>
            <DialogContent className="max-h-[85dvh] grid-cols-1 overflow-y-auto [overflow-wrap:anywhere]">
                <DialogTitle>Notitiegegevens</DialogTitle>
                <DialogDescription>{record.title}</DialogDescription>
                <dl className="grid min-w-0 gap-4 text-sm sm:grid-cols-2 [&_dt]:text-muted-foreground [&_dd]:font-medium">
                    <div><dt>Organisatie</dt><dd>{organisation.name}</dd></div>
                    <div><dt>Versie</dt><dd>{record.version}</dd></div>
                    <div><dt>Aangemaakt</dt><dd><time dateTime={record.created_at}>{recordDate(record.created_at)}</time></dd></div>
                    <div><dt>Laatst gewijzigd</dt><dd><time dateTime={record.updated_at}>{recordDate(record.updated_at)}</time></dd></div>
                    <div className="sm:col-span-2"><dt>Notitie-ID</dt><dd className="font-mono text-xs">{record.public_id}</dd></div>
                </dl>
            </DialogContent>
        </Dialog>
        {permissions.update && !archived && <Button asChild className="min-h-11">
            <Link href={`${base}/${record.public_id}/edit`}><Pencil aria-hidden="true" />Bewerken</Link>
        </Button>}
    </>;

    return (
        <>
            <Head title={`${record.title} · Memo`} />
            <div className="mx-auto grid w-full min-w-0 max-w-5xl grid-cols-1 gap-3 p-3 sm:gap-4 sm:p-5 [overflow-wrap:anywhere] [html:has(&)]:[scrollbar-gutter:stable]">
                <div className="flex flex-wrap items-start justify-between gap-2">
                    <SectionHeading eyebrow={organisation.name} title="Memo" />
                    <div className="flex max-w-full flex-wrap items-center gap-2">
                        <Button variant="outline" asChild>
                            <Link href={archived ? base + '?status=archived' : base}>
                                <ArrowLeft aria-hidden="true" />{archived ? 'Archief' : 'Notities'}
                            </Link>
                        </Button>
                        <ContextHelp compact topic={notesHelp.detail} />
                    </div>
                </div>
                <ModulePanel title={record.title} actions={actions}>
                    <div className="grid min-w-0 grid-cols-1 gap-4 p-3 sm:p-5">
                        <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                            <StatusPill tone={archived ? 'neutral' : 'success'}>{archived ? 'Gearchiveerd' : 'Actief'}</StatusPill>
                            <span>Versie {record.version}</span>
                            <time dateTime={record.updated_at}>Gewijzigd {recordDate(record.updated_at)}</time>
                        </div>
                        {readable && <div className="min-w-0 space-y-2">
                            <h3 className="text-sm font-semibold">Interne notitie</h3>
                            {permissions.create && <Link className="underline" href={base + '/knowledge?source=' + record.public_id + '&sourceVersion=' + record.version}>Overnemen als artikelconcept…</Link>}
                            {record.internal_note_rich_text ? (
                                <RichTextViewer content={record.internal_note_rich_text} profile="standard"
                                    className="min-w-0 overflow-x-auto leading-relaxed" />
                            ) : (
                                <p className="leading-relaxed whitespace-pre-wrap">
                                    {record.internal_note || 'Geen interne notitie toegevoegd.'}
                                </p>
                            )}
                        </div>}
                        {archived && <p className="text-sm text-muted-foreground">
                            Deze notitie staat in het archief en kan niet meer worden bewerkt.
                        </p>}
                    </div>
                    {permissions.archive && !archived && (
                        <div className="flex flex-wrap items-center justify-end gap-3 p-3">
                            <Dialog
                                open={confirmOpen}
                                onOpenChange={setConfirmOpen}
                            >
                                <DialogTrigger asChild>
                                    <Button variant="outline" className="min-h-11">
                                        <Archive
                                            className="size-4"
                                            aria-hidden="true"
                                        />
                                        Archiveren
                                    </Button>
                                </DialogTrigger>
                                <DialogContent className="max-h-[85dvh] grid-cols-1 overflow-y-auto [overflow-wrap:anywhere]">
                                    <DialogHeader>
                                        <DialogTitle>
                                            Deze notitie archiveren?
                                        </DialogTitle>
                                        <DialogDescription>
                                            “{record.title}” wordt verplaatst naar
                                            het archief van {organisation.name}.
                                            Je kunt de notitie daarna alleen nog bekijken.
                                        </DialogDescription>
                                    </DialogHeader>
                                    <form
                                        onSubmit={(event) => {
                                            event.preventDefault();
                                            archive.delete(
                                                `${base}/${record.public_id}`,
                                                {
                                                    preserveScroll: true,
                                                    onSuccess: () =>
                                                        setConfirmOpen(false),
                                                },
                                            );
                                        }}
                                    >
                                        <input
                                            type="hidden"
                                            name="version"
                                            value={archive.data.version}
                                        />
                                        {archive.errors.version && (
                                            <p
                                                role="alert"
                                                className="mb-4 text-sm text-destructive"
                                            >
                                                {archive.errors.version}
                                            </p>
                                        )}
                                        <DialogFooter>
                                            <DialogClose asChild>
                                                <Button
                                                    type="button"
                                                    variant="outline"
                                                    disabled={archive.processing}
                                                >
                                                    Annuleren
                                                </Button>
                                            </DialogClose>
                                            <Button
                                                type="submit"
                                                variant="destructive"
                                                disabled={archive.processing}
                                            >
                                                {archive.processing
                                                    ? 'Archiveren…'
                                                    : 'Ja, archiveren'}
                                            </Button>
                                        </DialogFooter>
                                    </form>
                                </DialogContent>
                            </Dialog>
                            {archive.errors.version && (
                                <p
                                    role="alert"
                                    className="text-sm text-destructive"
                                >
                                    {archive.errors.version}{' '}
                                    <Link
                                        href={`${base}/${record.public_id}`}
                                        className="underline underline-offset-4"
                                    >
                                        Actuele versie ophalen
                                    </Link>
                                </p>
                            )}
                        </div>
                    )}
                </ModulePanel>
            </div>
        </>
    );
}

NotesShow.layout = {
    breadcrumbs: [{ title: 'Organisaties', href: '/dashboard' }],
};

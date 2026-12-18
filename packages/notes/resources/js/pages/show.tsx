import { notesHelp } from './help';
import { Head, Link, useForm } from '@inertiajs/react';
import {
    ContextHelp,
    RichTextViewer,
    SectionHeading,
    StatusPill,
} from '@kampilo/ui';
import { Button } from '@kampilo/ui/components/button';
import {
    Card,
    CardContent,
    CardHeader,
    CardTitle,
} from '@kampilo/ui/components/card';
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
import { Archive, ArrowLeft, Pencil } from 'lucide-react';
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

    return (
        <>
            <Head title={`${record.title} · Memo`} />
            <div className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-4 p-3 sm:p-5">
                <div className="flex justify-end">
                    <ContextHelp compact topic={notesHelp.detail} />
                </div>
                <div>
                    <Button variant="ghost" asChild>
                        <Link href={base}>
                            <ArrowLeft className="size-4" aria-hidden="true" />
                            Alle records
                        </Link>
                    </Button>
                </div>
                <div className="flex flex-wrap items-start justify-between gap-4">
                    <SectionHeading
                        eyebrow={`Memo · ${organisation.name}`}
                        title={record.title}
                    >
                        <StatusPill>
                            {record.status === 'active'
                                ? 'Actief'
                                : 'Gearchiveerd'}
                        </StatusPill>
                    </SectionHeading>
                    {permissions.update && record.status === 'active' && (
                        <Button asChild>
                            <Link href={`${base}/${record.public_id}/edit`}>
                                <Pencil className="size-4" aria-hidden="true" />
                                Bewerken
                            </Link>
                        </Button>
                    )}
                </div>
                <Card>
                    <CardHeader>
                        <CardTitle>Recordgegevens</CardTitle>
                    </CardHeader>
                    <CardContent>
                        <dl className="grid gap-5 text-sm sm:grid-cols-2">
                            <div>
                                <dt className="text-muted-foreground">
                                    Organisatie
                                </dt>
                                <dd className="mt-1 font-medium break-words">
                                    {organisation.name}
                                </dd>
                            </div>
                            <div>
                                <dt className="text-muted-foreground">
                                    Recordversie
                                </dt>
                                <dd className="mt-1 font-medium">
                                    {record.version}
                                </dd>
                            </div>
                            <div>
                                <dt className="text-muted-foreground">
                                    Aangemaakt
                                </dt>
                                <dd className="mt-1">
                                    <time dateTime={record.created_at}>
                                        {recordDate(record.created_at)}
                                    </time>
                                </dd>
                            </div>
                            <div>
                                <dt className="text-muted-foreground">
                                    Laatst gewijzigd
                                </dt>
                                <dd className="mt-1">
                                    <time dateTime={record.updated_at}>
                                        {recordDate(record.updated_at)}
                                    </time>
                                </dd>
                            </div>
                            <div className="sm:col-span-2">
                                <dt className="text-muted-foreground">
                                    Publiek record-ID
                                </dt>
                                <dd className="mt-1 font-mono text-xs break-all">
                                    {record.public_id}
                                </dd>
                            </div>
                        </dl>
                    </CardContent>
                </Card>
                {permissions.note_read &&
                    ('internal_note' in record ||
                        'internal_note_rich_text' in record) && (
                        <Card>
                            <CardHeader>
                                <CardTitle>
                                    Interne notitie · test met tekstopmaak
                                </CardTitle>
                            </CardHeader>
                            <CardContent>
                                {record.internal_note_rich_text ? (
                                    <RichTextViewer
                                        content={record.internal_note_rich_text}
                                        profile="standard"
                                        className="text-sm leading-relaxed"
                                    />
                                ) : (
                                    <p className="text-sm leading-relaxed break-words whitespace-pre-wrap">
                                        {record.internal_note ||
                                            'Geen interne notitie toegevoegd.'}
                                    </p>
                                )}
                            </CardContent>
                        </Card>
                    )}
                {record.status === 'archived' && (
                    <p className="text-sm leading-relaxed text-muted-foreground">
                        Dit record is gearchiveerd. Het blijft bewaard en kan
                        niet meer via de gewone bewerkactie worden gewijzigd.
                    </p>
                )}
                {permissions.archive && record.status === 'active' && (
                    <section className="rounded-xl border border-border bg-card p-4 sm:p-6">
                        <h2 className="font-semibold">Record archiveren</h2>
                        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                            Het record verdwijnt uit de actieve lijst. De
                            gegevens blijven bewaard in het archief.
                        </p>
                        <Dialog
                            open={confirmOpen}
                            onOpenChange={setConfirmOpen}
                        >
                            <DialogTrigger asChild>
                                <Button variant="outline" className="mt-4">
                                    <Archive
                                        className="size-4"
                                        aria-hidden="true"
                                    />
                                    Archiveren
                                </Button>
                            </DialogTrigger>
                            <DialogContent>
                                <DialogHeader>
                                    <DialogTitle>
                                        Dit record archiveren?
                                    </DialogTitle>
                                    <DialogDescription>
                                        “{record.title}” wordt verplaatst naar
                                        het archief van {organisation.name}.
                                        Deze actie wist geen gegevens.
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
                                className="mt-3 text-sm text-destructive"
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
                    </section>
                )}
            </div>
        </>
    );
}

NotesShow.layout = {
    breadcrumbs: [{ title: 'Organisaties', href: '/dashboard' }],
};

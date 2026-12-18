import { notesHelp } from './help';
import { Head, Link, router, useForm } from '@inertiajs/react';
import {
    ContextHelp,
    RichTextViewer,
    SectionHeading,
    emptyRichText,
    plainTextToRichText,
    richTextToPlainText,
} from '@kampilo/ui';
import { Button } from '@kampilo/ui/components/button';
import { Card, CardContent } from '@kampilo/ui/components/card';
import { Input } from '@kampilo/ui/components/input';
import { Label } from '@kampilo/ui/components/label';
import { MultilineField } from '@kampilo/ui/components/multiline-field';
import { ArrowLeft } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { NotesPermissions, NotesRecord, Organisation } from './types';

type FormProps = {
    organisation: Organisation;
    mode: 'create' | 'edit';
    record: NotesRecord | null;
    permissions: NotesPermissions;
};

function RecordForm({ organisation, mode, record, permissions }: FormProps) {
    const base = `/organisations/${organisation.id}/notes`;
    const editing = mode === 'edit' && record !== null;
    const [createKey] = useState(() => crypto.randomUUID());
    const submitting = useRef(false);
    const [noteTouched, setNoteTouched] = useState(false);
    const [noteValid, setNoteValid] = useState(true);
    const form = useForm({
        title: record?.title ?? '',
        internal_note_rich_text: permissions.note_read
            ? (record?.internal_note_rich_text ??
              plainTextToRichText(record?.internal_note ?? ''))
            : emptyRichText(),
        version: record?.version ?? 1,
        idempotency_key: createKey,
    });
    let noteLengthError: string | undefined;
    try {
        if (
            Array.from(richTextToPlainText(form.data.internal_note_rich_text))
                .length > 4000
        )
            noteLengthError =
                'De interne notitie mag maximaal 4000 tekens bevatten, inclusief regeleinden.';
    } catch {
        noteLengthError = 'De notitie kan niet veilig worden opgeslagen.';
    }
    const noteErrors = form.errors as Partial<
        Record<'internal_note_rich_text' | 'internal_note', string>
    >;
    const noteError =
        noteErrors.internal_note_rich_text ||
        noteErrors.internal_note ||
        noteLengthError;
    const noteCanSave =
        !permissions.note_write || (noteValid && !noteLengthError);

    useEffect(() => {
        const beforeUnload = (event: BeforeUnloadEvent) => {
            if (form.isDirty && !submitting.current) event.preventDefault();
        };
        window.addEventListener('beforeunload', beforeUnload);
        const stop = router.on('before', (event) => {
            if (
                form.isDirty &&
                !submitting.current &&
                !window.confirm(
                    'Je wijzigingen zijn nog niet opgeslagen. Deze pagina verlaten?',
                )
            )
                event.preventDefault();
        });
        return () => {
            window.removeEventListener('beforeunload', beforeUnload);
            stop();
        };
    }, [form.isDirty]);

    const submit = () => {
        if (!noteCanSave) return;
        submitting.current = true;
        form.transform((data) => ({
            title: data.title,
            ...(permissions.note_write && (!editing || noteTouched)
                ? { internal_note_rich_text: data.internal_note_rich_text }
                : {}),
            ...(editing
                ? { version: data.version }
                : { idempotency_key: data.idempotency_key }),
        }));
        const options = {
            preserveScroll: true,
            onFinish: () => {
                submitting.current = false;
            },
        };
        if (editing) form.patch(`${base}/${record.public_id}`, options);
        else form.post(base, options);
    };

    return (
        <>
            <Head
                title={`${editing ? 'Notitie bewerken' : 'Notitie toevoegen'} · Memo`}
            />
            <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-4 p-3 sm:p-5">
                <div className="flex justify-end">
                    <ContextHelp
                        compact
                        topic={editing ? notesHelp.edit : notesHelp.create}
                    />
                </div>
                <div>
                    <Button variant="ghost" asChild>
                        <Link
                            href={
                                editing ? `${base}/${record.public_id}` : base
                            }
                        >
                            <ArrowLeft className="size-4" aria-hidden="true" />
                            Terug naar {editing ? 'record' : 'records'}
                        </Link>
                    </Button>
                </div>
                <SectionHeading
                    eyebrow={`Memo · ${organisation.name}`}
                    title={editing ? 'Notitie bewerken' : 'Notitie toevoegen'}
                >
                    Dit formulier hoort bij {organisation.name}. Een andere
                    organisatie in een ander tabblad verandert dit doel niet.
                </SectionHeading>
                <Card>
                    <CardContent className="pt-6">
                        <form
                            className="space-y-6"
                            onSubmit={(event) => {
                                event.preventDefault();
                                submit();
                            }}
                        >
                            {editing ? (
                                <input
                                    type="hidden"
                                    name="version"
                                    value={form.data.version}
                                />
                            ) : (
                                <input
                                    type="hidden"
                                    name="idempotency_key"
                                    value={form.data.idempotency_key}
                                />
                            )}
                            {(form.errors.version ||
                                form.errors.idempotency_key) && (
                                <div
                                    role="alert"
                                    className="rounded-lg border border-destructive/40 p-4 text-sm leading-relaxed"
                                >
                                    <p className="font-semibold">
                                        Het record is niet opgeslagen
                                    </p>
                                    <p className="mt-2">
                                        {form.errors.version ||
                                            form.errors.idempotency_key}
                                    </p>
                                    {editing && (
                                        <p className="mt-2">
                                            <Link
                                                href={`${base}/${record.public_id}/edit`}
                                                className="font-medium text-primary-text underline underline-offset-4"
                                            >
                                                Actuele versie ophalen
                                            </Link>
                                            . Kopieer eerst de invoer die je
                                            wilt bewaren.
                                        </p>
                                    )}
                                </div>
                            )}
                            <div className="space-y-2">
                                <Label htmlFor="notes-title">Titel</Label>
                                <Input
                                    id="notes-title"
                                    name="title"
                                    value={form.data.title}
                                    onChange={(event) =>
                                        form.setData(
                                            'title',
                                            event.target.value,
                                        )
                                    }
                                    required
                                    maxLength={160}
                                    autoFocus
                                    aria-invalid={Boolean(form.errors.title)}
                                    aria-describedby={
                                        form.errors.title
                                            ? 'notes-title-error'
                                            : 'notes-title-help'
                                    }
                                />
                                <p
                                    id="notes-title-help"
                                    className="text-sm text-muted-foreground"
                                >
                                    Kies een korte, herkenbare titel voor dit
                                    record.
                                </p>
                                {form.errors.title && (
                                    <p
                                        id="notes-title-error"
                                        role="alert"
                                        className="text-sm text-destructive"
                                    >
                                        {form.errors.title}
                                    </p>
                                )}
                            </div>
                            {permissions.note_write && (
                                <div className="space-y-2">
                                    <MultilineField
                                        key={`${organisation.id}:${record?.public_id ?? 'create'}:note`}
                                        richText="standard"
                                        id="notes-note"
                                        name="internal_note_rich_text"
                                        label="Interne notitie · test met tekstopmaak (optioneel)"
                                        value={
                                            form.data.internal_note_rich_text
                                        }
                                        onChange={(value) => {
                                            setNoteTouched(true);
                                            form.setData(
                                                'internal_note_rich_text',
                                                value,
                                            );
                                        }}
                                        onValidityChange={setNoteValid}
                                        disabled={form.processing}
                                        error={noteError}
                                        description={`Test met tekstopmaak: titels, lijsten, citaten en tabellen. Maximaal 4000 tekens, inclusief regeleinden. ${permissions.note_read ? 'Alleen zichtbaar voor mensen met het afzonderlijke leesrecht. Bestaande tekst behoudt zijn opslagvorm totdat je deze notitie wijzigt en opslaat.' : 'Je kunt nieuwe inhoud invoeren; bestaande inhoud is niet zichtbaar. Ongewijzigd laten bewaart een bestaande notitie.'}`}
                                    />
                                </div>
                            )}
                            {!permissions.note_write &&
                                permissions.note_read &&
                                record &&
                                ('internal_note' in record ||
                                    'internal_note_rich_text' in record) && (
                                    <div className="space-y-2">
                                        <h2 className="text-sm font-medium">
                                            Interne notitie · alleen lezen
                                        </h2>
                                        {record.internal_note_rich_text ? (
                                            <RichTextViewer
                                                content={
                                                    record.internal_note_rich_text
                                                }
                                                profile="standard"
                                                className="rounded-lg border border-border bg-muted p-4 text-sm"
                                            />
                                        ) : (
                                            <p className="rounded-lg border border-border bg-muted p-4 text-sm break-words whitespace-pre-wrap">
                                                {record.internal_note ||
                                                    'Geen interne notitie toegevoegd.'}
                                            </p>
                                        )}
                                    </div>
                                )}
                            <div className="flex flex-wrap items-center gap-3 border-t border-border pt-5">
                                <Button
                                    type="submit"
                                    disabled={form.processing || !noteCanSave}
                                >
                                    {form.processing
                                        ? 'Opslaan…'
                                        : editing
                                          ? 'Wijzigingen opslaan'
                                          : 'Record aanmaken'}
                                </Button>
                                <Button variant="outline" asChild>
                                    <Link
                                        href={
                                            editing
                                                ? `${base}/${record.public_id}`
                                                : base
                                        }
                                    >
                                        Annuleren
                                    </Link>
                                </Button>
                            </div>
                        </form>
                    </CardContent>
                </Card>
            </div>
        </>
    );
}

export default function NotesForm(props: FormProps) {
    return (
        <RecordForm
            key={`${props.organisation.id}:${props.record?.public_id ?? 'create'}:${props.permissions.note_read ? 'read' : 'blind'}`}
            {...props}
        />
    );
}

NotesForm.layout = {
    breadcrumbs: [{ title: 'Organisaties', href: '/dashboard' }],
};

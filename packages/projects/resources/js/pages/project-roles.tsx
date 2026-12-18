import { ModuleList, ModulePages } from '@kampilo/ui/components/module-overview';
import { UsersRound as ListIcon, KeyRound as AttentionIcon, UserCheck as ReadyIcon } from 'lucide-react';
import { Link, useForm } from '@inertiajs/react';
import { FieldError, StatusPill } from '@kampilo/ui';
import { Button } from '@kampilo/ui/components/button';
import { Card, CardContent } from '@kampilo/ui/components/card';
import { Field, projectLayout, Screen, type ScreenProps } from './shared';

type Kind = 'user' | 'group';
type Subject = { id: string; kind: Kind; label: string };
type Project = { id: string; name: string };
type Page<T> = { items: T[]; next: string | null };
type Role = { label: string; actions: Record<string, string> };
type Assignment = {
    id: string;
    kind: Kind;
    subjectId: string;
    subjectLabel: string;
    roleLabel: string;
    roleKey: string;
    enabled: boolean;
    centralAccess: boolean;
};
type Configuration = {
    project: Project;
    roleOptions: Record<string, Role>;
    assignments: Assignment[];
    next: string | null;
};
type Selection = {
    subject: Subject;
    role: string | null;
    version: number;
    eligible: boolean;
};
type Verification = {
    input: Pick<Selection, 'role' | 'version'>;
    verified: boolean;
};
type Props = {
    organisation: ScreenProps['organisation'];
    app: { slug: string; name: string };
    kind: Kind;
    projects?: Page<Project>;
    configuration: Configuration | null;
    candidates: Page<Subject> | null;
    selected: Selection | null;
    rolesUrl: string | null;
    projectRoleMfa?: Verification | null;
};

function RoleForm({
    selected,
    roles,
    path,
    verification,
}: {
    selected: Selection;
    roles: Record<string, Role>;
    path: string;
    verification: Verification | null;
}) {
    const form = useForm({
        kind: selected.subject.kind,
        subject: selected.subject.id,
        ...(verification?.input ?? {
            role: selected.role,
            version: selected.version,
        }),
    });
    const details = form.data.role ? roles[form.data.role] : undefined;
    const unavailable =
        form.data.role !== null && (!details || !selected.eligible);
    return (
        <form
            className="space-y-4 rounded-xl border p-4"
            onSubmit={(event) => {
                event.preventDefault();
                form.put(path, { preserveScroll: true });
            }}
        >
            <h2 className="font-semibold">{selected.subject.label}</h2>
            {verification && (
                <p role="status" className="text-sm text-muted-foreground">
                    {verification.verified
                        ? 'Je keuze is hersteld. Sla de toewijzing op om ze door te voeren.'
                        : 'Je keuze is hersteld. Sla opnieuw op om je MFA te bevestigen.'}
                </p>
            )}
            <Field label="Projectrol" error={form.errors.role}>
                {(props) => (
                    <select
                        {...props}
                        className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-ring"
                        value={form.data.role ?? ''}
                        onChange={(event) =>
                            form.setData('role', event.target.value || null)
                        }
                    >
                        <option value="">Geen projectrol</option>
                        {unavailable && (
                            <option value={form.data.role ?? ''} disabled>
                                Deze rol kan je niet toewijzen
                            </option>
                        )}
                        {selected.eligible &&
                            Object.entries(roles).map(([key, role]) => (
                                <option key={key} value={key}>
                                    {role.label}
                                </option>
                            ))}
                    </select>
                )}
            </Field>
            {details && (
                <ul className="list-disc space-y-1 pl-5 text-sm">
                    {Object.entries(details.actions).map(([key, label]) => (
                        <li key={key}>{label}</li>
                    ))}
                </ul>
            )}
            {!selected.eligible && (
                <p className="text-sm text-muted-foreground">
                    De centrale app-toegang is ingetrokken. Je kunt de bestaande
                    projectrol verwijderen.
                </p>
            )}
            <FieldError message={form.errors.version ?? form.errors.subject} />
            <Button
                disabled={
                    unavailable ||
                    form.processing ||
                    (!form.isDirty && !verification)
                }
            >
                Rol opslaan
            </Button>
        </form>
    );
}

export default function AppProjectRoles({
    organisation,
    app,
    kind,
    projects,
    configuration,
    candidates,
    selected,
    rolesUrl,
    projectRoleMfa = null,
}: Props) {
    const base = `/organisations/${organisation.id}/${app.slug}/configuration/project-roles`;
    const href = configuration ? `${base}/${configuration.project.id}` : base;
    function subjectUrl(subjectKind: Kind, subjectId?: string) {
        const query = new URLSearchParams({ kind: subjectKind });
        if (subjectId) query.set('subject', subjectId);
        return `${href}?${query}`;
    }
    return (
        <Screen
            organisation={organisation}
            title={`${app.name} · Rol toewijzen`}
            help="Kies een project en een centraal toegelaten gebruiker of groep. Bekijk de acties van de rol voor je opslaat."
        >
            {rolesUrl && (
                <Button
                    asChild
                    variant="outline"
                    className="justify-self-start"
                >
                    <Link href={rolesUrl}>Rollen beheren</Link>
                </Button>
            )}
            {configuration === null ? (
                <Card>
                    <CardContent className="space-y-3">
                        <h2 className="font-semibold">Kies een project</h2>
                        {projects?.items.length ? (
                            <ModulePages label="Projecten" items={projects.items} size={6} key={projects.next}>
                                {(pageRows) => (
                                    <ul className="divide-y">
                                        {pageRows.map((project) => (
                                            <li key={project.id} className="py-2">
                                                <Link
                                                    href={`${base}/${project.id}`}
                                                    className="font-medium text-primary underline-offset-4 hover:underline"
                                                >
                                                    {project.name}
                                                </Link>
                                            </li>
                                        ))}
                                    </ul>
                                )}
                            </ModulePages>
                        ) : (
                            <p>
                                Er zijn geen projecten waarvoor je rollen kunt
                                toewijzen.
                            </p>
                        )}
                        {projects?.next && (
                            <Button variant="outline" asChild>
                                <Link href={`${base}?after=${projects.next}`}>
                                    Volgende projecten
                                </Link>
                            </Button>
                        )}
                    </CardContent>
                </Card>
            ) : (
                <>
                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <h2 className="text-lg font-semibold">
                            {configuration.project.name}
                        </h2>
                        <Button variant="outline" asChild>
                            <Link href={base}>Ander project</Link>
                        </Button>
                    </div>
                    <Card>
                        <CardContent className="space-y-4">
                            <nav
                                aria-label="Kies gebruiker of groep"
                                className="flex flex-wrap gap-2"
                            >
                                <Button
                                    variant={
                                        kind === 'user'
                                            ? 'secondary'
                                            : 'outline'
                                    }
                                    asChild
                                >
                                    <Link
                                        href={subjectUrl('user')}
                                        aria-current={
                                            kind === 'user' ? 'page' : undefined
                                        }
                                    >
                                        Gebruikers
                                    </Link>
                                </Button>
                                <Button
                                    variant={
                                        kind === 'group'
                                            ? 'secondary'
                                            : 'outline'
                                    }
                                    asChild
                                >
                                    <Link
                                        href={subjectUrl('group')}
                                        aria-current={
                                            kind === 'group'
                                                ? 'page'
                                                : undefined
                                        }
                                    >
                                        Groepen
                                    </Link>
                                </Button>
                            </nav>
                            {candidates?.items.length ? (
                                <ModulePages label="Kandidaten" items={candidates.items} size={6} key={JSON.stringify([kind, candidates.next])}>
                                    {(pageRows) => (
                                        <ul className="flex flex-wrap gap-2">
                                            {pageRows.map((item) => (
                                                <li key={item.id}>
                                                    <Button
                                                        variant={
                                                            selected?.subject.id ===
                                                            item.id
                                                                ? 'secondary'
                                                                : 'ghost'
                                                        }
                                                        asChild
                                                    >
                                                        <Link
                                                            href={subjectUrl(
                                                                item.kind,
                                                                item.id,
                                                            )}
                                                            aria-current={
                                                                selected?.subject.id ===
                                                                item.id
                                                                    ? 'page'
                                                                    : undefined
                                                            }
                                                        >
                                                            {item.label}
                                                        </Link>
                                                    </Button>
                                                </li>
                                            ))}
                                        </ul>
                                    )}
                                </ModulePages>
                            ) : (
                                <p>
                                    Op deze pagina staan geen centraal
                                    toegelaten kandidaten.
                                </p>
                            )}
                            {candidates?.next && (
                                <Button variant="outline" asChild>
                                    <Link
                                        href={`${href}?kind=${kind}&subjectsAfter=${candidates.next}`}
                                    >
                                        Volgende kandidaten
                                    </Link>
                                </Button>
                            )}
                            {selected && (
                                <RoleForm
                                    key={`${configuration.project.id}:${selected.subject.id}:${selected.version}`}
                                    selected={selected}
                                    roles={configuration.roleOptions}
                                    path={href}
                                    verification={projectRoleMfa}
                                />
                            )}
                        </CardContent>
                    </Card>
                    <Card>
                        <CardContent className="space-y-4">
                            <h2 className="font-semibold">Toekenningen</h2>
                            {configuration.assignments.length ? (
                                <ModuleList key={JSON.stringify([configuration.project.id, configuration.next, kind])} items={configuration.assignments}
                                    label="Projectrollen · op deze pagina"
                                    search={{ placeholder: 'Zoek een naam of rol', text: (r) => r.subjectLabel + ' ' + r.roleLabel }}
                                    all={{ name: 'Toekenningen', icon: ListIcon }}
                                    attention={{ name: 'Ingetrokken', icon: AttentionIcon, matches: (r) => !r.enabled }}
                                    ready={{ name: 'Toegekend', icon: ReadyIcon, matches: (r) => r.enabled && r.centralAccess }}>
                                    {(pageRows) => (
                                        <ul className="divide-y">
                                            {pageRows.map((grant) => (
                                                <li
                                                    key={grant.id}
                                                    className="flex flex-wrap items-center justify-between gap-3 py-3"
                                                >
                                                    <div>
                                                        <p className="font-medium">
                                                            {grant.subjectLabel}
                                                        </p>
                                                        <p className="text-sm text-muted-foreground">
                                                            {grant.roleLabel}
                                                        </p>
                                                    </div>
                                                    <StatusPill>
                                                        {!grant.enabled
                                                            ? 'Ingetrokken'
                                                            : grant.centralAccess
                                                              ? 'Toegekend'
                                                              : 'Centrale toegang ontbreekt'}
                                                    </StatusPill>
                                                    {configuration.roleOptions[
                                                        grant.roleKey
                                                    ] && (
                                                        <Button
                                                            variant="outline"
                                                            asChild
                                                        >
                                                            <Link
                                                                href={subjectUrl(
                                                                    grant.kind,
                                                                    grant.subjectId,
                                                                )}
                                                            >
                                                                Wijzigen
                                                            </Link>
                                                        </Button>
                                                    )}
                                                </li>
                                            ))}
                                        </ul>
                                    )}
                                </ModuleList>
                            ) : (
                                <p>Er zijn nog geen rollen toegewezen.</p>
                            )}
                            {configuration.next && (
                                <Button variant="outline" asChild>
                                    <Link
                                        href={`${href}?kind=${kind}&rolesAfter=${configuration.next}`}
                                    >
                                        Volgende toekenningen
                                    </Link>
                                </Button>
                            )}
                        </CardContent>
                    </Card>
                </>
            )}
        </Screen>
    );
}
AppProjectRoles.layout = projectLayout;

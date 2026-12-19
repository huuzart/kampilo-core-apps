import { ModuleList, ModulePanel } from '@kampilo/ui/components/module-overview';
import { UsersRound as ListIcon, LockKeyhole as AttentionIcon, KeyRound as ReadyIcon } from 'lucide-react';
import { Link } from '@inertiajs/react';
import { StatusPill } from '@kampilo/ui';
import { Button } from '@kampilo/ui/components/button';
import {
    DetailTasks,
    pathFor,
    projectLayout,
    Screen,
    type ProjectDetail,
    type ScreenProps,
} from './shared';

type Assignment = {
    id: string;
    kind: 'user' | 'group';
    subjectLabel: string;
    appName: string;
    roleLabel: string;
    centralAccess: boolean;
    editUrl: string | null;
};

export default function ProjectTeam({
    organisation,
    project,
    assignments,
    next,
    roleManagement,
}: {
    organisation: ScreenProps['organisation'];
    project: ProjectDetail;
    assignments: Assignment[];
    next: string | null;
    roleManagement: { app: string; href: string }[];
}) {
    const href = `${pathFor(organisation)}/${project.public_id}`;
    const actions = roleManagement.map(({ app, href }) => (
        <Button key={href} variant="outline" asChild>
            <Link href={href} className="h-auto min-h-11 whitespace-normal">Rollen beheren in {app}</Link>
        </Button>
    ));
    const title = 'Team & toegang';
    return (
        <Screen
            organisation={organisation}
            title={project.name}
            help="Hier zie je de toegekende projectrollen. Kies Wijzigen om een toegestane wijziging in de werkapp uit te voeren."
        >
            <DetailTasks href={href} tab="team" team />
            {assignments.length > 0 ? (
                <ModuleList key={JSON.stringify([project.public_id, next])} items={assignments}
                    panel={{ title, actions }} label="Projectteam · op deze pagina"
                    search={{ placeholder: 'Zoek naam, app of rol', text: (r) => [r.subjectLabel, r.appName, r.roleLabel].join(' ') }}
                    all={{ name: 'Rollen', icon: ListIcon }}
                    attention={{ name: 'Zonder toegang', icon: AttentionIcon, matches: (r) => !r.centralAccess }}
                    ready={{ name: 'Met toegang', icon: ReadyIcon, matches: (r) => r.centralAccess }}>
                    {(rows) => <ul className="divide-y">
                        {rows.map((grant) => (
                            <li key={grant.id} className="flex flex-wrap items-center justify-between gap-3 p-3">
                                <div className="min-w-0 flex-1 basis-48">
                                    <p className="font-semibold">{grant.subjectLabel}</p>
                                    <p className="text-sm text-muted-foreground">
                                        {grant.kind === 'group' ? 'Groep' : 'Gebruiker'} · {grant.appName} · {grant.roleLabel}
                                    </p>
                                </div>
                                {!grant.centralAccess && <StatusPill tone="warning">Centrale toegang ontbreekt</StatusPill>}
                                {grant.editUrl && (
                                    <Button variant="outline" asChild>
                                        <Link href={grant.editUrl} aria-label={'Wijzigen · ' + grant.subjectLabel + ' · ' + grant.appName}>Wijzigen</Link>
                                    </Button>
                                )}
                            </li>
                        ))}
                    </ul>}
                </ModuleList>
            ) : (
                <ModulePanel title={title} actions={actions}>
                    <p className="p-3 text-sm">Er zijn nog geen projectrollen toegewezen.</p>
                </ModulePanel>
            )}
            {next && (
                <Button variant="outline" asChild className="justify-self-start">
                    <Link href={href + '/team?after=' + next}>Volgende toekenningen</Link>
                </Button>
            )}
        </Screen>
    );
}
ProjectTeam.layout = projectLayout;

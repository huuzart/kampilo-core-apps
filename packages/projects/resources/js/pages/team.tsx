import { ModuleList } from '@kampilo/ui/components/module-overview';
import { UsersRound as ListIcon, LockKeyhole as AttentionIcon, KeyRound as ReadyIcon } from 'lucide-react';
import { Link } from '@inertiajs/react';
import { StatusPill } from '@kampilo/ui';
import { Button } from '@kampilo/ui/components/button';
import { Card, CardContent } from '@kampilo/ui/components/card';
import {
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
    return (
        <Screen
            organisation={organisation}
            title={`${project.name} · Team & toegang`}
            help="Hier zie je de toegekende projectrollen. Kies Wijzigen om een toegestane wijziging in de werkapp uit te voeren."
        >
            {roleManagement.length > 0 && (
                <div className="flex flex-wrap gap-2">
                    {roleManagement.map(({ app, href }) => (
                        <Button key={href} variant="outline" asChild>
                            <Link href={href}>Rollen beheren in {app}</Link>
                        </Button>
                    ))}
                </div>
            )}
            <Card>
                <CardContent className="space-y-4">
                    {assignments.length ? (
                        <ModuleList key={JSON.stringify([project.public_id, next])} items={assignments}
                            label="Projectteam · op deze pagina"
                            search={{ placeholder: 'Zoek naam, app of rol', text: (r) => [r.subjectLabel, r.appName, r.roleLabel].join(' ') }}
                            all={{ name: 'Projectrollen', icon: ListIcon }}
                            attention={{ name: 'Zonder toegang', icon: AttentionIcon, matches: (r) => !r.centralAccess }}
                            ready={{ name: 'Met toegang', icon: ReadyIcon, matches: (r) => r.centralAccess }}>
                            {(pageRows) => (
                                <ul className="divide-y">
                                    {pageRows.map((grant) => (
                                        <li
                                            key={grant.id}
                                            className="flex flex-wrap items-center justify-between gap-3 py-3"
                                        >
                                            <div>
                                                <p className="font-semibold">
                                                    {grant.subjectLabel}
                                                </p>
                                                <p className="text-sm text-muted-foreground">
                                                    {grant.kind === 'group'
                                                        ? 'Groep'
                                                        : 'Gebruiker'}{' '}
                                                    · {grant.appName} ·{' '}
                                                    {grant.roleLabel}
                                                </p>
                                            </div>
                                            {!grant.centralAccess && (
                                                <StatusPill>
                                                    Centrale toegang ontbreekt
                                                </StatusPill>
                                            )}
                                            {grant.editUrl && (
                                                <Button variant="outline" asChild>
                                                    <Link href={grant.editUrl}>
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
                        <p>Er zijn nog geen projectrollen toegewezen.</p>
                    )}
                    {next && (
                        <Button variant="outline" asChild>
                            <Link href={`${href}/team?after=${next}`}>
                                Volgende toekenningen
                            </Link>
                        </Button>
                    )}
                </CardContent>
            </Card>
        </Screen>
    );
}
ProjectTeam.layout = projectLayout;

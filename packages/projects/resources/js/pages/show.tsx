import { Link, useForm } from '@inertiajs/react';
import { FieldError, StatusPill } from '@kampilo/ui';
import { Button } from '@kampilo/ui/components/button';
import { Card, CardContent } from '@kampilo/ui/components/card';
import {
    Apps,
    pathFor,
    projectDate,
    projectLayout,
    Screen,
    statuses,
    type ProjectDetail,
    type ScreenProps,
} from './shared';

type Props = ScreenProps & {
    project: ProjectDetail;
    tab: 'overview' | 'apps';
    projectPanels?: { title: string; href: string; items: string[] }[];
};

function ProjectDetailPage({
    organisation,
    permissions,
    project,
    appOptions,
    registeredApps,
    tab,
    projectPanels = [],
}: Props) {
    const base = pathFor(organisation);
    const href = `${base}/${project.public_id}`;
    const canEdit = permissions.manage && !project.archived;
    const apps = useForm({
        version: project.version,
        app_ids: project.app_ids,
    });
    const lifecycle = useForm({ version: project.version });
    const details = [
        ['Projectsoort', project.type_name],
        [
            'Periode',
            `${projectDate(project.starts_on)} – ${projectDate(project.ends_on)}`,
        ],
        ['Locatie', project.location],
        ['Leeftijdsgroep', project.age_group],
        ['Project-ID', project.public_id],
    ];
    const appError = Object.entries(apps.errors).find(([key]) =>
        key.startsWith('app_ids'),
    )?.[1];
    return (
        <Screen
            organisation={organisation}
            title={project.name}
            help={
                tab === 'apps'
                    ? 'Vink aan welke apps voor dit project gepland zijn en sla je keuze op.'
                    : 'Bekijk de gegevens van dit project. Op het tabblad Apps beheer je welke apps gepland zijn.'
            }
            action={
                canEdit && (
                    <Button asChild>
                        <Link href={`${href}/edit`}>Project bewerken</Link>
                    </Button>
                )
            }
        >
            <div className="flex flex-wrap items-center justify-between gap-2">
                <nav aria-label="Projectfiche" className="flex flex-wrap gap-2">
                    <Button variant="ghost" asChild>
                        <Link href={base}>Alle projecten</Link>
                    </Button>
                    <Button
                        variant={tab === 'overview' ? 'secondary' : 'ghost'}
                        asChild
                    >
                        <Link
                            href={href}
                            aria-current={
                                tab === 'overview' ? 'page' : undefined
                            }
                        >
                            Overzicht
                        </Link>
                    </Button>
                    <Button
                        variant={tab === 'apps' ? 'secondary' : 'ghost'}
                        asChild
                    >
                        <Link
                            href={`${href}/apps`}
                            aria-current={tab === 'apps' ? 'page' : undefined}
                        >
                            Apps
                        </Link>
                    </Button>
                    {permissions.manage && (
                        <Button variant="ghost" asChild>
                            <Link href={`${href}/team`}>Team & toegang</Link>
                        </Button>
                    )}
                </nav>
                <StatusPill>
                    {project.archived
                        ? 'Gearchiveerd'
                        : statuses[project.status]}
                </StatusPill>
            </div>
            <Card>
                <CardContent>
                    {tab === 'apps' ? (
                        <form
                            className="space-y-4"
                            onSubmit={(event) => {
                                event.preventDefault();
                                if (canEdit)
                                    apps.patch(`${href}/apps`, {
                                        preserveScroll: true,
                                    });
                            }}
                        >
                            <Apps
                                legend="Apps voor dit project"
                                options={appOptions}
                                registered={registeredApps}
                                selected={apps.data.app_ids}
                                disabled={!canEdit || apps.processing}
                                onChange={(ids) => apps.setData('app_ids', ids)}
                                error={appError}
                            />
                            <FieldError message={apps.errors.version} />
                            {canEdit && (
                                <Button
                                    disabled={!apps.isDirty || apps.processing}
                                >
                                    Appkeuze opslaan
                                </Button>
                            )}
                        </form>
                    ) : (
                        <div className="space-y-5">
                            <dl className="grid gap-4 sm:grid-cols-2">
                                {details.map(([label, value]) => (
                                    <div key={label}>
                                        <dt className="text-sm text-muted-foreground">
                                            {label}
                                        </dt>
                                        <dd className="font-medium break-words">
                                            {value || '—'}
                                        </dd>
                                    </div>
                                ))}
                            </dl>
                            {project.notes && (
                                <section>
                                    <h2 className="font-semibold">
                                        Projectnotities
                                    </h2>
                                    <p className="mt-1 break-words whitespace-pre-wrap">
                                        {project.notes}
                                    </p>
                                </section>
                            )}
                        </div>
                    )}
                </CardContent>
            </Card>
            {projectPanels.map((panel) => (
                <Card key={panel.href}>
                    <CardContent className="space-y-3">
                        <h2 className="font-semibold">{panel.title}</h2>
                        {panel.items.length > 0 ? (
                            <ul className="space-y-1">
                                {panel.items.map((name, index) => (
                                    <li key={index}>{name}</li>
                                ))}
                            </ul>
                        ) : (
                            <p className="text-sm text-muted-foreground">
                                Geen kinderen met een bevestigde eetwens of
                                voedingsnood.
                            </p>
                        )}
                        <Button variant="outline" asChild>
                            <Link href={panel.href}>
                                Open Eters & voedingsnoden
                            </Link>
                        </Button>
                    </CardContent>
                </Card>
            ))}
            {tab === 'overview' && permissions.manage && (
                <form
                    onSubmit={(event) => {
                        event.preventDefault();
                        if (
                            project.archived ||
                            window.confirm(
                                'Dit project archiveren? Je gegevens en appkeuzes blijven bewaard.',
                            )
                        ) {
                            lifecycle.post(
                                `${href}/${project.archived ? 'reactivate' : 'archive'}`,
                            );
                        }
                    }}
                >
                    <Button variant="outline" disabled={lifecycle.processing}>
                        {project.archived
                            ? 'Project heractiveren'
                            : 'Project archiveren'}
                    </Button>
                    <FieldError message={lifecycle.errors.version} />
                </form>
            )}
        </Screen>
    );
}

export default function ProjectShow(props: Props) {
    const { organisation, project, tab } = props;
    return (
        <ProjectDetailPage
            key={`${organisation.id}:${project.public_id}:${project.version}:${tab}`}
            {...props}
        />
    );
}
ProjectShow.layout = projectLayout;

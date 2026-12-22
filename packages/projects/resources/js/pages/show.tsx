import { Link, useForm } from '@inertiajs/react';
import { FieldError, StatusPill } from '@kampilo/ui';
import { Button } from '@kampilo/ui/components/button';
import { ModulePages, ModulePanel } from '@kampilo/ui/components/module-overview';
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@kampilo/ui/components/dialog';
import {
    Apps,
    DetailTasks,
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
    projectPanels?: { title: string; href: string; items: string[]; linkOnly?: true }[];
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
    const overviewHelp = projectPanels.some((panel) => panel.linkOnly)
        ? 'Open een gekoppelde app onder de projectgegevens om dit project daar te bekijken. Kies Apps voor de geplande apps.'
        : 'Bekijk de gegevens van dit project. Kies Apps voor de geplande apps.';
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
                    : overviewHelp
            }
        >
            <DetailTasks href={href} tab={tab} team={permissions.manage} />
            <ModulePanel title={tab === 'apps' ? 'Geplande apps' : 'Projectgegevens'} actions={<>
                <StatusPill tone={project.archived ? 'neutral' : project.status === 'active' ? 'success' : 'warning'}>
                    {project.archived ? 'Gearchiveerd' : statuses[project.status]}
                </StatusPill>
                {canEdit && tab === 'overview' && (
                    <Button asChild><Link href={href + '/edit'}>Project bewerken</Link></Button>
                )}
            </>}>
                <div className="min-w-0 p-3 sm:p-4">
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
                        </div>
                    )}
                </div>
                {tab === 'overview' && (project.notes || projectPanels.length > 0) && (
                    <div className="flex flex-wrap gap-2 p-3">
                        {project.notes && <Dialog>
                            <DialogTrigger asChild><Button variant="outline">Projectnotities</Button></DialogTrigger>
                            <DialogContent className="max-h-[85dvh] grid-cols-1 overflow-y-auto [overflow-wrap:anywhere]">
                                <DialogTitle>Projectnotities</DialogTitle>
                                <DialogDescription>{project.name}</DialogDescription>
                                <p className="whitespace-pre-wrap">{project.notes}</p>
                            </DialogContent>
                        </Dialog>}
                        {projectPanels.map((panel) => panel.linkOnly ? (
                            <Button key={panel.href} asChild variant="outline" className="h-auto min-h-11 max-w-full whitespace-normal">
                                <Link href={panel.href}>{panel.title}</Link>
                            </Button>
                        ) : <Dialog key={panel.href}>
                            <DialogTrigger asChild>
                                <Button variant="outline" className="h-auto min-h-11 whitespace-normal">
                                    {panel.title} · {panel.items.length}
                                </Button>
                            </DialogTrigger>
                            <DialogContent className="max-h-[85dvh] grid-cols-1 overflow-y-auto [overflow-wrap:anywhere]">
                                <DialogTitle className="pr-6">{panel.title}</DialogTitle>
                                <DialogDescription>{project.name}</DialogDescription>
                                {panel.items.length ? (
                                    <ModulePages items={panel.items} label={panel.title}>
                                        {(rows) => <ul className="divide-y">{rows.map((name, i) => <li className="py-2" key={i}>{name}</li>)}</ul>}
                                    </ModulePages>
                                ) : <p>Geen kinderen met een bevestigde eetwens of voedingsnood.</p>}
                                <Button asChild className="h-auto min-h-11 whitespace-normal">
                                    <Link href={panel.href}>Open Eters & voedingsnoden</Link>
                                </Button>
                            </DialogContent>
                        </Dialog>)}
                    </div>
                )}
            </ModulePanel>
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

import { Link } from '@inertiajs/react';
import { Button } from '@kampilo/ui/components/button';
import { ModuleList, ModulePanel } from '@kampilo/ui/components/module-overview';
import { Folder, FolderMinus, FolderPlus } from 'lucide-react';
import { pathFor, projectLayout, ProjectTasks, Screen, type ProjectType, type ScreenProps } from './shared';

export default function ProjectTypes({
    organisation, permissions, types, appOptions,
}: ScreenProps & { types: ProjectType[] }) {
    const base = pathFor(organisation);
    const path = base + '/configuration/types';
    const create = permissions.manage_types && (
        <Button asChild><Link href={path + '/create'} aria-label="Projectsoort aanmaken">Nieuwe soort</Link></Button>
    );
    const apps = (type: ProjectType) => type.app_ids.map((id) => appOptions[id] ?? id).join(', ');
    return (
        <Screen organisation={organisation} title="Kompas"
            help="Kies per projectsoort welke apps je standaard wilt voorstellen bij een nieuw project.">
            <ProjectTasks base={base} view="types" />
            {types.length > 0 ? (
                <ModuleList key={organisation.id} items={types} label="Projectsoorten"
                    panel={{ title: 'Projectsoorten', actions: create }}
                    search={{ placeholder: 'Zoek een projectsoort of app', text: (type) => type.name + ' ' + apps(type) }}
                    all={{ name: 'Soorten', icon: Folder }}
                    attention={{ name: 'Zonder apps', icon: FolderMinus, matches: (r) => r.app_ids.length === 0 }}
                    ready={{ name: 'Met apps', icon: FolderPlus, matches: (r) => r.app_ids.length > 0 }}>
                    {(rows) => <ul className="divide-y">
                        {rows.map((item) => (
                            <li key={item.public_id} className="flex flex-wrap items-center justify-between gap-3 p-3">
                                <div className="min-w-0 flex-1">
                                    <h3 className="font-semibold">{item.name}</h3>
                                    <p className="text-sm text-muted-foreground">{apps(item) || 'Geen standaardapps'}</p>
                                </div>
                                {permissions.manage_types && (
                                    <Button variant="outline" asChild>
                                        <Link href={path + '/' + item.public_id + '/edit'} aria-label={item.name + ' bewerken'}>Bewerken</Link>
                                    </Button>
                                )}
                            </li>
                        ))}
                    </ul>}
                </ModuleList>
            ) : (
                <ModulePanel title="Projectsoorten" actions={create}>
                    <p className="p-3 text-sm text-muted-foreground">Er zijn nog geen projectsoorten.</p>
                </ModulePanel>
            )}
        </Screen>
    );
}
ProjectTypes.layout = projectLayout;

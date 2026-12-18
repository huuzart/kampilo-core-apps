import { ModuleList } from '@kampilo/ui/components/module-overview';
import { CalendarDays as ListIcon, CalendarClock as AttentionIcon, PlayCircle as ReadyIcon } from 'lucide-react';
import { Link } from '@inertiajs/react';
import { StatusPill } from '@kampilo/ui';
import { Button } from '@kampilo/ui/components/button';
import { Card, CardContent } from '@kampilo/ui/components/card';
import {
    pathFor,
    projectDate,
    projectLayout,
    Screen,
    statuses,
    type Project,
    type ScreenProps,
} from './shared';

export default function ProjectIndex({
    organisation,
    items,
    page,
    view,
    has_more,
    permissions,
}: ScreenProps & {
    items: Project[];
    page: number;
    view: 'current' | 'archive';
    has_more: boolean;
}) {
    const base = pathFor(organisation);
    return (
        <Screen
            organisation={organisation}
            title="Projecten"
            help="Open een projectfiche om de periode, locatie en apps te zien."
            action={
                permissions.manage && (
                    <Button asChild>
                        <Link href={`${base}/create`}>Project aanmaken</Link>
                    </Button>
                )
            }
        >
            <Card>
                <CardContent className="space-y-3">
                    {items.length > 0 ? (
                        <ModuleList key={JSON.stringify([view, page])} items={items}
                            label="Projecten · op deze pagina"
                            search={{ placeholder: 'Zoek project, soort of plaats', text: (r) => [r.name, r.type_name, r.location, statuses[r.status]].join(' ') }}
                            all={{ name: 'Projecten', icon: ListIcon }}
                            attention={{ name: view === 'archive' ? 'Geannuleerd' : 'Gepland', icon: AttentionIcon, matches: (r) => r.status === (view === 'archive' ? 'cancelled' : 'planned') }}
                            ready={{ name: view === 'archive' ? 'Afgerond' : 'Actief', icon: ReadyIcon, matches: (r) => r.status === (view === 'archive' ? 'finished' : 'active') }}>
                            {(pageRows) => (
                                <ul className="divide-y">
                                    {pageRows.map((item) => (
                                        <li
                                            key={item.public_id}
                                            className="flex flex-wrap items-center justify-between gap-3 py-3"
                                        >
                                            <div>
                                                <Link
                                                    className="font-semibold break-words text-primary underline-offset-4 hover:underline"
                                                    href={`${base}/${item.public_id}`}
                                                >
                                                    {item.name}
                                                </Link>
                                                <p className="text-sm text-muted-foreground">
                                                    {item.type_name} ·{' '}
                                                    {projectDate(item.starts_on)} –{' '}
                                                    {projectDate(item.ends_on)}
                                                </p>
                                            </div>
                                            <StatusPill>
                                                {item.archived
                                                    ? 'Gearchiveerd'
                                                    : statuses[item.status]}
                                            </StatusPill>
                                        </li>
                                    ))}
                                </ul>
                            )}
                        </ModuleList>
                    ) : (
                        <p className="text-sm text-muted-foreground">
                            {view === 'archive'
                                ? 'Er zijn geen projecten in het archief.'
                                : 'Er staan nog geen projecten op deze pagina.'}
                        </p>
                    )}
                    {(page > 1 || has_more) && (
                        <nav
                            aria-label="Projectpagina’s"
                            className="flex gap-2"
                        >
                            {page > 1 && (
                                <Button variant="outline" asChild>
                                    <Link
                                        href={`${base}?view=${view}&page=${page - 1}`}
                                    >
                                        Vorige reeks projecten
                                    </Link>
                                </Button>
                            )}
                            {has_more && (
                                <Button variant="outline" asChild>
                                    <Link
                                        href={`${base}?view=${view}&page=${page + 1}`}
                                    >
                                        Volgende reeks projecten
                                    </Link>
                                </Button>
                            )}
                        </nav>
                    )}
                </CardContent>
            </Card>
        </Screen>
    );
}
ProjectIndex.layout = projectLayout;

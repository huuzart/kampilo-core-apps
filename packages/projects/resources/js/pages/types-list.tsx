import { Link } from '@inertiajs/react';
import { Button } from '@kampilo/ui/components/button';
import { Card, CardContent } from '@kampilo/ui/components/card';
import {
    pathFor,
    projectLayout,
    Screen,
    type ProjectType,
    type ScreenProps,
} from './shared';

export default function ProjectTypes({
    organisation,
    permissions,
    types,
    appOptions,
}: ScreenProps & { types: ProjectType[] }) {
    const base = pathFor(organisation);
    const path = `${base}/configuration/types`;
    return (
        <Screen
            organisation={organisation}
            title="Projectsoorten"
            help="Maak bijvoorbeeld Kamp en Inleefweek aan. Je appvoorkeuren gelden voor de volgende projecten die je aanmaakt."
            action={
                permissions.manage_types && (
                    <Button asChild>
                        <Link href={`${path}/create`}>
                            Projectsoort aanmaken
                        </Link>
                    </Button>
                )
            }
        >
            <div>
                <Button variant="ghost" asChild>
                    <Link href={base}>Alle projecten</Link>
                </Button>
            </div>
            <Card>
                <CardContent>
                    {types.length > 0 ? (
                        <ul className="divide-y">
                            {types.map((item) => (
                                <li
                                    key={item.public_id}
                                    className="flex flex-wrap items-center justify-between gap-3 py-3"
                                >
                                    <div>
                                        <h2 className="font-semibold">
                                            {item.name}
                                        </h2>
                                        <p className="text-muted-foreground text-sm">
                                            {item.app_ids
                                                .map(
                                                    (id) =>
                                                        appOptions[id] ?? id,
                                                )
                                                .join(', ') ||
                                                'Geen standaardapps'}
                                        </p>
                                    </div>
                                    {permissions.manage_types && (
                                        <Button variant="outline" asChild>
                                            <Link
                                                href={`${path}/${item.public_id}/edit`}
                                                aria-label={`${item.name} bewerken`}
                                            >
                                                Bewerken
                                            </Link>
                                        </Button>
                                    )}
                                </li>
                            ))}
                        </ul>
                    ) : (
                        <p className="text-muted-foreground text-sm">
                            Er zijn nog geen projectsoorten.
                        </p>
                    )}
                </CardContent>
            </Card>
        </Screen>
    );
}
ProjectTypes.layout = projectLayout;

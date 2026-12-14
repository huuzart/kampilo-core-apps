import { Link, router, useHttp } from '@inertiajs/react';
import { Button } from '@kampilo/ui/components/button';
import { Card, CardContent } from '@kampilo/ui/components/card';
import { useState } from 'react';
import { Feedback, KitchenScreen, kitchen, type Organisation } from './shared';

type Kind = 'contact' | 'project';
type Item = { id: string; name: string; expiresOn: string; href: string };

function RetentionRow({
    item,
    base,
    view,
}: {
    item: Item;
    base: string;
    view: Kind;
}) {
    const form = useHttp({ expiresOn: item.expiresOn });
    const [failure, setFailure] = useState<string | null>(null);
    return (
        <li className="space-y-2 py-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                    <p className="font-semibold break-words">{item.name}</p>
                    <p className="text-sm text-muted-foreground">
                        Wisdatum{' '}
                        <time dateTime={item.expiresOn}>
                            {item.expiresOn.split('-').reverse().join('/')}
                        </time>
                    </p>
                </div>
                <div className="flex flex-wrap gap-2">
                    <Button asChild variant="outline">
                        <Link href={item.href}>Dossier bekijken</Link>
                    </Button>
                    <Button
                        type="button"
                        disabled={form.processing}
                        onClick={() => {
                            if (
                                window.confirm(
                                    'Bevestig dat je deze gegevens nog nodig hebt. Vanaf vandaag geldt een nieuwe termijn van twee jaar.',
                                )
                            ) {
                                setFailure(null);
                                void form
                                    .put(base + '/' + view + '/' + item.id, {
                                        onSuccess: () => router.reload(),
                                    })
                                    .catch(() =>
                                        setFailure(
                                            'De bewaring kon niet worden bevestigd. Vernieuw het overzicht en controleer de wisdatum.',
                                        ),
                                    );
                            }
                        }}
                    >
                        Nog nodig
                    </Button>
                </div>
            </div>
            <Feedback text={failure} />
        </li>
    );
}

export default function Retention({
    organisation,
    items,
    next,
    view,
}: {
    organisation: Organisation;
    items: Item[];
    next: string | null;
    view: Kind;
}) {
    const base = kitchen(organisation.id) + '/configuration/retention';
    return (
        <KitchenScreen
            organisation={organisation}
            title="Bewaartermijn"
            description="Bekijk dossiers met een geplande wisdatum binnen 30 dagen. Bevestig afzonderlijk welke dossiers je nog nodig hebt."
        >
            <nav className="flex flex-wrap gap-2" aria-label="Dossiertype">
                <Button
                    asChild
                    variant={view === 'contact' ? 'secondary' : 'outline'}
                >
                    <Link
                        href={base + '?view=contact'}
                        aria-current={view === 'contact' ? 'page' : undefined}
                    >
                        Contacten
                    </Link>
                </Button>
                <Button
                    asChild
                    variant={view === 'project' ? 'secondary' : 'outline'}
                >
                    <Link
                        href={base + '?view=project'}
                        aria-current={view === 'project' ? 'page' : undefined}
                    >
                        Projecten
                    </Link>
                </Button>
            </nav>
            <Card>
                <CardContent className="space-y-3">
                    {items.length > 0 ? (
                        <ul className="divide-y">
                            {items.map((item) => (
                                <RetentionRow
                                    key={item.id + ':' + item.expiresOn}
                                    item={item}
                                    base={base}
                                    view={view}
                                />
                            ))}
                        </ul>
                    ) : (
                        <p className="text-sm text-muted-foreground">
                            Je hebt in deze selectie geen dossiers met een
                            wisdatum binnen 30 dagen.
                        </p>
                    )}
                    {next && (
                        <Button asChild variant="outline">
                            <Link
                                href={base + '?view=' + view + '&after=' + next}
                            >
                                Volgende dossiers
                            </Link>
                        </Button>
                    )}
                </CardContent>
            </Card>
        </KitchenScreen>
    );
}

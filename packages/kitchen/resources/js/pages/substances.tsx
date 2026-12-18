import { ModuleList } from '@kampilo/ui/components/module-overview';
import { ListChecks as ListIcon, Archive as AttentionIcon, CircleCheck as ReadyIcon } from 'lucide-react';
import { Link, router, useHttp } from '@inertiajs/react';
import { Button } from '@kampilo/ui/components/button';
import { Card, CardContent } from '@kampilo/ui/components/card';
import { Input } from '@kampilo/ui/components/input';
import { Label } from '@kampilo/ui/components/label';
import { useState } from 'react';
import {
    errorMessage,
    Feedback,
    KitchenScreen,
    type Organisation,
    type Substance,
} from './shared';

function SubstanceState({ item, base }: { item: Substance; base: string }) {
    const form = useHttp({ archived: !item.archived, version: item.version });
    const [failure, setFailure] = useState<string | null>(null);
    return (
        <div>
            <Button
                type="button"
                variant="outline"
                disabled={form.processing}
                onClick={() => {
                    void form
                        .patch(base + '/' + item.id, {
                            onSuccess: () => router.reload(),
                        })
                        .catch(() => setFailure(errorMessage));
                }}
            >
                {item.archived ? 'Opnieuw activeren' : 'Archiveren'}
            </Button>
            <Feedback text={failure} />
        </div>
    );
}

export default function Substances({
    organisation,
    substances,
}: {
    organisation: Organisation;
    substances: Substance[];
}) {
    const form = useHttp({ name: '' });
    const [failure, setFailure] = useState<string | null>(null);
    const settings = '/organisations/' + organisation.id + '/settings';
    const base = settings + '/basislijsten/voedingsstoffen';
    return (
        <KitchenScreen
            organisation={organisation}
            title="Allergenen en intoleranties"
            description="Beheer de stoffen die je op contactfiches in Connect kan aanduiden. Gearchiveerde stoffen blijven leesbaar op bestaande fiches."
        >
            <Button asChild variant="outline" className="w-fit">
                <Link href={settings}>Terug naar Instellingen</Link>
            </Button>
            <Card>
                <CardContent className="space-y-5">
                    <form
                        className="flex flex-wrap items-end gap-3"
                        onSubmit={(event) => {
                            event.preventDefault();
                            setFailure(null);
                            void form
                                .post(base, {
                                    onSuccess: () => {
                                        form.reset();
                                        router.reload();
                                    },
                                    onError: (errors) =>
                                        setFailure(
                                            String(
                                                Object.values(errors)[0] ??
                                                    errorMessage,
                                            ),
                                        ),
                                })
                                .catch(() => setFailure(errorMessage));
                        }}
                    >
                        <div className="space-y-2">
                            <Label htmlFor="substance-name">Nieuwe stof</Label>
                            <Input
                                id="substance-name"
                                required
                                maxLength={100}
                                value={form.data.name}
                                onChange={(event) =>
                                    form.setData('name', event.target.value)
                                }
                            />
                        </div>
                        <Button disabled={form.processing}>Toevoegen</Button>
                    </form>
                    <Feedback text={failure} />
                    {substances.length === 0 ? <p>Er zijn nog geen stoffen.</p> : <ModuleList key={JSON.stringify([organisation.id])} items={substances}
                        label="Allergenen en intoleranties"
                        search={{ placeholder: 'Zoek een stof', text: (r) => r.name }}
                        all={{ name: 'Stoffen', icon: ListIcon }}
                        attention={{ name: 'Gearchiveerd', icon: AttentionIcon, matches: (r) => r.archived }}
                        ready={{ name: 'Actief', icon: ReadyIcon, matches: (r) => !r.archived }}>
                        {(pageRows) => (
                            <ul className="divide-y">
                                {pageRows.map((item) => (
                                    <li
                                        key={item.id}
                                        className="flex flex-wrap items-center justify-between gap-2 py-2"
                                    >
                                        <span>
                                            {item.name}
                                            {item.archived ? ' · Gearchiveerd' : ''}
                                        </span>
                                        <SubstanceState
                                            key={item.version}
                                            item={item}
                                            base={base}
                                        />
                                    </li>
                                ))}
                            </ul>
                        )}
                    </ModuleList>}
                </CardContent>
            </Card>
        </KitchenScreen>
    );
}

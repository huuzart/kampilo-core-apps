import { Link, router, useHttp } from '@inertiajs/react';
import { Button } from '@kampilo/ui/components/button';
import { Card, CardContent } from '@kampilo/ui/components/card';
import { useState } from 'react';
import { DietFields } from './diet-fields';
import {
    DietSummary,
    errorMessage,
    Feedback,
    KitchenScreen,
    type Diet,
    type Organisation,
    type Substance,
} from './shared';

type Props = {
    organisation: Organisation;
    person: { id: string; name: string };
    profile: {
        details: Diet;
        revision: string | null;
        expiresOn: string | null;
    };
    canEdit: boolean;
    substances: Substance[];
};

function ContactDietEditor({
    organisation,
    person,
    profile,
    canEdit,
    substances,
}: Props) {
    const form = useHttp({ ...profile.details, revision: profile.revision });
    const [failure, setFailure] = useState<string | null>(null);
    const url = '/organisations/' + organisation.id + '/contacts/' + person.id + '/diet';
    return (
        <KitchenScreen
            organisation={organisation}
            title={'Voedingsnoden · ' + person.name}
            description="Leg eetwensen, allergieën en intoleranties vast op deze contactfiche. Proviand gebruikt ze voor Crew-deelnemers op hun aanwezige eetmomenten."
        >
            <Button asChild variant="outline" className="w-fit">
                <Link
                    href={
                        '/organisations/' +
                        organisation.id +
                        '/contacts/' +
                        person.id
                    }
                >
                    Naar contactfiche in Connect
                </Link>
            </Button>
            <Card>
                <CardContent className="space-y-4">
                    {canEdit ? (
                        <form
                            className="space-y-5"
                            onSubmit={(event) => {
                                event.preventDefault();
                                setFailure(null);
                                void form
                                    .put(url, {
                                        onSuccess: () => router.reload(),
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
                            <DietFields
                                data={form.data}
                                substances={substances}
                                onChange={(diet) =>
                                    form.setData({
                                        ...diet,
                                        revision: profile.revision,
                                    })
                                }
                            />
                            <Feedback text={failure} />
                            <Button disabled={form.processing}>
                                Gegevens bevestigen
                            </Button>
                        </form>
                    ) : (
                        <DietSummary diet={profile.details} />
                    )}
                    {profile.expiresOn && (
                        <p className="text-sm text-muted-foreground">
                            Bewaard tot{' '}
                            {profile.expiresOn.split('-').reverse().join('/')}.
                        </p>
                    )}
                </CardContent>
            </Card>
        </KitchenScreen>
    );
}

export default function ContactDiet(props: Props) {
    return (
        <ContactDietEditor
            key={props.person.id + ':' + props.profile.revision}
            {...props}
        />
    );
}

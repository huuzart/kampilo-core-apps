import { Link, useForm } from '@inertiajs/react';
import { FieldError } from '@kampilo/ui';
import { Button } from '@kampilo/ui/components/button';
import { ModulePanel } from '@kampilo/ui/components/module-overview';
import { Input } from '@kampilo/ui/components/input';
import {
    Apps,
    Field,
    pathFor,
    projectLayout,
    Screen,
    type ProjectType,
    type ScreenProps,
} from './shared';

type Props = ScreenProps & { type: ProjectType | null };
function TypeForm({ organisation, type, appOptions, registeredApps }: Props) {
    const path = `${pathFor(organisation)}/configuration/types`;
    const form = useForm({
        name: type?.name ?? '',
        app_ids: type?.app_ids ?? [],
        ...(type ? { version: type.version } : {}),
    });
    const appError = Object.entries(form.errors).find(([key]) =>
        key.startsWith('app_ids'),
    )?.[1];
    return (
        <Screen
            organisation={organisation}
            title={type ? 'Projectsoort bewerken' : 'Projectsoort aanmaken'}
            help="De voorgestelde apps worden gekopieerd wanneer iemand een project van deze soort aanmaakt. Daarna beheert elk project zijn eigen keuze."
        >
            <ModulePanel title="Soort en standaardapps">
                <div className="min-w-0 p-3 sm:p-4">
                    <form
                        className="space-y-5"
                        onSubmit={(event) => {
                            event.preventDefault();
                            if (type) form.patch(`${path}/${type.public_id}`);
                            else form.post(path);
                        }}
                    >
                        <Field
                            label="Naam (verplicht)"
                            error={form.errors.name}
                        >
                            {(props) => (
                                <Input
                                    {...props}
                                    placeholder="Bijvoorbeeld Kamp"
                                    required
                                    maxLength={120}
                                    value={form.data.name}
                                    onChange={(event) =>
                                        form.setData('name', event.target.value)
                                    }
                                />
                            )}
                        </Field>
                        <Apps
                            legend="Standaardvoorstel voor nieuwe projecten"
                            options={appOptions}
                            registered={registeredApps}
                            selected={form.data.app_ids}
                            onChange={(ids) => form.setData('app_ids', ids)}
                            error={appError}
                        />
                        <FieldError message={form.errors.version} />
                        <div className="flex flex-wrap gap-2">
                            <Button disabled={form.processing}>
                                {type
                                    ? 'Wijzigingen opslaan'
                                    : 'Projectsoort aanmaken'}
                            </Button>
                            <Button variant="outline" asChild>
                                <Link href={path}>Annuleren</Link>
                            </Button>
                        </div>
                    </form>
                </div>
            </ModulePanel>
        </Screen>
    );
}
export default function ProjectTypeForm(props: Props) {
    return (
        <TypeForm
            key={`${props.organisation.id}:${props.type?.public_id ?? 'new'}:${props.type?.version ?? 'new'}`}
            {...props}
        />
    );
}
ProjectTypeForm.layout = projectLayout;

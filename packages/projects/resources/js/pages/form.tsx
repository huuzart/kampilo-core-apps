import { Link, useForm } from '@inertiajs/react';
import { FieldError, MultilineField } from '@kampilo/ui';
import { Button } from '@kampilo/ui/components/button';
import { Card, CardContent } from '@kampilo/ui/components/card';
import { Input } from '@kampilo/ui/components/input';
import {
    Field,
    pathFor,
    projectLayout,
    Screen,
    statuses,
    type ProjectDetail,
    type ProjectType,
    type ScreenProps,
} from './shared';

const selectClass =
    'h-10 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-ring';
type Props = ScreenProps & {
    project: ProjectDetail | null;
    types: ProjectType[];
    submissionId: string | null;
};

function ProjectForm({
    organisation,
    permissions,
    project,
    types,
    submissionId,
}: Props) {
    const base = pathFor(organisation);
    const href = project ? `${base}/${project.public_id}` : base;
    const form = useForm({
        name: project?.name ?? '',
        type_id: project?.type_id ?? '',
        starts_on: project?.starts_on ?? '',
        ends_on: project?.ends_on ?? '',
        status: project?.status ?? 'concept',
        location: project?.location ?? '',
        age_group: project?.age_group ?? '',
        notes: project?.notes ?? '',
        ...(project
            ? { version: project.version }
            : { submission_id: submissionId }),
    });
    const textFields = [
        ['location', 'Locatie', 160],
        ['age_group', 'Leeftijdsgroep', 100],
    ] as const;
    return (
        <Screen
            organisation={organisation}
            title={project ? 'Project bewerken' : 'Project aanmaken'}
            help="Kies een projectsoort en vul de periode in. Start en einde mogen op dezelfde dag vallen. Bij aanmaak worden de standaardapps van de soort overgenomen."
        >
            <Card>
                <CardContent>
                    {types.length === 0 ? (
                        <div className="space-y-4">
                            <p>
                                Maak eerst een projectsoort aan, bijvoorbeeld
                                Kamp of Inleefweek.
                            </p>
                            <div className="flex flex-wrap gap-2">
                                {permissions.manage_types && (
                                    <Button asChild>
                                        <Link
                                            href={`${base}/configuration/types/create`}
                                        >
                                            Projectsoort aanmaken
                                        </Link>
                                    </Button>
                                )}
                                <Button variant="outline" asChild>
                                    <Link href={base}>Naar overzicht</Link>
                                </Button>
                            </div>
                        </div>
                    ) : (
                        <form
                            className="space-y-5"
                            onSubmit={(event) => {
                                event.preventDefault();
                                if (project) form.patch(href);
                                else form.post(href);
                            }}
                        >
                            <Field
                                label="Naam (verplicht)"
                                error={form.errors.name}
                            >
                                {(props) => (
                                    <Input
                                        {...props}
                                        required
                                        maxLength={160}
                                        value={form.data.name}
                                        onChange={(event) =>
                                            form.setData(
                                                'name',
                                                event.target.value,
                                            )
                                        }
                                    />
                                )}
                            </Field>
                            <div className="grid gap-4 sm:grid-cols-2">
                                <Field
                                    label="Projectsoort (verplicht)"
                                    error={form.errors.type_id}
                                >
                                    {(props) => (
                                        <select
                                            {...props}
                                            className={selectClass}
                                            required
                                            value={form.data.type_id}
                                            onChange={(event) =>
                                                form.setData(
                                                    'type_id',
                                                    event.target.value,
                                                )
                                            }
                                        >
                                            <option value="">
                                                Kies een projectsoort
                                            </option>
                                            {types.map((item) => (
                                                <option
                                                    key={item.public_id}
                                                    value={item.public_id}
                                                >
                                                    {item.name}
                                                </option>
                                            ))}
                                        </select>
                                    )}
                                </Field>
                                <Field
                                    label="Status (verplicht)"
                                    error={form.errors.status}
                                >
                                    {(props) => (
                                        <select
                                            {...props}
                                            className={selectClass}
                                            required
                                            value={form.data.status}
                                            onChange={(event) =>
                                                form.setData(
                                                    'status',
                                                    event.target
                                                        .value as keyof typeof statuses,
                                                )
                                            }
                                        >
                                            {Object.entries(statuses).map(
                                                ([key, label]) => (
                                                    <option
                                                        key={key}
                                                        value={key}
                                                    >
                                                        {label}
                                                    </option>
                                                ),
                                            )}
                                        </select>
                                    )}
                                </Field>
                                <Field
                                    label="Startdatum (verplicht)"
                                    error={form.errors.starts_on}
                                >
                                    {(props) => (
                                        <Input
                                            {...props}
                                            type="date"
                                            required
                                            min="1000-01-01"
                                            max="9999-12-31"
                                            value={form.data.starts_on}
                                            onChange={(event) =>
                                                form.setData(
                                                    'starts_on',
                                                    event.target.value,
                                                )
                                            }
                                        />
                                    )}
                                </Field>
                                <Field
                                    label="Einddatum (verplicht)"
                                    error={form.errors.ends_on}
                                >
                                    {(props) => (
                                        <Input
                                            {...props}
                                            type="date"
                                            required
                                            min={
                                                form.data.starts_on ||
                                                '1000-01-01'
                                            }
                                            max="9999-12-31"
                                            value={form.data.ends_on}
                                            onChange={(event) =>
                                                form.setData(
                                                    'ends_on',
                                                    event.target.value,
                                                )
                                            }
                                        />
                                    )}
                                </Field>
                                {textFields.map(([key, label, max]) => (
                                    <Field
                                        key={key}
                                        label={label}
                                        error={form.errors[key]}
                                    >
                                        {(props) => (
                                            <Input
                                                {...props}
                                                maxLength={max}
                                                value={form.data[key]}
                                                onChange={(event) =>
                                                    form.setData(
                                                        key,
                                                        event.target.value,
                                                    )
                                                }
                                            />
                                        )}
                                    </Field>
                                ))}
                            </div>
                            <MultilineField
                                richText={false}
                                label="Kamp- of projectnotities"
                                value={form.data.notes}
                                maxLength={4000}
                                error={form.errors.notes}
                                onChange={(event) =>
                                    form.setData('notes', event.target.value)
                                }
                            />
                            <FieldError
                                message={
                                    form.errors.version ??
                                    form.errors.submission_id
                                }
                            />
                            <div className="flex flex-wrap gap-2">
                                <Button disabled={form.processing}>
                                    {project
                                        ? 'Wijzigingen opslaan'
                                        : 'Project aanmaken'}
                                </Button>
                                <Button variant="outline" asChild>
                                    <Link href={href}>Annuleren</Link>
                                </Button>
                            </div>
                        </form>
                    )}
                </CardContent>
            </Card>
        </Screen>
    );
}
export default function ProjectFormPage(props: Props) {
    return (
        <ProjectForm
            key={`${props.organisation.id}:${props.project?.public_id ?? props.submissionId}:${props.project?.version ?? 'new'}`}
            {...props}
        />
    );
}
ProjectFormPage.layout = projectLayout;

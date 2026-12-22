import { ModulePages, ModulePanel } from '@kampilo/ui/components/module-overview';
import { Head, Link } from '@inertiajs/react';
import { ContextHelp, SectionHeading } from '@kampilo/ui';
import { Button } from '@kampilo/ui/components/button';

type Project = { id: string; name: string };

export default function ProjectWorkspace({
    organisation,
    app,
    selectedProject,
    projects,
    empty,
}: {
    organisation: { id: string; name: string };
    app: { slug: string; name: string };
    selectedProject: Project | null;
    projects: { items: Project[]; next: string | null } | null;
    empty: {
        reason: 'role' | 'empty' | 'page';
        assignmentUrl: string | null;
    } | null;
}) {
    const index = `/organisations/${organisation.id}/${app.slug}/projects`;
    const title = selectedProject?.name ?? `Projecten voor ${app.name}`;

    return (
        <div className="mx-auto grid w-full min-w-0 max-w-none grid-cols-1 content-start gap-4 p-3 sm:p-5 [overflow-wrap:anywhere] [html:has(&)]:[scrollbar-gutter:stable]">
            <Head title={title} />
            <div className="flex flex-wrap items-start justify-between gap-4">
                <SectionHeading eyebrow={organisation.name} title={title} />
                <ContextHelp
                    compact
                    topic={{
                        title,
                        description:
                            'Kies een project om de beschikbare onderdelen van deze app te openen.',
                        steps: [
                            'Gebruik Project wisselen bovenaan om naar een ander project te gaan.',
                            'Via Werkapps open je een andere beschikbare app voor dit project.',
                        ],
                        access: 'De projectkiezer toont projecten waarvoor je in deze app een onderdeel mag openen.',
                    }}
                />
            </div>
            {projects && (
                <ModulePanel title="Kies een project">
                    <div className="min-w-0 space-y-3 px-3 py-2">
                        {projects.items.length > 0 ? (
                            <ModulePages label="Projecten" items={projects.items} size={6} key={projects.next}>
                                {(pageRows) => (
                                    <ul className="divide-y">
                                        {pageRows.map((project) => (
                                            <li key={project.id}>
                                                <Link
                                                    className="inline-flex min-h-11 items-center py-2 font-semibold break-words text-primary underline-offset-4 hover:underline"
                                                    href={`${index}/${project.id}`}
                                                >
                                                    {project.name}
                                                </Link>
                                            </li>
                                        ))}
                                    </ul>
                                )}
                            </ModulePages>
                        ) : (
                            <div className="space-y-3">
                                <p className="text-sm text-muted-foreground">
                                    {empty?.assignmentUrl
                                        ? 'Er zijn projecten ingepland voor deze app. Wijs een projectrol toe om ermee te werken.'
                                        : empty?.reason === 'empty'
                                          ? 'Er zijn geen projecten beschikbaar waarvoor je een rol kunt toewijzen.'
                                          : empty?.reason === 'page'
                                            ? 'Er zijn geen volgende projecten.'
                                            : 'Hier verschijnen projecten zodra je een passende projectrol hebt. Vraag je projectverantwoordelijke om toegang.'}
                                </p>
                                {empty?.assignmentUrl && (
                                    <Button asChild variant="outline">
                                        <Link href={empty.assignmentUrl}>
                                            Projectrol toewijzen
                                        </Link>
                                    </Button>
                                )}
                            </div>
                        )}
                        {projects.next && (
                            <Button variant="outline" asChild>
                                <Link href={`${index}?after=${projects.next}`}>
                                    Meer projecten
                                </Link>
                            </Button>
                        )}
                    </div>
                </ModulePanel>
            )}
        </div>
    );
}

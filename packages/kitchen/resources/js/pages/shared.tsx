import { Head } from '@inertiajs/react';
import { ContextHelp, SectionHeading } from '@kampilo/ui';
import { Button } from '@kampilo/ui/components/button';
import type { ReactNode } from 'react';

export type Organisation = { id: string; name: string };
export type Substance = {
    id: string;
    name: string;
    archived: boolean;
    version: number;
};
export type Need = {
    substance: string;
    name: string;
    type: 'allergy' | 'intolerance';
};
export const wishes = {
    vegetarian: 'Vegetarisch',
    vegan: 'Veganistisch',
    halal: 'Halal',
    other: 'Andere eetwens',
} as const;
export type Diet = {
    wishes: (keyof typeof wishes)[];
    otherWish: string | null;
    needs: Need[];
    instruction: string | null;
};
export type MealDietPerson = Diet & {
    name: string;
    contactId: string;
    projectInstruction?: string | null;
};

export const emptyDiet: Diet = {
    wishes: [],
    otherWish: null,
    needs: [],
    instruction: null,
};
export const errorMessage =
    'Opslaan is niet gelukt. Controleer je rechten en laad de laatste versie.';
export const kitchen = (id: string) => '/organisations/' + id + '/kitchen';

export function KitchenScreen({
    organisation,
    title,
    description,
    children,
    wide = false,
}: {
    organisation: Organisation;
    title: string;
    description: string;
    children: ReactNode;
    wide?: boolean;
}) {
    return (
        <div
            className={
                'mx-auto grid w-full min-w-0 gap-6 p-4 sm:p-8 ' +
                (wide ? '' : 'max-w-5xl')
            }
        >
            <Head title={title} />
            <div className="flex flex-wrap items-start justify-between gap-3">
                <SectionHeading eyebrow={organisation.name} title={title} />
                <ContextHelp
                    compact
                    topic={{
                        title,
                        description,
                        steps: [
                            'Controleer de organisatie en het geselecteerde project bovenaan.',
                        ],
                        access: 'Je rechten bepalen welke keukeninformatie en acties zichtbaar zijn.',
                    }}
                />
            </div>
            {children}
        </div>
    );
}

export function DietSummary({ diet }: { diet: Diet }) {
    return (
        <div className="space-y-1 text-sm">
            {diet.wishes.length > 0 && (
                <p>
                    {diet.wishes
                        .map((wish) =>
                            wish === 'other' ? diet.otherWish : wishes[wish],
                        )
                        .join(', ')}
                </p>
            )}
            {diet.needs.length > 0 && (
                <ul>
                    {diet.needs.map((item) => (
                        <li key={item.substance + ':' + item.type}>
                            {item.name} ·{' '}
                            {item.type === 'allergy'
                                ? 'Allergie'
                                : 'Intolerantie'}
                        </li>
                    ))}
                </ul>
            )}
            {diet.instruction && (
                <p className="break-words whitespace-pre-wrap">
                    {diet.instruction}
                </p>
            )}
        </div>
    );
}

export function MealDietList({
    people,
    onEdit,
}: {
    people: MealDietPerson[];
    onEdit?: (contact: string) => void;
}) {
    if (people.length === 0) return <p>Geen personen in deze selectie.</p>;

    return (
        <ul className="divide-y">
            {people.map((person) => (
                <li className="py-2" key={person.contactId}>
                    <strong>{person.name}</strong>
                    <DietSummary diet={person} />
                    {person.projectInstruction && (
                        <p className="break-words whitespace-pre-wrap">
                            {person.projectInstruction}
                        </p>
                    )}
                    {onEdit && (
                        <Button
                            variant="ghost"
                            onClick={() => onEdit(person.contactId)}
                        >
                            Wijzigen
                        </Button>
                    )}
                </li>
            ))}
        </ul>
    );
}

export function Feedback({ text }: { text: string | null }) {
    return text ? (
        <p role="alert" className="text-sm text-destructive">
            {text}
        </p>
    ) : null;
}

import { Button } from '@kampilo/ui/components/button';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogTitle,
} from '@kampilo/ui/components/dialog';
import { Input } from '@kampilo/ui/components/input';
import { Label } from '@kampilo/ui/components/label';
import { useState } from 'react';
import { CatalogPicker } from '@/components/contacts/catalog-picker';
import type { ContactReference } from '@/components/contacts/catalog-types';
import { DietFields, selectClass } from './diet-fields';
import { kitchenRequest } from './kitchen-request';
import {
    emptyDiet,
    Feedback,
    type Diet,
    type Organisation,
    type Substance,
} from './shared';

export type RosterPerson = {
    name: string;
    contactId: string;
    revision: string;
    child: boolean;
    defaultPresent: boolean;
    mealChoice: 'unknown' | 'ordinary' | 'vegi';
    changed?: boolean;
    projectInstruction?: string | null;
} & Partial<Diet>;

type ContactDiet = { details: Diet; revision: string | null };

export type PersonResult = {
    person: RosterPerson | null;
    name: string;
    contactDiet: ContactDiet | null;
};

export function RosterPersonDialog({
    organisation,
    projectName,
    base,
    selection,
    editing,
    canFind,
    canEditDiet,
    canUseContactDiet,
    canAttend,
    substances,
    onClose,
    onSaved,
    onFailure,
}: {
    organisation: Organisation;
    projectName: string;
    base: string;
    selection?: { date: string; time: string; label: string };
    editing?: PersonResult;
    canFind: boolean;
    canEditDiet: boolean;
    canUseContactDiet: boolean;
    canAttend: boolean;
    substances: Substance[];
    onClose: () => void;
    onSaved: () => void;
    onFailure: (error: unknown) => void;
}) {
    const [context, setContext] = useState<PersonResult | null>(
        editing ?? null,
    );
    const [contact, setContact] = useState<ContactReference | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [reviewedProfile, setReviewedProfile] = useState<ContactDiet | null>(
        null,
    );
    const [present, setPresent] = useState(true);
    const [choice, setChoice] = useState<RosterPerson['mealChoice']>(
        editing?.person?.mealChoice ?? 'unknown',
    );
    const [defaultPresent, setDefaultPresent] = useState(
        editing?.person?.defaultPresent ?? !selection,
    );
    const [instruction, setInstruction] = useState(
        editing?.person?.projectInstruction ?? '',
    );
    const [fields, setFields] = useState<Diet>({
        wishes: editing?.person?.wishes ?? [],
        needs: editing?.person?.needs ?? [],
        otherWish: editing?.person?.otherWish ?? null,
        instruction: editing?.person?.instruction ?? null,
    });
    const id = context?.person?.contactId ?? (context ? contact?.id : null);
    const fail = (failure: unknown) => {
        onFailure(failure);
        setError(
            failure instanceof Error ? failure.message : 'De actie is mislukt.',
        );
    };

    return (
        <Dialog
            open
            onOpenChange={(open) => {
                if (!open) onClose();
            }}
        >
            <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
                <DialogTitle>
                    {context?.person
                        ? 'Projecteter wijzigen'
                        : 'Persoon toevoegen'}
                </DialogTitle>
                <DialogDescription>
                    {projectName}
                    {selection
                        ? ' · ' + selection.date + ' · ' + selection.label
                        : ''}
                </DialogDescription>
                {!editing && canFind && (
                    <div className="grid gap-2">
                        <Label>Zoek in Connect</Label>
                        <CatalogPicker
                            base={
                                '/organisations/' +
                                organisation.id +
                                '/contact-catalog'
                            }
                            kind="person"
                            value={contact}
                            disabled={busy}
                            onSelect={(value) => {
                                setContact(value);
                                setContext(null);
                                setReviewedProfile(null);
                                setError(null);
                                if (!value) return;
                                setBusy(true);
                                void kitchenRequest<PersonResult>(
                                    base + '/people/' + value.id,
                                )
                                    .then((result) => {
                                        setContext(result);
                                        const prior = result.person;
                                        setChoice(
                                            prior?.mealChoice ?? 'unknown',
                                        );
                                        setDefaultPresent(
                                            prior?.defaultPresent ?? !selection,
                                        );
                                        setInstruction(
                                            prior?.projectInstruction ?? '',
                                        );
                                        setFields({
                                            wishes: prior?.wishes ?? [],
                                            needs: prior?.needs ?? [],
                                            otherWish: prior?.otherWish ?? null,
                                            instruction:
                                                prior?.instruction ?? null,
                                        });
                                    })
                                    .catch(fail)
                                    .finally(() => setBusy(false));
                            }}
                        />
                    </div>
                )}
                <form
                    className="grid gap-4"
                    onSubmit={(event) => {
                        event.preventDefault();
                        if (!id) return;
                        setBusy(true);
                        setError(null);
                        const payload = {
                            revision: context?.person?.revision ?? null,
                            child: context?.person?.child ?? false,
                            mealChoice: choice,
                            ...(canAttend && (!selection || context?.person)
                                ? { defaultPresent }
                                : {}),
                            ...(selection && canAttend && !context?.person
                                ? {
                                      attendance: {
                                          date: selection.date,
                                          time: selection.time,
                                          present,
                                      },
                                  }
                                : {}),
                            ...(canEditDiet
                                ? {
                                      ...fields,
                                      projectInstruction: instruction || null,
                                      ...(reviewedProfile
                                          ? {
                                                contactProfileRevision:
                                                    reviewedProfile.revision,
                                            }
                                          : {}),
                                  }
                                : {}),
                        };
                        void kitchenRequest(
                            base + '/people/' + id,
                            'PUT',
                            payload,
                        )
                            .then(onSaved)
                            .catch(fail)
                            .finally(() => setBusy(false));
                    }}
                >
                    {context && (
                        <>
                            <h3 className="font-semibold">{context.name}</h3>
                            <label className="grid gap-1">
                                Maaltijdkeuze
                                <select
                                    className={selectClass}
                                    value={choice}
                                    onChange={(event) =>
                                        setChoice(
                                            event.target
                                                .value as RosterPerson['mealChoice'],
                                        )
                                    }
                                >
                                    <option value="unknown">
                                        Nog onbekend
                                    </option>
                                    <option value="ordinary">
                                        Gewone maaltijd (Vlees)
                                    </option>
                                    <option value="vegi">Vegi</option>
                                </select>
                            </label>
                            {canAttend &&
                                (selection && !context.person ? (
                                    <label className="flex items-center gap-2">
                                        <input
                                            type="checkbox"
                                            checked={present}
                                            onChange={(event) =>
                                                setPresent(event.target.checked)
                                            }
                                        />
                                        Eet mee bij dit eetmoment
                                    </label>
                                ) : (
                                    <label className="flex items-center gap-2">
                                        <input
                                            type="checkbox"
                                            checked={defaultPresent}
                                            onChange={(event) =>
                                                setDefaultPresent(
                                                    event.target.checked,
                                                )
                                            }
                                        />
                                        Eet standaard mee in dit project
                                    </label>
                                ))}
                            {canEditDiet && (
                                <>
                                    <p className="text-sm text-muted-foreground">
                                        Deze wijzigingen gelden voor dit
                                        project.
                                    </p>
                                    {canUseContactDiet &&
                                        (context.contactDiet ||
                                            context.person?.changed) && (
                                            <Button
                                                type="button"
                                                variant="outline"
                                                onClick={() => {
                                                    if (context.contactDiet) {
                                                        setFields(
                                                            context.contactDiet
                                                                .details,
                                                        );
                                                        setReviewedProfile(
                                                            context.contactDiet,
                                                        );
                                                    } else if (context.person) {
                                                        void kitchenRequest<{
                                                            contactDiet: ContactDiet;
                                                        }>(
                                                            base +
                                                                '/people/' +
                                                                context.person
                                                                    .contactId +
                                                                '?source=contact',
                                                        )
                                                            .then((result) => {
                                                                setFields(
                                                                    result
                                                                        .contactDiet
                                                                        .details,
                                                                );
                                                                setReviewedProfile(
                                                                    result.contactDiet,
                                                                );
                                                            })
                                                            .catch(fail);
                                                    }
                                                }}
                                            >
                                                {context.person?.changed
                                                    ? 'Wijziging nakijken in Connect'
                                                    : 'Voedingsgegevens uit Connect overnemen'}
                                            </Button>
                                        )}
                                    <DietFields
                                        data={fields}
                                        substances={substances}
                                        onChange={setFields}
                                    />
                                    <label className="grid gap-1">
                                        Instructie voor dit project
                                        <Input
                                            maxLength={400}
                                            value={instruction}
                                            onChange={(event) =>
                                                setInstruction(
                                                    event.target.value,
                                                )
                                            }
                                        />
                                    </label>
                                </>
                            )}
                        </>
                    )}
                    <Feedback text={error} />
                    <div className="flex justify-end gap-2">
                        <Button
                            type="button"
                            variant="outline"
                            onClick={onClose}
                        >
                            Annuleren
                        </Button>
                        <Button disabled={!id || busy}>Bewaren</Button>
                    </div>
                </form>
            </DialogContent>
        </Dialog>
    );
}

export type ContactKind = 'person' | 'company' | 'branch';
export type ContactReference = {
    id: string;
    kind: ContactKind;
    displayName: string;
};
export const kindLabels: Record<ContactKind, string> = {
    person: 'Persoon',
    company: 'Bedrijf',
    branch: 'Vestiging',
};

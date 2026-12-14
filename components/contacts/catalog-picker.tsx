import { Button } from '@kampilo/ui/components/button';
import { Input } from '@kampilo/ui/components/input';
import { Label } from '@kampilo/ui/components/label';
import { Search } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { kindLabels } from './catalog-types';
import type { ContactKind, ContactReference } from './catalog-types';

const catalogPanel = 'rounded-xl border border-border bg-card p-5 shadow-sm sm:p-7';

type LookupPage = {
    contacts: { data: ContactReference[]; nextCursor: string | null };
};
export function CatalogPicker({
    base,
    label = 'Zoek in bestaande contacten',
    kind,
    excludeId,
    linkedIds = [],
    value,
    onSelect,
    disabled = false,
}: {
    base: string;
    label?: string;
    kind?: ContactKind;
    excludeId?: string;
    linkedIds?: string[];
    value: ContactReference | null;
    onSelect: (contact: ContactReference | null) => void;
    disabled?: boolean;
}) {
    const id = useId();
    const [search, setSearch] = useState('');
    const [submitted, setSubmitted] = useState<string | null>(null);
    const [page, setPage] = useState<LookupPage['contacts'] | null>(null);
    const [loading, setLoading] = useState(false);
    const [failure, setFailure] = useState<string | null>(null);
    const request = useRef<AbortController | null>(null);
    const sequence = useRef(0);
    useEffect(
        () => () => {
            sequence.current++;
            request.current?.abort();
        },
        [base, kind],
    );
    async function find(cursor?: string) {
        request.current?.abort();
        const controller = new AbortController();
        request.current = controller;
        const current = ++sequence.current;
        setLoading(true);
        setFailure(null);
        setPage(null);
        const term = cursor ? (submitted ?? '') : search.trim();
        setSubmitted(term);
        const query = new URLSearchParams({ search: term });
        if (kind) query.set('kind', kind);
        if (cursor) query.set('cursor', cursor);
        try {
            const response = await fetch(`${base}/lookup?${query}`, {
                headers: {
                    Accept: 'application/json',
                    'X-Requested-With': 'XMLHttpRequest',
                },
                credentials: 'same-origin',
                cache: 'no-store',
                signal: controller.signal,
            });
            if (!response.ok) {
                if (current === sequence.current && !controller.signal.aborted)
                    setFailure(
                        [401, 403, 419].includes(response.status)
                            ? 'Je hebt momenteel geen toegang om contacten te zoeken. Controleer je aanmelding en rechten.'
                            : 'Zoeken is niet gelukt. Probeer opnieuw.',
                    );
                return;
            }
            const result: LookupPage = await response.json();
            if (!Array.isArray(result.contacts?.data))
                throw new Error(
                    'De zoekresultaten zijn niet beschikbaar. Probeer opnieuw.',
                );
            if (current === sequence.current) setPage(result.contacts);
        } catch {
            if (current === sequence.current && !controller.signal.aborted)
                setFailure(
                    'De zoekresultaten zijn niet beschikbaar. Controleer je verbinding en probeer opnieuw.',
                );
        } finally {
            if (current === sequence.current) setLoading(false);
        }
    }
    return (
        <div className="space-y-3">
            <Label htmlFor={id}>{label}</Label>
            <div className="flex gap-2">
                <Input
                    id={id}
                    className="min-h-11"
                    value={search}
                    maxLength={100}
                    disabled={disabled}
                    placeholder="Naam van een persoon of bedrijf"
                    onChange={(event) => {
                        setSearch(event.target.value);
                        setPage(null);
                        setFailure(null);
                        onSelect(null);
                        sequence.current++;
                        request.current?.abort();
                        setLoading(false);
                    }}
                    onKeyDown={(event) => {
                        if (event.key === 'Enter') {
                            event.preventDefault();
                            void find();
                        }
                    }}
                />
                <Button
                    type="button"
                    variant="outline"
                    className="min-h-11"
                    disabled={disabled || loading}
                    onClick={() => void find()}
                >
                    <Search className="size-4" aria-hidden="true" />
                    Zoeken
                </Button>
            </div>
            {value && (
                <p role="status" className="rounded-lg bg-accent p-3 text-sm">
                    Gekozen: <strong>{value.displayName}</strong> ·{' '}
                    {kindLabels[value.kind]}
                </p>
            )}
            {loading && (
                <p role="status" className="text-sm text-muted-foreground">
                    Contacten zoeken…
                </p>
            )}
            {failure && (
                <p role="alert" className="text-sm text-destructive">
                    {failure}
                </p>
            )}
            {page && (
                <div className={`${catalogPanel} space-y-3`}>
                    {page.data.length === 0 && (
                        <p className="text-sm text-muted-foreground">
                            Geen contacten gevonden. Pas je zoekopdracht aan of
                            maak een nieuw contact.
                        </p>
                    )}
                    <ul className="divide-y divide-border">
                        {page.data.map((contact) => (
                            <li
                                key={contact.id}
                                className="flex flex-wrap items-center justify-between gap-3 py-3"
                            >
                                <div className="min-w-0">
                                    <p className="font-medium break-words">
                                        {contact.displayName}
                                    </p>
                                    <p className="text-sm text-muted-foreground">
                                        {kindLabels[contact.kind]}
                                        {linkedIds.includes(contact.id)
                                            ? ' · Al verbonden; je kunt een andere rol toevoegen'
                                            : ''}
                                        {contact.id === excludeId
                                            ? ' · Deze fiche'
                                            : ''}
                                    </p>
                                </div>
                                <Button
                                    type="button"
                                    variant={
                                        value?.id === contact.id
                                            ? 'secondary'
                                            : 'outline'
                                    }
                                    disabled={
                                        disabled || contact.id === excludeId
                                    }
                                    onClick={() => onSelect(contact)}
                                >
                                    {value?.id === contact.id
                                        ? 'Geselecteerd'
                                        : 'Kiezen'}
                                </Button>
                            </li>
                        ))}
                    </ul>
                    {page.nextCursor && (
                        <Button
                            type="button"
                            variant="outline"
                            disabled={loading || disabled}
                            onClick={() =>
                                void find(page.nextCursor ?? undefined)
                            }
                        >
                            Volgende resultaten
                        </Button>
                    )}
                </div>
            )}
        </div>
    );
}

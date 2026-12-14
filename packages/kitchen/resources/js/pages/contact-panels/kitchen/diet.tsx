import { Link } from '@inertiajs/react';
import { Button } from '@kampilo/ui/components/button';
import { DietSummary, type Diet } from '../../shared';

export default function ContactDietPanel({
    data,
}: {
    data: Record<string, unknown>;
}) {
    const diet = data.diet as Diet;
    const href = typeof data.editHref === 'string' ? data.editHref : null;
    return (
        <div className="space-y-3">
            {diet.wishes.length > 0 || diet.needs.length > 0 ? (
                <DietSummary diet={diet} />
            ) : (
                <p className="text-sm text-muted-foreground">
                    Geen voedingsnoden bevestigd.
                </p>
            )}
            {href && (
                <Button asChild variant="outline">
                    <Link href={href}>Voedingsnoden aanpassen</Link>
                </Button>
            )}
        </div>
    );
}

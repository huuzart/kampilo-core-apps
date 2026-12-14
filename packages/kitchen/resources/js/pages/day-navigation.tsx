import { Link } from '@inertiajs/react';
import { Button } from '@kampilo/ui/components/button';
import { Input } from '@kampilo/ui/components/input';

export function DayNavigation({
    date,
    min,
    max,
    previous,
    next,
    href,
    onDate,
}: {
    date: string;
    min: string | null;
    max: string | null;
    previous: string | null;
    next: string | null;
    href: (date: string) => string;
    onDate: (date: string) => void;
}) {
    return (
        <nav
            className="flex flex-wrap items-center gap-2 print:hidden"
            aria-label="Projectdag kiezen"
        >
            {previous ? (
                <Button variant="outline" asChild>
                    <Link href={href(previous)}>Vorige dag</Link>
                </Button>
            ) : (
                <Button variant="outline" disabled>
                    Vorige dag
                </Button>
            )}
            <Input
                aria-label="Projectdag"
                className="w-auto"
                type="date"
                min={min ?? undefined}
                max={max ?? undefined}
                value={date}
                onChange={(event) => {
                    if (
                        event.currentTarget.validity.valid &&
                        event.currentTarget.value
                    ) {
                        onDate(event.currentTarget.value);
                    }
                }}
            />
            {next ? (
                <Button variant="outline" asChild>
                    <Link href={href(next)}>Volgende dag</Link>
                </Button>
            ) : (
                <Button variant="outline" disabled>
                    Volgende dag
                </Button>
            )}
        </nav>
    );
}

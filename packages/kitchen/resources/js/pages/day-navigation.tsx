import { Link } from '@inertiajs/react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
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
            className="flex min-w-0 items-center gap-2 print:hidden"
            aria-label="Projectdag kiezen"
        >
            <Button className="min-h-11 min-w-11 max-sm:px-2" variant="outline" asChild={Boolean(previous)} disabled={!previous}>
                {previous ? <Link href={href(previous)} aria-label="Vorige dag">
                    <ChevronLeft className="sm:hidden" aria-hidden="true" />
                    <span className="hidden sm:inline">Vorige dag</span>
                </Link> : <><ChevronLeft className="sm:hidden" aria-hidden="true" /><span className="sr-only sm:not-sr-only">Vorige dag</span></>}
            </Button>
            <Input
                aria-label="Projectdag"
                className="min-h-11 w-auto min-w-0"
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
            <Button className="min-h-11 min-w-11 max-sm:px-2" variant="outline" asChild={Boolean(next)} disabled={!next}>
                {next ? <Link href={href(next)} aria-label="Volgende dag">
                    <ChevronRight className="sm:hidden" aria-hidden="true" />
                    <span className="hidden sm:inline">Volgende dag</span>
                </Link> : <><ChevronRight className="sm:hidden" aria-hidden="true" /><span className="sr-only sm:not-sr-only">Volgende dag</span></>}
            </Button>
        </nav>
    );
}

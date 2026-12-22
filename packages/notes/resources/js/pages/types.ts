export type Organisation = { id: string; name: string };

export function recordDate(value: string): string {
    return new Date(value).toLocaleString('nl-BE', {
        dateStyle: 'medium',
        timeStyle: 'short',
    });
}

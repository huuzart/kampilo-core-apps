export type Organisation = { id: string; name: string };
export type NotesPermissions = {
    create: boolean;
    update: boolean;
    archive: boolean;
    note_read: boolean;
    note_write: boolean;
};
export type NotesRecord = {
    public_id: string;
    organisation_id: string;
    title: string;
    status: 'active' | 'archived';
    version: number;
    created_at: string;
    updated_at: string;
    internal_note?: string | null;
    internal_note_rich_text?: RichTextValue | null;
};

export function recordDate(value: string): string {
    return new Date(value).toLocaleString('nl-BE', {
        dateStyle: 'medium',
        timeStyle: 'short',
    });
}
import type { RichTextValue } from '@kampilo/ui';

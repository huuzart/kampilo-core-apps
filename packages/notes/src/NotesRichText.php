<?php

namespace Kampilo\Notes;

use Illuminate\Support\Facades\Log;
use Illuminate\Validation\ValidationException;
use Kampilo\Contracts\RichText\RichTextDocument;
use Kampilo\Contracts\RichText\RichTextFailure;
use Kampilo\Contracts\RichText\RichTextLimits;
use stdClass;

final class NotesRichText
{
    /** @return array<string,mixed> */
    public static function values(mixed $value): array
    {
        if ($value === null) {
            return ['internal_note' => null, 'internal_note_rich_text' => null, 'internal_note_rich_text_schema_version' => null];
        }
        try {
            if (! is_array($value)) {
                throw new RichTextFailure('rich_text_envelope');
            }
            $document = RichTextDocument::fromEnvelope($value, 'standard', self::limits());
            $plain = $document->toPlainText();
            if (mb_strlen($plain) > 4000) {
                throw new RichTextFailure('rich_text_plain_projection_limit');
            }

            return ['internal_note' => $plain, 'internal_note_rich_text' => json_encode($document->toEnvelope()['content'], JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE), 'internal_note_rich_text_schema_version' => RichTextDocument::SCHEMA_VERSION];
        } catch (RichTextFailure $error) {
            Log::warning('rich_text.rejected', ['reason' => $error->getMessage(), 'resource' => 'notes.record.internal_note', 'schema_version' => RichTextDocument::SCHEMA_VERSION]);
            throw ValidationException::withMessages(['internal_note_rich_text' => 'De opgemaakte notitie is ongeldig of bevat meer dan 4000 tekens inclusief regeleinden.']);
        }
    }

    /** @return array{internal_note_rich_text:array<string,mixed>|null,internal_note?:string} */
    public static function project(stdClass $row): array
    {
        if ($row->internal_note_rich_text === null) {
            return ['internal_note_rich_text' => null];
        }
        try {
            $content = json_decode($row->internal_note_rich_text, true, 512, JSON_THROW_ON_ERROR);
            if (! is_array($content)) {
                throw new RichTextFailure('rich_text_invalid_storage');
            }
            $document = RichTextDocument::fromEnvelope(['content' => $content, 'schemaVersion' => (int) $row->internal_note_rich_text_schema_version], 'standard', self::limits());
            if (mb_strlen($document->toPlainText()) > 4000) {
                throw new RichTextFailure('rich_text_plain_projection_limit');
            }
        } catch (\JsonException|RichTextFailure) {
            Log::error('rich_text.invalid_storage', ['resource' => 'notes.record.internal_note', 'schema_version' => RichTextDocument::SCHEMA_VERSION]);
            throw new NotesProblem(409, 'note_content_invalid', 'De opgeslagen opgemaakte notitie kan niet veilig worden gelezen.');
        }

        return ['internal_note_rich_text' => $document->toEnvelope(), 'internal_note' => $document->toPlainText()];
    }

    public static function storageFailure(string $operation): never
    {
        Log::error('rich_text.storage_failed', ['resource' => 'notes.record.internal_note', 'operation' => $operation, 'category' => 'database_write_failed']);
        throw new NotesProblem(500, 'note_storage_failed', 'De notitie kan nu niet worden opgeslagen.');
    }

    private static function limits(): RichTextLimits
    {
        return new RichTextLimits(maxTextCharacters: 4000);
    }
}

<?php

declare(strict_types=1);

/** Pure artifact read-back: no application boot, database, HTTP or user content. */
function kampiloRichTextSmoke(string $root): void
{
    $notice = $root.'/public/build/licenses/Rich-Text-Third-Party.txt';
    if (! is_file($notice) || is_link($notice) || filesize($notice) !== 27124
        || hash_file('sha256', $notice) !== '1b6429761c450885b6f67eca5e52b16e4d5f41dd2cd8e22c88528c2bcc3a3262') {
        throw new RuntimeException('ARTIFACT_RICH_TEXT_NOTICE');
    }
    foreach (['basic', 'standard', 'advanced'] as $profile) {
        $document = \Kampilo\Contracts\RichText\RichTextDocument::fromPlainText("<script>synthetic</script>\néén", $profile);
        if ($document->toEnvelope()['schemaVersion'] !== 1 || $document->toPlainText() !== "<script>synthetic</script>\néén"
            || str_contains($document->toHtml(), '<script>') || ! str_contains($document->toHtml('email'), '&lt;script&gt;')) {
            throw new RuntimeException('ARTIFACT_RICH_TEXT_RENDERER');
        }
    }
    try {
        \Kampilo\Contracts\RichText\RichTextDocument::fromEnvelope(['schemaVersion' => 1, 'content' => ['type' => 'doc', 'content' => [['type' => 'image', 'attrs' => ['src' => 'https://example.test/untrusted.png']]]]], 'advanced');
    } catch (\Kampilo\Contracts\RichText\RichTextFailure) {
        return;
    }
    throw new RuntimeException('ARTIFACT_RICH_TEXT_ALLOWLIST');
}

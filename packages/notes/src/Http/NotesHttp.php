<?php

namespace Kampilo\Notes\Http;

use Illuminate\Http\Request;
use Kampilo\Contracts\ExecutionContext;
use Kampilo\Notes\NotesProblem;

trait NotesHttp
{
    private function context(Request $request): ExecutionContext
    {
        $context = $request->attributes->get('kampilo.context');
        if (! $context instanceof ExecutionContext) {
            throw new NotesProblem(404, 'context_required', 'De organisatiecontext is niet beschikbaar.');
        }

        return $context;
    }

    /** @return array{id: string, name: string} */
    private function organisation(Request $request): array
    {
        $organisation = $request->attributes->get('kampilo.organisation');
        $context = $this->context($request);
        if (! is_array($organisation) || ($organisation['id'] ?? null) !== $context->organisationId || ! is_string($organisation['name'] ?? null)) {
            throw new NotesProblem(404, 'context_required', 'De organisatiecontext is niet beschikbaar.');
        }

        return ['id' => $context->organisationId, 'name' => $organisation['name']];
    }

    private function apiVersion(Request $request): int
    {
        $value = $request->header('If-Match');
        if (! is_string($value) || ! preg_match('/\A"([1-9][0-9]{0,8})"\z/D', $value, $matches)) {
            throw new NotesProblem(428, 'version_required', 'If-Match met de geciteerde resourceversie is vereist.');
        }

        return (int) $matches[1];
    }

    /** @param array<string, mixed> $input
     * @param  list<string>  $exclude
     * @return array<string, mixed>
     */
    private function businessInput(array $input, array $exclude = []): array
    {
        foreach ($exclude as $key) {
            unset($input[$key]);
        }

        return $input;
    }
}

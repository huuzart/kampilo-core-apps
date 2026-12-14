<?php

namespace Kampilo\Notes\Http;

use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Validation\ValidationException;
use Kampilo\Notes\NotesProblem;
use Kampilo\Notes\NotesRecords;

final class NotesApiController
{
    use NotesHttp;

    public function __construct(private readonly NotesRecords $records) {}

    public function index(Request $request): JsonResponse
    {
        return $this->validated($request, fn (): JsonResponse => response()->json($this->records->listing($this->context($request), $request->query())));
    }

    public function show(Request $request, string $organisation, string $record): JsonResponse
    {
        return $this->validated($request, function () use ($request, $record): JsonResponse {
            if (array_diff(array_keys($request->query()), ['includeRichText']) !== []) {
                throw ValidationException::withMessages(['input' => 'De aanvraag bevat een onbekend of niet toegestaan veld.']);
            }
            $request->validate(['includeRichText' => ['sometimes', 'boolean']]);

            return $this->resource($this->records->detail($this->context($request), $record, $request->boolean('includeRichText')));
        });
    }

    public function store(Request $request): JsonResponse
    {
        return $this->validated($request, fn (): JsonResponse => $this->resource(
            $this->records->create($this->context($request), $request->all(), (string) $request->header('Idempotency-Key', '')), 201));
    }

    public function update(Request $request, string $organisation, string $record): JsonResponse
    {
        return $this->validated($request, fn (): JsonResponse => $this->resource(
            $this->records->update($this->context($request), $record, $request->all(), $this->apiVersion($request))));
    }

    public function destroy(Request $request, string $organisation, string $record): JsonResponse
    {
        if ($request->all() !== []) {
            throw new NotesProblem(422, 'invalid_input', 'Deze lifecycle-operatie aanvaardt geen payloadvelden.');
        }

        return $this->resource($this->records->archive($this->context($request), $record, $this->apiVersion($request)));
    }

    /** @param array<string, mixed> $record */
    private function resource(array $record, int $status = 200): JsonResponse
    {
        return response()->json(['data' => $record], $status, ['ETag' => '"'.$record['version'].'"']);
    }

    private function validated(Request $request, \Closure $operation): JsonResponse
    {
        try {
            return $operation();
        } catch (ValidationException $exception) {
            return response()->json([
                'type' => 'urn:kampilo:problem:validation_failed', 'title' => 'De aanvraag bevat ongeldige invoer.',
                'status' => 422, 'code' => 'validation_failed', 'request_id' => $this->context($request)->requestId,
                'errors' => $exception->errors(),
            ], 422, ['Content-Type' => 'application/problem+json']);
        }
    }
}

<?php

namespace Kampilo\Notes\Http;

use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;
use Illuminate\Validation\ValidationException;
use Inertia\Inertia;
use Inertia\Response;
use Kampilo\Contracts\Authorization;
use Kampilo\Notes\NotesProblem;
use Kampilo\Notes\NotesRecords;

final class NotesWebController
{
    use NotesHttp;

    public function __construct(private readonly NotesRecords $records, private readonly Authorization $authorization) {}

    public function index(Request $request): Response
    {
        if (!$request->query() && app()->bound(\Kampilo\Contracts\GroupDirectory::class)) {
            return app(KnowledgeController::class)->home($request, $this->authorization);
        }
        $filters = $request->query();

        return Inertia::render('notes/index', [
            'organisation' => $this->organisation($request),
            'records' => $this->records->listing($this->context($request), $filters),
            'filters' => ['search' => $filters['search'] ?? '', 'status' => $filters['status'] ?? 'active'],
            'permissions' => $this->records->permissions($this->context($request)),
        ]);
    }

    public function show(Request $request, string $organisation, string $record): Response
    {
        return Inertia::render('notes/show', [
            'organisation' => $this->organisation($request),
            'record' => $this->records->detail($this->context($request), $record, true),
            'permissions' => $this->records->permissions($this->context($request)),
        ]);
    }

    public function create(Request $request): Response
    {
        $this->authorization->require($this->context($request), NotesRecords::APP, 'notes.records.create');
        $this->authorization->require($this->context($request), NotesRecords::APP, 'notes.records.read');

        return Inertia::render('notes/form', [
            'organisation' => $this->organisation($request), 'mode' => 'create', 'record' => null,
            'permissions' => $this->records->permissions($this->context($request)),
        ]);
    }

    public function edit(Request $request, string $organisation, string $record): Response
    {
        $this->authorization->require($this->context($request), NotesRecords::APP, 'notes.records.update');

        return Inertia::render('notes/form', [
            'organisation' => $this->organisation($request), 'mode' => 'edit',
            'record' => $this->records->detail($this->context($request), $record, true),
            'permissions' => $this->records->permissions($this->context($request)),
        ]);
    }

    public function store(Request $request): RedirectResponse
    {
        return $this->write($request, function () use ($request): array {
            $request->validate(['idempotency_key' => ['required', 'string', 'min:16', 'max:128']]);

            return $this->records->create($this->context($request),
                $this->businessInput($request->all(), ['_token', '_method', 'idempotency_key']), (string) $request->input('idempotency_key'));
        });
    }

    public function update(Request $request, string $organisation, string $record): RedirectResponse
    {
        return $this->write($request, fn (): array => $this->records->update($this->context($request), $record,
            $this->businessInput($request->all(), ['_token', '_method', 'version']), $this->webVersion($request)));
    }

    public function destroy(Request $request, string $organisation, string $record): RedirectResponse
    {
        return $this->write($request, function () use ($request, $record): array {
            if ($this->businessInput($request->all(), ['_token', '_method', 'version']) !== []) {
                throw ValidationException::withMessages(['input' => 'Deze lifecycle-operatie aanvaardt geen payloadvelden.']);
            }

            return $this->records->archive($this->context($request), $record, $this->webVersion($request));
        });
    }

    private function webVersion(Request $request): int
    {
        $validated = $request->validate(['version' => ['required', 'integer', 'min:1', 'max:999999999']]);

        return (int) $validated['version'];
    }

    private function write(Request $request, \Closure $operation): RedirectResponse
    {
        try {
            $record = $operation();

            return redirect()->route('notes.show', ['organisation' => $this->context($request)->organisationId, 'record' => $record['public_id']]);
        } catch (NotesProblem $exception) {
            if (! in_array($exception->getStatusCode(), [409, 412, 428], true)) {
                throw $exception;
            }
            $key = str_starts_with($exception->problemCode, 'idempotency') ? 'idempotency_key' : 'version';

            return back()->withInput($request->except(['_token', '_method']))->withErrors([$key => $exception->getMessage()]);
        }
    }
}

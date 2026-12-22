<?php

namespace Kampilo\Notes\Http;

use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Inertia\Inertia;
use Inertia\Response;
use Kampilo\Contracts\Authorization;
use Kampilo\Notes\Knowledge;
use Kampilo\Notes\NotesRecords;

final class KnowledgeController
{
    use NotesHttp;

    public function home(Request $request, Authorization $auth): Response
    {
        $auth->require($this->context($request), NotesRecords::APP, 'notes.records.read');
        return Inertia::render('notes/index', ['organisation' => $this->organisation($request)]);
    }

    public function read(Request $request, Knowledge $knowledge): JsonResponse
    {
        $input = $request->validate(['id' => 'sometimes|uuid', 'q' => 'nullable|string|max:120', 'revision' => 'sometimes|uuid']);
        return response()->json($knowledge->read($this->context($request), $input))->header('Cache-Control', 'private, no-store');
    }

    public function write(Request $request, Knowledge $knowledge): JsonResponse
    {
        $data = $request->validate([
            'id' => 'required|uuid', 'action' => 'required|in:create,save,publish,revert,move,access,archive,restore,star,seen',
            'parent' => 'nullable|uuid', 'version' => 'sometimes|integer|min:1', 'position' => 'sometimes|integer|min:0|max:1000000',
            'title' => 'nullable|string|max:160', 'icon' => 'nullable|string|max:32', 'owner' => 'nullable|string|max:255',
            'labels' => 'nullable|string|max:255', 'article' => 'sometimes|array', 'revision' => 'sometimes|uuid',
            'projectId' => 'sometimes|nullable|uuid',
            'source' => 'missing', 'sourceVersion' => 'missing', 'rules' => 'sometimes|array|max:500',
            'adopt' => 'sometimes|boolean', 'confirm' => 'sometimes|string|size:64', 'star' => 'sometimes|boolean',
        ]);
        if (!in_array($data['action'], ['create','star','seen'], true)) {
            $data['version'] = $this->apiVersion($request);
        }
        return response()->json($knowledge->write($this->context($request), $data))->header('Cache-Control', 'private, no-store');
    }
}

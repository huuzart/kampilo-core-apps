<?php

namespace Kampilo\Kitchen\Http;

use Illuminate\Http\Request;
use Inertia\Inertia;
use Kampilo\Contracts\ExecutionContext;
use Kampilo\Contracts\ProjectWorkspace;
use Kampilo\Kitchen\KitchenAccess;
use Kampilo\Kitchen\RetentionReview;
use Symfony\Component\HttpFoundation\Response;

final class RetentionController
{
    public function __construct(private RetentionReview $review, private ProjectWorkspace $workspace) {}

    public function index(Request $request): Response
    {
        $context = $this->context($request);
        $input = $request->validate(['view' => ['nullable', 'in:contact,project'], 'after' => ['nullable', 'uuid']]);
        $view = $input['view'] ?? 'contact';
        $data = $this->review->listing($context, $view, $input['after'] ?? null) + ['view' => $view];
        if ($request->routeIs('kitchen.api.*')) {
            return response()->json($data);
        }
        Inertia::encryptHistory();

        return Inertia::render('kitchen/retention', $data + [
            'organisation' => $request->attributes->get('kampilo.organisation'),
            'appWorkspace' => $this->workspace->menu($context, KitchenAccess::APP, null, 'kitchen.web.retention.index'),
        ])->toResponse($request);
    }

    public function renew(Request $request, string $organisation, string $kind, string $resource): Response
    {
        abort_unless($request->expectsJson() || $request->routeIs('kitchen.api.*'), 406);
        $input = $request->validate(['expiresOn' => ['required', 'date_format:Y-m-d']]);
        $this->review->renew($this->context($request), $kind, $resource, $input['expiresOn']);

        return response()->noContent();
    }

    private function context(Request $request): ExecutionContext
    {
        $context = $request->attributes->get('kampilo.context');
        abort_unless($context instanceof ExecutionContext, 404);

        return $context;
    }
}

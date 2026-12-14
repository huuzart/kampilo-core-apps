<?php

namespace Kampilo\Notes;

use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Kampilo\Contracts\ExecutionContext;
use Symfony\Component\HttpKernel\Exception\HttpException;

final class NotesProblem extends HttpException
{
    public function __construct(int $status, public readonly string $problemCode, string $message)
    {
        parent::__construct($status, $message);
    }

    public function render(Request $request): ?JsonResponse
    {
        if (! $request->expectsJson() && ! $request->is('api/*')) {
            return null;
        }
        $context = $request->attributes->get('kampilo.context');

        return response()->json([
            'type' => 'urn:kampilo:problem:'.$this->problemCode,
            'title' => $this->getMessage(),
            'status' => $this->getStatusCode(),
            'code' => $this->problemCode,
            'request_id' => $context instanceof ExecutionContext ? $context->requestId : null,
        ], $this->getStatusCode(), ['Content-Type' => 'application/problem+json']);
    }
}

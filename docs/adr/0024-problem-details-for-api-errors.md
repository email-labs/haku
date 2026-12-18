# Management API errors are RFC 9457 problems

Every management API error is an `application/problem+json` body as [RFC 9457](https://www.rfc-editor.org/rfc/rfc9457.html) defines, declared in `@haku/contract` with Effect's `HttpApiError.Problem`. Developers get a documented standard instead of a Haku format, and Effect already implements it: each problem is still a tagged error that `Effect.catchTag` catches, with `_tag` kept off the wire. Effect's `HttpApiMiddleware.ProblemDetails`, with `includeDetails` on, gives validation failures the same form and lists each invalid field.

Callers tell errors apart by `type`, a permanent URL that documents the problem. Every response carries its Request ID in `X-Request-Id`, successes included, so Effect's middleware is used unmodified.

## Considered Options

- **Effect's plain HTTP API errors**, used first for Storage Quotas. Their body is only `{"_tag":"NotFound"}`, with no explanation and no invalid fields.
- **A Haku error object** with `_tag`, `message` and `requestId`. As capable, but every client would have to learn it.

## Consequences

- A problem's `type` is part of the API. Its domain must be chosen before the SDK is published ([#279](https://github.com/email-labs/haku/issues/279)).
- The Storage Quota endpoints move to problems.
- A conflict with a resource the caller owns carries `existingId`. One with a resource it does not own never says whose it is.

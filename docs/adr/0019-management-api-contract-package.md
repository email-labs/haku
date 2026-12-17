# The management API contract is its own Apache-2.0 package

The management API's Effect HttpApi declaration lives in `packages/contract` (`@haku/contract`), licensed Apache-2.0. `apps/api` implements it, `packages/sdk` infers its clients from it, and the CLI uses `@haku/sdk`'s Effect client. The declaration is the core of the API, but it cannot live in `apps/api`: `HttpApiClient.make` needs the declaration's runtime schemas, not only its types, so the Apache-2.0 SDK would ship AGPL code, and every application using it would take on AGPL obligations ([ADR 0003](0003-agpl-with-apache-sdk.md)).

## Considered Options

- **The declaration in `apps/api`.** Keeps the API's core next to its handlers, but makes the SDK ship AGPL code and makes a library depend on an application. It would need part of `apps/api` relicensed as Apache-2.0.
- **The declaration in `packages/sdk`.** Haku's first contract, Storage Quotas, started this way. One package to publish, but the AGPL server depends on the client package to get its own routes, and mixing contract and client invites non-public declarations (as Storage Quotas did with billing) into the published SDK.

## Consequences

- `packages/contract` is Apache-2.0, like `packages/sdk`, and holds only the public management API. The Haku Cloud billing HttpApi declaration lives in `apps/api` (AGPL, never published), never in `@haku/contract`, `@haku/sdk` or the management OpenAPI document.
- A published SDK depends on an exact contract version, so a contract change releases both. How the two are published and versioned is settled with API versioning ([#279](https://github.com/email-labs/haku/issues/279)).

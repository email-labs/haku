# haku. / stack

**The technology behind email infrastructure, without the infrastructure.**

---

## Purpose

This document is the register of the technologies Haku uses, how settled each choice is, and the constraints on it. It answers one question: may I use this, and can it change? How the system is shaped is in the [architecture](architecture.md), and open decisions are [issues](https://github.com/email-labs/haku/issues).

- **Decided** means recorded in an ADR, and changed only by a new ADR.
- **Direction** means an established preference that has not needed an ADR.
- **Candidate** means a suggested implementation, reviewed before adoption for maintenance, license, protocol coverage and target compatibility.

Once a workspace exists, its manifest is the source of truth for versions. This register keeps only what a manifest cannot say: the status, the reason and the constraints.

## At a glance

| Layer | Technology | Status |
| --- | --- | --- |
| Mail engine | Rust, with a portable core | Decided ([ADR 0004](adr/0004-portable-mail-engine-core.md)) |
| Control plane | TypeScript with Effect | Decided ([ADR 0001](adr/0001-effect-for-the-control-plane.md)) |
| Management API | Effect HttpApi | Decided ([ADR 0001](adr/0001-effect-for-the-control-plane.md), [ADR 0019](adr/0019-management-api-contract-package.md)) |
| Console | React, TanStack Start (client-rendered build served as static files by `api`, no SSR) | Direction |
| Platform authentication | Better Auth | Decided ([ADR 0018](adr/0018-administrator-owns-every-organization.md)) |
| Platform registry and job queue | PostgreSQL | Decided ([ADR 0009](adr/0009-postgresql-job-queue-with-instance-outbox.md)) |
| Instance databases | SQLite; Cloudflare D1 and Turso as equal managed backends | Decided ([ADR 0002](adr/0002-provider-agnostic-instance-metadata.md)), managed backends not yet validated |
| Message storage | Filesystem or S3-compatible storage | Direction |
| Managed message storage | Cloudflare R2 | Direction |
| Managed execution | Cloudflare Workers | Candidate |
| Native execution | Tokio, containers | Direction |
| Self-hosting | Docker Compose | Direction |
| Outbound delivery | Authenticated external SMTP first and opt-in direct-to-MX relay for self-hosted Haku; managed relay pool with sending controls for Haku Cloud | Decided ([ADR 0005](adr/0005-relay-pool-with-sending-controls.md), [ADR 0013](adr/0013-external-smtp-and-opt-in-direct-relay.md)) |
| License | AGPL-3.0-only; Apache-2.0 for `packages/sdk`, `packages/contract`, `packages/id` and `crates/id` | Decided ([ADR 0003](adr/0003-agpl-with-apache-sdk.md), [ADR 0019](adr/0019-management-api-contract-package.md), [ADR 0020](adr/0020-prefixed-typeid-identifiers.md)) |

## Control plane

| Concern | Technology | Status |
| --- | --- | --- |
| Effects, errors and validation | Effect 4, including Effect Schema | Decided |
| Management API | Effect HttpApi (`effect/http-api`), declared in `packages/contract` | Decided ([ADR 0001](adr/0001-effect-for-the-control-plane.md), [ADR 0019](adr/0019-management-api-contract-package.md)) |
| UI | React | Candidate |
| Routing and application framework | TanStack Start, client-rendered build for the console served as static files by `api` (no SSR) | Direction; keeps file routing and the same framework as `apps/www` |
| Website framework | TanStack Start, prerendered to static output in `apps/www` | Candidate; the site is built as static HTML |
| Website hosting | Cloudflare Workers static assets, deployed from `main` with Wrangler 4.173.1 (exact, a dev dependency of `apps/www`) at the account's `workers.dev` address, with `X-Robots-Tag: noindex` until a permanent domain exists | Candidate; the host and the address are recorded in [#173](https://github.com/email-labs/haku/issues/173) and change with one config edit |
| Website pages | MDX through `@mdx-js/rollup`, as a Vite plugin; each `.mdx` page is a route component | Candidate |
| Server state | TanStack Query 5.108.9 (`@tanstack/react-query`, MIT), over the SDK's Promise client | Direction; used by `apps/console` |
| UI primitives | Base UI | Candidate |
| Styling | Tailwind CSS | Candidate |
| Components | shadcn, Base UI style, generated into `packages/ui` (`@haku/ui`) with the shadcn CLI | Candidate |
| Typeface | Ioskeley Mono v2.2.0 (SIL OFL 1.1) for all text, self-hosted in `packages/ui/src/fonts` from the release's `IoskeleyMono-Web.zip` (weights 300, 400, 500 and 700 only); no npm package exists | Candidate |
| Icons | Carbon (`@carbon/icons-react` 11.93.0 exact, Apache-2.0), behind `Glyph` | Decided ([icon design](design.md#feel)); it depends on `@ibm/telemetry-js`, whose install script must stay blocked (Bun blocks it unless the package is trusted) |
| Syntax highlighting | Shiki 4.6.1 (JavaScript regex engine, a few grammars), behind `CodeBlock` in `@haku/ui` | Candidate |
| Charts | Recharts 3.8.0 (exact), behind the shadcn `chart` primitive and `BarChart` in `@haku/ui` | Candidate; the shadcn chart component is built on it. It adds a sizeable bundle (D3 helpers, about 100 KB gzipped), so load chart screens lazily |
| Third-party component registry | Kibo UI, through the shadcn CLI | Candidate |
| Command menu | cmdk, through shadcn `command` | Candidate |
| Dithered components | dithercn, through the shadcn CLI (`@dithercn`) | Candidate; MIT, copied in and modified, with its notice in `packages/ui/THIRD_PARTY_NOTICES.md` ([research](research/dithercn-licence.md)) |
| Toasts | Sonner, through shadcn `sonner` | Candidate |
| Class helpers and animations | `cn`, `class-variance-authority`, `tw-animate-css`, as generated by shadcn | Candidate |
| Authentication | Better Auth, mounted as a plain request handler, with its Drizzle adapter, organization plugin, API key plugin and magic link plugin, and its own client in the console | Decided ([ADR 0018](adr/0018-administrator-owns-every-organization.md), [ADR 0023](adr/0023-organization-api-keys.md)) |
| Transactional Email | nodemailer 10.6.11 (exact, MIT-0), behind `Mailer` in `apps/api` | Direction; it has no dependencies of its own, ships its types, runs on Bun and does implicit TLS, STARTTLS and login. emailjs would do too, and `@upyo/smtp` sends in the clear by default |
| Database access | Drizzle ORM's Effect client: schema and migrations in Drizzle, queries through `@effect/sql-pg` | Direction |
| CLI | Effect CLI (`effect/cli`) on the SDK's Effect client, compiled with `bun build --compile` | Candidate |
| Package management | bun workspaces | Direction |
| Formatting | oxfmt | Direction |
| Linting | oxlint with type-aware rules, and `@effect/tsgo` | Direction |
| Class linting | `eslint-plugin-better-tailwindcss` 4.12.0 (exact), loaded by oxlint 1.96.0 as a JS plugin | Candidate; oxlint's `jsPlugins` support is alpha and not subject to semver, so plugin and oxlint are upgraded together ([research](research/tailwind-design-lint.md)) |
| UI tests | Vitest 5.1.2, `@testing-library/react` 16.3.3 with `@testing-library/dom` 10.4.2, and jsdom 31.3.0, in `packages/ui`, `apps/www` and `apps/console` | Candidate; they check `Text`, run the lint over fixtures, and cover what the console's browser tests cannot reach |
| Browser tests | Playwright 1.66.0 (`@playwright/test`, Apache-2.0) with `@axe-core/playwright` 4.14.1 (MPL-2.0), exact and development only, in `apps/console/e2e` against Docker Compose | Direction |

Constraints:

- The control plane pins Effect, its PostgreSQL adapter and the matching Drizzle ORM and Drizzle Kit releases exactly while their integration matures.
- `better-auth`, `@better-auth/core` and `@better-auth/api-key` are pinned exactly, at one version, because Haku's fixed owners and closed routes depend on their hooks, and reading a Sign-in Link on how the magic link plugin stores it. Its Drizzle adapter awaits promises, which Drizzle's Effect client does not return, so it gets its own small pool through Bun's built-in PostgreSQL client. Where its writes must share a transaction with Haku's, as in first-run setup, it gets a client from Drizzle's `pg-proxy` driver instead, which runs each query on the Effect client's transaction. Keep its `experimental.joins` off: it needs Drizzle's older relations.
- nodemailer is built with `requireTLS`, because by default it sends the password and the email in the clear to a server without STARTTLS. Its options come from Haku's own reading of `HAKU_SMTP_URL`, never from the URL itself, where it would accept ones that turn TLS off.
- Zod is never imported by Haku code ([ADR 0001](adr/0001-effect-for-the-control-plane.md)).
- The CLI is TypeScript so it shares the SDK, inferred from `packages/contract`, with the console instead of keeping a second API client.
- A plain bun workspace is enough; no build orchestrator.
- `apps/www` pins Wrangler exactly, because its deploy behavior is the site's release. The address and `noindex` live in `apps/www/wrangler.jsonc` and `apps/www/public/_headers`; no page links to the provisional address. Production deployment from `main` is intended to run through the Cloudflare GitHub integration. It builds a preview of the site for other branches, which the `previews` block in `wrangler.jsonc` allows.
- `packages/ui` pins oxlint, `eslint-plugin-better-tailwindcss` and its test tools exactly. The lint fixtures in `packages/ui/test` fail the build if an upgrade silently disables a rule.

## Mail engine

| Concern | Technology | Status |
| --- | --- | --- |
| Toolchain | Rust, pinned in `rust-toolchain.toml` | Decided |
| Dependency checks | `cargo-deny`, pinned in the [Rust workflow](../.github/workflows/rust.yml) | Direction |
| IMAP | `imap-types` and `imap-codec`, with Haku's own session; `imap-next` is not needed | Direction |
| SMTP protocol | Haku's own copy of `smtp-proto` 0.2.5, keeping its notices | Direction |
| JMAP | Built in this repository | Direction |
| MIME parsing | `mail-parser` | Direction |
| Mail composition | `mail-builder` 0.4, with default features disabled | Direction |
| Unicode normalization | `unicode-normalization` | Direction; NFC for JMAP header text |
| SPF, DKIM, DMARC, ARC and iprev | `mail-auth` (`aws-lc-rs`, `arc`) in `crates/auth`, paired directly with `aws-lc-rs` for RSA key generation and RFC 5280 SPKI export and `rustls-pki-types` for PEM/DER decoding | Direction ([native DKIM trial](https://github.com/email-labs/haku/issues/64#issuecomment-7542463803)) |
| Unix signals | rustix for Edge to raise SIGHUP in its own process | Direction |
| Native async runtime | Tokio | Direction |
| Native HTTP services | Axum | Direction |
| HTTP client | reqwest for service requests, or a target-specific fetch adapter | Direction |
| Relay HTTP delivery | Tokio TCP with `http` for authority validation and `httparse` for bounded HTTP/1.1 response parsing. Worker keeps the read half available through upload write failures and waits for `100 Continue` before sending the prepared Message. | Direction |
| TLS | rustls with the aws-lc-rs provider, for Compute’s PostgreSQL connection and, through tokio-rustls, Edge’s protocol services | Direction |
| Test certificates | rcgen 0.13, in tests only; 0.14 would add a second `base64` | Direction |
| Serialization | serde and JSON for the internal Compute and Relay APIs | Direction |
| Credential cache fingerprints | HMAC-SHA-256 from RustCrypto in Compute | Direction |
| Message and delivery hashing | `aws-lc-rs` in `crates/storage` for SHA-256 hashing of Message Objects and Delivery Fingerprints | Direction |
| Errors | thiserror in libraries, anyhow in services | Direction |
| Logging and tracing | tracing, tracing-subscriber (`json` and `env-filter`), set up by `crates/telemetry` | Direction |
| Databases | sqlx for PostgreSQL and bundled SQLite | Direction |
| Relay DNS resolution | `hickory-resolver` (`system-config` and `tokio`) for MX and address lookups, configured with the same timeout, cache size and minimum TTLs as Compute's DNS in `haku-auth`, so answers are cached for their records' TTLs | Direction |
| Outbound SMTP | `mail-send` 0.7.0 in `crates/delivery`, with AWS-LC and TLS 1.2 support and default features disabled. Haku owns the streaming DATA writer. Worker and Relay share the native client. | Direction ([scripted trial](https://github.com/email-labs/haku/issues/60#issuecomment-7526058718)) |
| Cloudflare execution | workers-rs | Candidate |

Compute uses [mail-builder 0.4](https://docs.rs/mail-builder/0.4.4/mail_builder/) for MIME composition after evaluating its Unicode header encoding, plain and HTML alternatives, multipart boundaries and binary attachments. The MIT-or-Apache-2.0 release adds no transitive dependencies with default features disabled. Haku supplies Date and Message-ID, validates header inputs, normalizes body line endings, picks the transfer encoding of uploaded parts and verifies that the composed bytes are 7-bit lines before storage, because the library can keep a bare CR or NUL in 7-bit text and base64-encodes `message/rfc822`. One limitation remains: it writes non-ASCII display names and file names as encoded words inside quotes, which [RFC 2047](https://www.rfc-editor.org/rfc/rfc2047#section-5) disallows but common clients decode. Composition runs in native Compute, so the portable core keeps its existing dependency graph.

The protocol choices come from the [library research](research/mail-protocol-libraries.md) and the [JMAP research](research/jmap.md).

Constraints:

- The IMAP libraries are pinned exactly, because their behavior is Haku's protocol behavior, and they stay behind Haku's own interfaces.
- `crates/core`, `crates/protocol` and `crates/id` (`haku-id`, without its default `generate` feature) take no dependency on Tokio, native networking, TLS or database drivers, and CI builds them for `wasm32-unknown-unknown` ([ADR 0004](adr/0004-portable-mail-engine-core.md)). WebAssembly support is checked by compiling only, not yet by running.
- Every dependency has a license compatible with AGPL-3.0 ([ADR 0003](adr/0003-agpl-with-apache-sdk.md)).
- Haku uses mature parsers and protocol libraries where they meet its needs, and writes the session and mailbox behavior around them.
- Keep `mail-send` inside the shared native SMTP implementation. Haku controls the DATA terminator so Worker can record a possible handoff before the SMTP server can accept the Message. [Delivery adapters](architecture.md#delivery-adapters)
- Native DKIM signing on Compute uses `mail-auth` with `default-features = false, features = ["aws-lc-rs", "arc"]`, `aws-lc-rs` for RSA key generation and RFC 5280 SPKI export for DNS `p=`, and `rustls-pki-types` for PEM/DER decoding. Keep `mail-auth`'s `generate` and `rust-crypto` features disabled on native Compute so `rsa 0.9` stays out of the dependency tree. [Native DKIM trial](https://github.com/email-labs/haku/issues/64#issuecomment-7542463803) · [RUSTSEC-2023-0071](https://rustsec.org/advisories/RUSTSEC-2023-0071)

## Operations

| Concern | Technology | Status |
| --- | --- | --- |
| Mail credentials | Argon2id password hashing | Direction |
| Transport security | TLS, with certificate files the Administrator provides | Direction |
| Secrets | The deployment's secret store; none in the repository | Direction |
| Observability | OpenTelemetry, structured logs, Prometheus-compatible metrics where useful | Candidate |
| Backups | Consistent instance snapshots and message manifests | Candidate |
| Packaging | OCI images, multi-stage builds | Candidate |
| CI | GitHub Actions ([checks](../CONTRIBUTING.md#checks)) | Direction |
| JMAP conformance | `jmapio/jmap-test-suite`, pinned in [`jmap-test-suite.commit`](../deploy/docker/jmap-test-suite.commit) (unlicensed, not vendored) | Direction |
| Local integration | Docker Compose | Direction |
| Dependency updates | Dependabot, weekly, for bun (`bun.lock`), Cargo, the Docker images in `deploy/docker` and GitHub Actions, configured in [`dependabot.yml`](../.github/dependabot.yml). It ignores the control-plane pins until [#137](https://github.com/email-labs/haku/issues/137) relaxes them, so those are upgraded by hand, and aws-lc-rs 1.20 and later until `mail-auth` builds the same `aws-lc-sys` version | Direction. Renovate was not chosen; Dependabot reads `bun.lock` but not the binary `bun.lockb` |

---

**haku.** · Open source. Isolated by design. On demand.

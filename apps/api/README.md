# Seed a mail account

The seed is a fixture for development and tests. To install Haku, use
[Docker Compose](../../deploy/docker/README.md) and [set it up](#set-up-a-fresh-install)
in the console.

Run `bun install` from the repository root. Start a PostgreSQL database and set
`HAKU_REGISTRY_URL` to its URL with a role that can create tables and views.
Apply the registry migrations from the repository root.

```sh
bun run --filter @haku/api db:migrate
```

Start Compute in another terminal. Its PostgreSQL role needs `SELECT` on
`domain_routes` and access to the PostgreSQL database and schema.

| Compute setting | Value |
| --- | --- |
| `HAKU_REGISTRY_URL` | PostgreSQL URL for Compute's read-only role |
| `HAKU_COMPUTE_BIND` | Private listener address, for example `127.0.0.1:8081` |
| `HAKU_INSTANCE_DIRECTORY` | Path to a private, persistent data directory writable by Compute |
| `HAKU_CONTROL_PLANE_SECRET` | Shared random token, generated with `openssl rand -hex 32` |
| `HAKU_EDGE_SECRET` | Edge's own random token, generated the same way |
| `HAKU_EDGE_HOSTNAME` | Same hostname as Edge. Compute uses it as the expected MX host, for example `mx.example.test` |
| `HAKU_WORKER_SECRET` | A separate random token shared with Worker, generated the same way |
| `HAKU_MAX_MESSAGE_SIZE` | Optional; largest message in octets, 25 MB by default |
| `HAKU_MAIL_ACCOUNT_DAILY_RECIPIENT_LIMIT` | Optional, rolling per-Mail Account recipient quota. Defaults to 500. |
| `HAKU_INSTANCE_DAILY_RECIPIENT_LIMIT` | Optional, rolling per-Instance recipient quota. Defaults to 5,000. |
| `HAKU_DKIM_KEY_ENCRYPTION_KEY` | Optional; 64 hexadecimal digits that seal DKIM private keys. DKIM changes are refused without it |
| `HAKU_DNS_SERVER` | Optional. `address:port` of the name server for every DNS Record Check. Defaults to the system's name servers. |
| `HAKU_MAX_RETRY_WINDOW_DAYS` | Optional; longest a Message is retried, 5 days by default |
| `HAKU_DKIM_TRANSIT_MARGIN_DAYS` | Optional; extra days a replaced DKIM record stays published, 7 by default |

```sh
cargo run --bin haku-compute
```

In the seed terminal, keep the same PostgreSQL database in `HAKU_REGISTRY_URL`,
with a role that can select and insert instances and domains. Set these
additional variables before running the seed.

| Seed setting | Value |
| --- | --- |
| `HAKU_COMPUTE_URL` | Private HTTP origin or HTTPS origin terminating TLS for Compute |
| `HAKU_CONTROL_PLANE_SECRET` | Same token as Compute |
| `HAKU_SEED_INSTANCE_ID` | Instance ID, reused on retries |
| `HAKU_SEED_MAIL_ADDRESS` | Mail account address on a domain the operator controls |
| `HAKU_SEED_MAIL_PASSWORD` | Initial mail password, up to 1024 UTF-8 bytes |

Generate the Instance ID once, from `packages/id`:

```sh
bun -e 'import { InstanceId } from "./src/index.ts"; console.log(InstanceId.make())'
```

Then run the seed:

```sh
bun run --filter @haku/api seed
```

On the first run for an instance, run from a terminal, the seed asks for the
Instance storage limit and the Mail Account default, suggesting 10 GiB and 1 GiB.
Press Enter to accept a suggestion, answer with a size such as `500MiB` or a byte
count, or answer `unlimited`. For unattended setup, pass the limits as flags,
or set `HAKU_SEED_STORAGE_LIMIT` and `HAKU_SEED_MAIL_ACCOUNT_STORAGE_DEFAULT`,
which skip their questions. A flag takes precedence over its setting:

```sh
bun run --filter @haku/api seed --limit 10GiB --mail-account-default 1GiB
bun run --filter @haku/api seed --limit unlimited --mail-account-default unlimited
```

A first run with no terminal fails unless both limits are given, so an instance is
never created unlimited by accident; pass `unlimited` to choose no limit. A rerun for
an instance that already exists never asks and needs no limits. A flag always applies,
including on a rerun. Change the limits later with
[`haku storage-quota set`](#manage-storage-quotas).

The seed also saves the limits as the deployment's default Storage Quotas, which
every new Instance starts with. A rerun without limits leaves the saved defaults
alone, and a rerun with one limit changes only that default. Until both have been
saved, creating an Instance through the API is refused.

The Administrator becomes an owner of the seed Instance's Organization. If no User
exists yet, [setup](#set-up-a-fresh-install) makes them one.

The operator admits the seed domain to routing. Compute creates the local
instance database on first use. If Compute is unavailable after the registry
write, rerun with the same instance and address once it is available. The seed
keeps the original password on retries and rejects domains owned by another
instance.

## Set up a fresh install

Until Haku is set up, each start of `api` logs a new setup link on a line of its
own, which replaces the previous one. Open it to set Haku up in the console:

```sh
docker compose logs api
```

`haku setup-link` prints a new link without a restart, and is refused once Haku is
set up. It needs `HAKU_REGISTRY_URL`. The link starts with `HAKU_PUBLIC_URL`, or with
`http://localhost:<HAKU_CONSOLE_PORT>` when that is unset, and works until setup is
done. Whoever has it can become the Administrator.

```sh
docker compose exec api haku setup-link
```

`haku setup` does the same from the terminal, and needs no link. Either way
creates the Administrator, their Organization, the default Storage Quotas and the
first Instance with its Pending Domain. Setup writes all of them or none, and the
Administrator also becomes an owner of every Organization that already exists. It
works once: a later attempt is refused and changes nothing.

`haku setup` needs `HAKU_REGISTRY_URL`, `HAKU_COMPUTE_URL`, `HAKU_CONTROL_PLANE_SECRET` and
`HAKU_AUTH_SECRET`, and a running Compute, which checks the Domain's Required
Records first. With Compose, the `api` service has these settings:

```sh
docker compose exec api haku setup
```

From a checkout, set them yourself and run:

```sh
bun run --cwd apps/api haku setup
```

From a terminal it asks for each answer its options leave out, suggesting an
unlimited Instance and 10 GB for each Mail Account. Without a terminal, every
option is required:

| Option | Answer |
| --- | --- |
| `--name` | The Administrator's name |
| `--email` | The Administrator's email address |
| `--organization` | The Organization's name |
| `--limit` | The Instance storage limit: a size such as `10GiB`, a byte count or `unlimited` |
| `--mail-account-default` | The storage limit of each Mail Account, in the same form |
| `--domain` | The Domain of the first Instance |

It ends by printing a [Sign-in Link](#sign-in-to-the-console) for the
Administrator. If it fails, it says why. Unless the message says that Haku is set
up, nothing was written and it can run again.

## Sign in to the console

`haku sign-in-link` issues a Sign-in Link for a User who already exists, also when
the listener is down. It needs `HAKU_REGISTRY_URL` and `HAKU_AUTH_SECRET`:

```sh
docker compose exec api haku sign-in-link ada@example.com
```

It prints the URL to stdout and everything else, such as when the link expires, to
stderr. The link works once, within 10 minutes, and earlier links stay valid. An
unknown address is refused. The URL starts with `HAKU_PUBLIC_URL`, or with
`http://localhost:<HAKU_CONSOLE_PORT>` when that is unset. Whoever has the URL can
sign in with it, so treat it as a password.

A User can also [ask for a link by email](../../deploy/docker/README.md#sign-in-links-by-email)
or [sign in with GitHub](../../deploy/docker/README.md#github-sign-in)
when the deployment has them configured.

## Claim and check a Domain

Use the Platform Registry URL, Compute URL and control-plane secret from the
seed settings above. The Instance must already exist. Use a registry role with
write access to `domain_claims`, `record_checks` and `domains`.

```sh
bun run --cwd apps/api haku domain claim --instance "$instance_id" --domain example.net
bun run --cwd apps/api haku domain check --instance "$instance_id" --domain example.net
```

Publish the ownership TXT and MX records printed by `claim` before running
`check`. Both commands print and save each Record Check with its purpose
(`ownership`, `mx` or `dkim`), expected value, found value and result. Only
`check` admits the Domain to mail routing, and only when the ownership check
passes. After admission, both commands include the Record Check for each DKIM
selector that should be published.

## Receive a message

Start Edge in another terminal with the same `HAKU_EDGE_SECRET` as Compute.

| Edge setting | Value |
| --- | --- |
| `HAKU_EDGE_SMTP_BIND` | Inbound SMTP listener address, for example `127.0.0.1:2525` |
| `HAKU_EDGE_SUBMISSION_BIND` | SMTP Submission STARTTLS listener address, for example `127.0.0.1:2587` |
| `HAKU_EDGE_SUBMISSIONS_BIND` | SMTP Submission implicit TLS listener address, for example `127.0.0.1:2465` |
| `HAKU_EDGE_IMAP_TLS_BIND` | Implicit TLS IMAP listener address, for example `127.0.0.1:1993` |
| `HAKU_EDGE_IMAP_BIND` | IMAP listener address, for example `127.0.0.1:1143` |
| `HAKU_EDGE_JMAP_BIND` | JMAP HTTP listener address, for example `127.0.0.1:8080` |
| `HAKU_EDGE_JMAP_ORIGIN` | Public JMAP origin, for example `https://mx.example.com` |
| `HAKU_EDGE_HOSTNAME` | The name Edge announces, for example `mx.example.test` |
| `HAKU_COMPUTE_URL` | Private HTTP origin of Compute |
| `HAKU_EDGE_SECRET` | Same token as Compute |
| `HAKU_MAX_MESSAGE_SIZE` | Optional; the same limit as Compute |
| `HAKU_TLS_CERTIFICATE` | PEM certificate chain for the deployment's shared hostnames |
| `HAKU_TLS_KEY` | PEM private key of that certificate |

For local testing, a self-signed pair will do:

```sh
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -pkeyopt ec_param_enc:named_curve -nodes -days 30 \
  -subj /CN=mx.example.test -addext subjectAltName=DNS:mx.example.test \
  -keyout key.pem -out chain.pem
```

```sh
cargo run --bin haku-edge
```

Mail sent over SMTP to the seed address is stored in its INBOX. Compute keeps
the message object under `messages/` in `HAKU_INSTANCE_DIRECTORY`.

## Read it over IMAP

Sign in over implicit TLS at `HAKU_EDGE_IMAP_TLS_BIND` with the seed address and password. Use a hostname covered by a trusted certificate. With Himalaya:

```sh
HAKU_SEED_MAIL_PASSWORD=... scripts/himalaya-read-inbox.sh mx.example.test:1993 seed-mail@example.test Hello Hello
```

## Manage DKIM selectors

The `dkim` command changes a domain's DKIM selectors through Compute. It needs
the same `HAKU_CONTROL_PLANE_SECRET` as the seed and Compute's private URL, and
it does not read the registry: Compute checks that the domain is routed to the
instance named with `--instance`.

| DKIM setting | Value |
| --- | --- |
| `HAKU_COMPUTE_URL` | Private HTTP origin of Compute |
| `HAKU_CONTROL_PLANE_SECRET` | Same token as Compute |

```sh
bun run --filter @haku/api haku dkim stage --instance <instance-id> --domain example.com
bun run --filter @haku/api haku dkim activate --instance <instance-id> --domain example.com --selector <name>
```

Actions are `status`, `stage` (optionally with `--selector` for your own name),
`activate`, `discard`, `revoke`, `mark-removed` (with `--force` to skip the DNS
check) and `mode --mode haku|provider`. The commands that change one selector
take `--selector`. Each prints the domain's state as JSON. A refused command
exits non-zero with the reason, such as `dns_missing` or `pending_selector_exists`.


## Manage Storage Quotas

Apply the registry migrations and refresh the Compute grants in
[registry-roles.sql](../../deploy/docker/registry-roles.sql). Run the management
API on a private listener. It uses `HAKU_REGISTRY_URL` with a role that can
read and update Instance settings and Mail Account overrides,
`HAKU_COMPUTE_URL` for current usage, and the same
`HAKU_CONTROL_PLANE_SECRET` as Compute. It also needs `HAKU_AUTH_SECRET`, the
64 hexadecimal digits that sign sessions, different from the other secrets, and a
role that can read and write the tables of Users, sessions, API Keys and
Organizations. Set `HAKU_PUBLIC_URL` to the origin browsers use when a reverse
proxy terminates TLS: a session can change something only from that origin.

```sh
bun run --filter @haku/console build
HAKU_EDGE_HOSTNAME=mx.example.test HAKU_API_BIND=http://127.0.0.1:8090 bun run --filter @haku/api serve
```

The `storage-quota` Server Command uses `HAKU_REGISTRY_URL`, `HAKU_COMPUTE_URL`
and `HAKU_CONTROL_PLANE_SECRET`. It can run with the management API listener down.

```sh
bun run --filter @haku/api haku storage-quota read --instance <instance-id>
bun run --filter @haku/api haku storage-quota set --instance <instance-id> --limit 10737418240 --mail-account-default 1073741824
bun run --filter @haku/api haku storage-quota read --instance <instance-id> --address mail@example.com
bun run --filter @haku/api haku storage-quota set --instance <instance-id> --address mail@example.com --limit 2147483648
bun run --filter @haku/api haku storage-quota set --instance <instance-id> --address mail@example.com --limit unlimited
```

`unlimited` clears an Instance limit or default. Clearing a Mail Account
override restores its Instance default. A billing-managed Instance still
allows users to set its Mail Account default and overrides.

The `managementClient` of `@haku/sdk/management` exposes these methods under
`client.storageQuotas`, using an [API Key](#call-the-management-api-as-a-user)
(`HAKU_CONTROL_PLANE_SECRET` is never accepted on the management API).
The HTTP routes are `GET` and `PATCH` at `/v1/instances/{instanceId}/storage-quota`
and `/v1/mail-accounts/{mailAccountId}/storage-quota`.

| Method | Path | Result |
| --- | --- | --- |
| `readInstance` | `GET /v1/instances/{instanceId}/storage-quota` | Instance usage, its limit and the Mail Account default |
| `updateInstance` | `PATCH /v1/instances/{instanceId}/storage-quota` | Instance quota after applying the supplied settings |
| `readMailAccount` | `GET /v1/mail-accounts/{mailAccountId}/storage-quota` | Mail Account usage, its override and its effective limit |
| `updateMailAccount` | `PATCH /v1/mail-accounts/{mailAccountId}/storage-quota` | Mail Account quota after setting or clearing the override |

Each method takes a request with `params` and, for updates, a `payload`.
For example, `client.storageQuotas.readInstance({ params: { instanceId } })`
reads an Instance quota, and
`client.storageQuotas.readMailAccount({ params: { mailAccountId } })`
reads a Mail Account quota. Limits and usage are decimal byte
strings, and `null` clears a limit. Its methods return Promises and reject with
the plain error classes of `@haku/sdk/errors` (`BadRequestError`,
`UnauthorizedError`, `ForbiddenError`, `BillingManagedError`, `NotFoundError`,
`TooManyRequestsError`, `UnavailableError`
and `ServerError`), which callers check with `instanceof`. The Effect client is
`@haku/sdk/management-effect`.

Every error is an `application/problem+json` body, and callers tell errors apart
by its `type`. A malformed request answers `400` with each invalid field under
`errors`. Every response has an `X-Request-Id` header, which the API's log lines
repeat as `request_id`.

### Call the management API as a User

A User calls the management API with the console's session cookie or with an API
Key, as `Authorization: Bearer <key>`, and reaches only the Organizations they own.
`GET /v1/organizations` lists them, 50 to a page, and `limit` asks for up to 100.
Pass a page's `nextCursor` as `cursor` to read the next one.
`GET /v1/organizations/{organizationId}` reads one.

A signed-in User manages API Keys through Better Auth, never with a key:

| Route | Body |
| --- | --- |
| `POST /api/auth/api-key/create` | `name`, `expiresIn` in seconds, and `configId`: `user-full` for a key that can change things. Any other key is `read` |
| `GET /api/auth/api-key/list` | None. Each key carries its `configId` |
| `POST /api/auth/api-key/delete` | `keyId`, and `configId` for a `user-full` key |

Besides these, only `GET /api/auth/get-session` and `POST /api/auth/sign-out` are
served and, when GitHub sign-in is configured, its two routes,
`POST /api/auth/sign-in/social` and `GET /api/auth/callback/github`. Nobody can
sign up.

Six operations need neither a session nor a key:

| Route | Result |
| --- | --- |
| `GET /v1/status` | `setupComplete`, and the `signInMethods` that are on: `email`, `github`, both or none |
| `POST /v1/setup/lookups` with a setup link's `token` | `204` while the link works, and it still works afterwards |
| `POST /v1/setup` with the `token`, `administrator` (`name` and `email`), `organizationName`, `instanceLimitBytes`, `mailAccountDefaultBytes` and `domain` | Sets Haku up, sets the Administrator's session cookie and returns the Instance. Only from the console's own origin |
| `POST /v1/sign-in-links/requests` with an `email` and, optionally, a `returnTo` path | `202` for every address, and an email if it is a User's. Only from the console's own origin. `400` for a `returnTo` that is not a path on it, `404` when email is off, `429` over the [limits](../../deploy/docker/README.md#sign-in-links-by-email) |
| `POST /v1/sign-in-links/lookups` with a link's `token` | The `name` and `email` of its User. The link stays unspent |
| `POST /v1/sign-in-links/redemptions` with a link's `token` | Spends the link and sets the session cookie. Only from the console's own origin |

A used, expired or unknown Sign-in Link is `404`, as is a wrong or replaced setup
link. Once Haku is set up, every setup link is `409`. The console calls the API with
`managementSessionClient` of `@haku/sdk/management`, which sends the session cookie
in place of a key.

### Billing-managed Instance limits

On Haku Cloud the billing plan sets the Instance limit. Set
`HAKU_BILLING_SECRET` on the management API to a token of its own, generated
with `openssl rand -hex 32` and different from `HAKU_CONTROL_PLANE_SECRET`. It
is the only credential the billing endpoint accepts and the management
endpoint refuses it, so the console and CLI cannot set the marker. Without it,
every billing request is refused.

The billing integration uses the client in `src/billing-storage-quotas-client.ts`, or posts
`{ "action": ... }` to `/v1/billing/storage-quotas` with the secret as a bearer
token. Its schema is at `/billing/openapi.json`.

| Action | Effect |
| --- | --- |
| `setPlanLimit` with `instanceId` and `limitBytes` | Sets the Instance limit (`null` is unlimited) and marks it billing-managed in one update |
| `releasePlanLimit` with `instanceId` | Clears the marker and keeps the limit, so Users can change it |

While the marker is set, `updateInstance` with a `limitBytes`, even beside a
Mail Account default, fails with the `billing-managed` problem (HTTP 403), which the SDK rejects as `BillingManagedError`. Registry triggers
on `instances` tell Edge about the new limit.

# Fly.io Deployment Template

Run your own Haku on [Fly.io](https://fly.io) in about an hour. This template
puts everything on one always-on Fly Machine:

```text
Internet ── dedicated IPv4 / IPv6 ── Fly Proxy
                                       │  ports 25, 465, 587, 993, 443
                                       ▼
                   ┌──────────── Fly Machine ────────────┐
                   │  Edge  ──▶  Compute      Worker ──────▶ your SMTP provider
                   │                │            │        │
                   │   Fly Volume: SQLite Instance DBs,   │
                   │               Message Objects        │
                   └────────────────┬─────────────────────┘
                                    ▼
                    Fly Managed Postgres (Platform Registry)
```

Incoming mail arrives directly at Edge. Outgoing mail goes through an external
SMTP provider that you choose, because Fly can't give you a reverse DNS (PTR)
record (see [Sending mail](#6-send-mail-through-an-smtp-provider)).

For settings shared with every Haku deployment, see the
[Docker Compose guide](../docker/README.md).

## Before you start

You need:

- [ ] A Fly.io account with a payment method, and
      [flyctl](https://fly.io/docs/flyctl/install/) installed and signed in
      (`fly auth login`).
- [ ] A domain you control, such as `example.net`, and a mail hostname on it,
      such as `mail.example.net`.
- [ ] A publicly trusted TLS certificate for the mail hostname, with its full
      chain. Issue it with DNS validation (for example with Let's Encrypt),
      because the app isn't running yet.
- [ ] An account with an SMTP provider for outgoing mail (any provider that
      offers authenticated SMTP on port 587 or 465).
- [ ] A clone of this repository. Run every command from its root.

### What it costs

| Item | Price |
| --- | --- |
| Fly Machine (shared CPU, 1 GiB RAM, always on) | Varies by region |
| Dedicated IPv4 | $2/month |
| Fly Volume, 10 GB | $1.50/month ($0.15/GB) |
| Managed Postgres | From $4/month (Developer); Basic is $38/month plus storage |
| Snapshots and outbound traffic | Usage-based |
| Certificate, DNS, SMTP provider | Depends on your providers |

Prices from [Fly pricing](https://fly.io/pricing?view=full); check there for
current figures.

### Limits to know

- **One Machine, one region.** The volume lives on one host. If that host or a
  deploy goes down, mail is unavailable until it's back. Don't scale this
  template to more Machines: Instance Databases and Message Objects are not
  replicated.
- **No direct sending.** Outgoing mail must go through an SMTP provider.
- **Back up two things:** the volume (Fly Volume snapshots) and the Platform
  Registry (Managed Postgres backups). Test restoring both.

## 1. Pick your names

Choose these once and reuse them in every step:

```sh
app=your-unique-haku-app   # Fly app name, must be globally unique
region=iad                 # a region that offers Managed Postgres
org=your-fly-org           # your Fly organization
```

Open [fly.toml](fly.toml) and set:

- `primary_region` to your region,
- `HAKU_EDGE_HOSTNAME` to your mail hostname, such as `mail.example.net`,
- `HAKU_EDGE_JMAP_ORIGIN` to `https://` plus that hostname.

## 2. Create the app, IPs, volume and database

```sh
fly launch --config deploy/fly/fly.toml --copy-config --name "$app" \
  --org "$org" --region "$region" --no-deploy --no-db --no-public-ips \
  --ha=false --auto-stop=off
fly ips allocate-v4 --app "$app"      # dedicated IPv4, needed for port 25
fly ips allocate-v6 --app "$app"
fly ips list --app "$app"             # note both addresses for DNS
fly volumes create haku_data --app "$app" --region "$region" --size 10
fly mpg create --name "$app-registry" --org "$org" --region "$region"
```

After `fly launch`, check that `fly.toml` still has the five TCP services, the
volume mount, the build target and the release command.

From the Fly dashboard, copy the database's **direct** connection string (not
the pooled one: Haku uses PostgreSQL LISTEN, which needs a persistent session).
Use a role that owns the database and can create roles. Make sure the password
is URL-encoded and the URL ends with `?sslmode=require`.

## 3. Store your secrets

Fill in the first lines, then run the block. It generates the internal
passwords for you. **Save `seed_password` somewhere safe**: it's the password
for your first mailbox.

```sh
registry_admin_url='postgres://...?sslmode=require'   # from step 2
seed_password=$(openssl rand -hex 32)
seed_instance=e1dd4615-2853-41cb-85fa-57f48d942fe0     # keep this ID forever
seed_address=postmaster@example.net                    # your first mailbox
chain_file=/path/to/fullchain.pem
key_file=/path/to/privkey.pem

fly secrets import --stage --app "$app" <<EOF_SECRETS
HAKU_FLY_REGISTRY_ADMIN_URL=${registry_admin_url:?set registry_admin_url}
HAKU_COMPUTE_REGISTRY_PASSWORD=$(openssl rand -hex 32)
HAKU_WORKER_REGISTRY_PASSWORD=$(openssl rand -hex 32)
HAKU_CONTROL_PLANE_SECRET=$(openssl rand -hex 32)
HAKU_EDGE_SECRET=$(openssl rand -hex 32)
HAKU_WORKER_SECRET=$(openssl rand -hex 32)
HAKU_SEED_INSTANCE_ID=$seed_instance
HAKU_SEED_MAIL_ADDRESS=$seed_address
HAKU_SEED_MAIL_PASSWORD=${seed_password:?set seed_password}
HAKU_TLS_CHAIN_BASE64=$(base64 < "$chain_file" | tr -d '\n')
HAKU_TLS_KEY_BASE64=$(base64 < "$key_file" | tr -d '\n')
EOF_SECRETS
```

Keep the certificate files outside the repository so they never end up in the
build. The secrets stay in Fly across deploys; you only set them once.

## 4. Deploy

```sh
fly deploy --config deploy/fly/fly.toml --app "$app" --ha=false
fly status --app "$app"
```

The first deploy migrates the Platform Registry, creates the service roles and
seeds your first Instance, Domain and Mail Account. Later deploys keep the
existing Mail Account password.

## 5. Point DNS at Haku

| Name | Type | Value |
| --- | --- | --- |
| `mail.example.net` | A | The app's dedicated IPv4. Turn off any HTTP proxy ("DNS only"). |
| `mail.example.net` | AAAA | The app's IPv6. DNS only. |
| `example.net` | MX | `10 mail.example.net.` |
| As your SMTP provider says | TXT / CNAME | The provider's domain verification, SPF and DKIM records. Merge its SPF entry into your existing SPF record. |
| `_dmarc.example.net` | TXT | Your DMARC policy, aligned with the provider's signing domain. |

If you're moving an existing domain, test everything below **before** changing
the MX record.

```sh
dig +short MX example.net
dig +short A mail.example.net
openssl s_client -starttls smtp -connect mail.example.net:25 \
  -verify_hostname mail.example.net -verify_return_error </dev/null
openssl s_client -starttls smtp -connect mail.example.net:587 \
  -verify_hostname mail.example.net -verify_return_error </dev/null
openssl s_client -connect mail.example.net:465 \
  -verify_hostname mail.example.net -verify_return_error </dev/null
openssl s_client -connect mail.example.net:993 \
  -verify_hostname mail.example.net -verify_return_error </dev/null
curl --fail --user postmaster@example.net https://mail.example.net/.well-known/jmap
```

### Connect a mail client

| Protocol | Server | Port | Security |
| --- | --- | --- | --- |
| IMAP | `mail.example.net` | 993 | TLS |
| SMTP Submission | `mail.example.net` | 465 or 587 | TLS or STARTTLS |
| JMAP | `https://mail.example.net/.well-known/jmap` | 443 | HTTPS |

Sign in with the seed address and `seed_password`.

## 6. Send mail through an SMTP provider

Fly gives no reverse DNS record for your IP and blocks outbound port 25 on new
accounts, so this template has no Relay. Your SMTP provider handles outgoing
reputation and reverse DNS instead.
([Fly staff on port 25 and reverse DNS](https://community.fly.io/t/outbound-port-25-direct-to-mx-smtp-blocked-by-default-on-new-accounts/28537))

1. Verify your domain with the provider and turn on its DKIM signing.
2. Copy [connections.example.json](connections.example.json) somewhere outside
   the repository. Set the provider's host, TLS mode and username, and replace
   the example UUID with your `seed_instance`.
3. Each connection names its password with `password_file`, a plain filename
   such as `primary-password`. Create a private JSON file that maps each name
   to its password:
   `{"primary-password":"first credential","secondary-password":"second credential"}`.
4. Upload both and redeploy:

```sh
connections_file=/path/to/connections.json
passwords_file=/path/to/smtp-passwords.json
fly secrets import --stage --app "$app" <<EOF_SECRETS
HAKU_SENDING_CONFIG_BASE64=$(base64 < "$connections_file" | tr -d '\n')
HAKU_SMTP_PASSWORDS_BASE64=$(base64 < "$passwords_file" | tr -d '\n')
EOF_SECRETS
fly deploy --config deploy/fly/fly.toml --app "$app" --ha=false
```

5. Run a Test Send to a mailbox you can check. When it passes, the connection
   becomes active for your Domain.

```sh
fly ssh console --app "$app"
# then, inside the Machine:
cd /app/apps/api
export HAKU_REGISTRY_URL="$HAKU_FLY_REGISTRY_ADMIN_URL"
bun src/sending.ts test --domain example.net --from postmaster@example.net \
  --to recipient@example.org --connection primary
bun src/sending.ts status
```

## Keeping it running

- **Renew the certificate** before it expires: stage the new
  `HAKU_TLS_CHAIN_BASE64` and `HAKU_TLS_KEY_BASE64` secrets and redeploy.
- **Keep one Machine** attached to the original volume. Deploys and host
  failures cause short outages.
- **Back up** the volume with [Fly Volume snapshots](https://fly.io/volumes/)
  and the registry with Managed Postgres backups.

## How it works

- **Client addresses.** Fly Proxy forwards every port to Edge with a PROXY v1
  header, so Edge sees the real client IP for SPF checks and sign-in limits.
  Edge only accepts that header from Fly Proxy's range, `172.16.0.0/16`, and
  uses the TCP address for anything else. Keep Edge's public listeners on IPv4
  as configured. Compute and plaintext IMAP listen only on loopback.
  ([Fly public networking](https://fly.io/docs/networking/services/) ·
  [Fly Proxy source range](https://community.fly.io/t/nginx-proxy-protocol-and-set-real-ip-from/24648/2))
- **TLS.** Edge terminates TLS itself on all five ports using your certificate.
- **Database roles.** Compute and Worker connect with their own roles, using
  the host, port, database and TLS options from `HAKU_FLY_REGISTRY_ADMIN_URL`.
  ([Fly Managed Postgres](https://fly.io/mpg/))

## Changing this template

From the repository root, run `python3 deploy/fly/check-config.py` (needs
Python 3.11 or newer) and `bash -n deploy/fly/start.sh`. With Fly credentials, also run
`fly config validate --strict --config deploy/fly/fly.toml`, then repeat the
checks in [step 5](#5-point-dns-at-haku) against a test deployment.

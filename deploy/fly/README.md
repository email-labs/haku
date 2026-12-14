# Fly.io Deployment Template

One always-on Fly Machine runs Edge, Compute and Worker. Fly Managed Postgres
holds the Platform Registry. A single Fly Volume in the Machine's region holds
SQLite Instance Databases and Message Objects. The release command applies the
same registry migrations and grants as Docker Compose. At startup, Haku seeds
the first Instance, Domain and Mail Account. The [Compose guide](../docker/README.md)
covers the shared service settings and sending diagnostics.

## Launch

Install [flyctl](https://fly.io/docs/flyctl/install/) and sign in. Choose a Fly
organization, a region with Managed Postgres, a mail hostname such as
`mail.example.net`, and the Domain you will receive mail for. Run from the
repository root. Edit `primary_region`, `HAKU_EDGE_HOSTNAME` and
`HAKU_EDGE_JMAP_ORIGIN` in [fly.toml](fly.toml) before launch.

```sh
app=your-unique-haku-app
region=iad
org=your-fly-org

fly launch --config deploy/fly/fly.toml --copy-config --name "$app" \
  --org "$org" --region "$region" --no-deploy --no-db --no-public-ips --ha=false --auto-stop=off
fly ips allocate-v4 --app "$app"
fly ips allocate-v6 --app "$app"
fly ips list --app "$app"
fly volumes create haku_data --app "$app" --region "$region" --size 10
fly mpg create --name "$app-registry" --org "$org" --region "$region"
```

Check that the config retains the template's five TCP services, volume, build
target and release command after launch. Confirm the app has a dedicated IPv4
and a public IPv6. Edge handles TLS for all five ports. It requires a PROXY v1
header from the Fly Proxy source range `172.16.0.0/16` and uses the TCP peer
address for all other connections. Keep Edge's public listeners on IPv4 as
configured. Compute and plaintext IMAP stay on loopback.
[Fly public networking](https://fly.io/docs/networking/services/) ·
[Fly Proxy source range](https://community.fly.io/t/nginx-proxy-protocol-and-set-real-ip-from/24648/2)

Create the Managed Postgres cluster in the same organization and region as the
app. Use its direct connection string from the Fly dashboard, with a role that
owns the selected database and can create and manage the `compute_reader` and
`worker` roles. Compute and Worker inherit the host, port, database and TLS
options from that URL. Both services use PostgreSQL LISTEN, which requires a
persistent session. [Fly Managed Postgres](https://fly.io/mpg/)

Get a publicly trusted certificate for the mail hostname, including its
intermediate chain. Use DNS validation to issue it before the app is running.
Edge uses the chain and key for SMTP STARTTLS, Submission, IMAPS and JMAP.
Stage updates and deploy before the certificate expires.

## Stage settings and deploy

Set these shell variables from your secrets manager or enter them in a private
shell. Use a URL-encoded password in the admin URL and include
`?sslmode=require`. The two service-role passwords below use hex so they can be
used in PostgreSQL URLs. Keep the TLS files and SMTP configuration outside the
build context.

```sh
# Set registry_admin_url before running this block. Store the generated seed password.
seed_password=$(openssl rand -hex 32)
seed_instance=e1dd4615-2853-41cb-85fa-57f48d942fe0
seed_address=postmaster@example.net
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

fly deploy --config deploy/fly/fly.toml --app "$app" --ha=false
fly status --app "$app"
```

Generate the service secrets during initial setup and keep them for subsequent
deploys. Reuse the seed Instance ID. Seeding keeps the original Mail Account
password on subsequent runs. Keep one Machine attached to the original volume.
Deploys and Machine or host failures can interrupt service. Back up the volume
and the Platform Registry and test restoring both. Fly Volume snapshots are
local-storage recovery points. Managed Postgres backups cover the registry.
[Fly Volumes](https://fly.io/volumes/)

## DNS and clients

| Name | Type | Value |
| --- | --- | --- |
| `mail.example.net` | A | The app's dedicated Fly IPv4. Use DNS-only mode with DNS providers that offer an HTTP proxy. |
| `mail.example.net` | AAAA | The app's public Fly IPv6. Use DNS-only mode. |
| `example.net` | MX | `10 mail.example.net.` for the Domain receiving mail. |
| Provider-specified names | TXT / CNAME | The SMTP provider's domain verification, SPF and DKIM records. Merge any provider SPF authorization into the Domain's existing SPF record. |
| `_dmarc.example.net` | TXT | The Domain's DMARC policy, aligned with the provider's signing or envelope domain. |

Use the DNS name on the certificate for IMAPS (993), JMAP
(`https://mail.example.net/.well-known/jmap`), and SMTP Submission (465 with
implicit TLS or 587 with required STARTTLS). Verify incoming SMTP and TLS from
outside Fly before switching an existing MX.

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

## Outbound mail

Use an authenticated external SMTP Sending Connection over port 587 or 465.
Fly does not provide custom PTR records for public IPs, and restricts outbound
port 25 on new accounts. The Fly.io Deployment Template ships without a Relay
binary. The dedicated ingress IP handles incoming mail, while the SMTP provider
owns outbound IP reputation and reverse DNS. [Fly staff on port 25 and reverse DNS](https://community.fly.io/t/outbound-port-25-direct-to-mx-smtp-blocked-by-default-on-new-accounts/28537)

Verify the sending domain with your SMTP provider and configure provider-managed
DKIM. Copy [connections.example.json](connections.example.json) outside the
checkout, set the provider host, TLS mode and username, and replace the example
UUID with your seed Instance ID. As in Compose, each connection names its
credential with `password_file`. Use a simple filename, such as
`primary-password` or `secondary-password`. Create a private JSON file mapping
each filename to its password string. For example, with two connections whose
`password_file` values differ, use
`{"primary-password":"first credential","secondary-password":"second credential"}`.
Keep the credentials file outside the build context.

```sh
connections_file=/path/to/connections.json
passwords_file=/path/to/smtp-passwords.json
fly secrets import --stage --app "$app" <<EOF_SECRETS
HAKU_SENDING_CONFIG_BASE64=$(base64 < "$connections_file" | tr -d '\n')
HAKU_SMTP_PASSWORDS_BASE64=$(base64 < "$passwords_file" | tr -d '\n')
EOF_SECRETS
fly deploy --config deploy/fly/fly.toml --app "$app" --ha=false
fly ssh console --app "$app"
```

Inside the Machine, run a Test Send from the seed Mail Account to a mailbox
you can check. A passing Test Send activates the connection for the Domain.

```sh
cd /app/apps/api
export HAKU_REGISTRY_URL="$HAKU_FLY_REGISTRY_ADMIN_URL"
bun src/sending.ts test --domain example.net --from postmaster@example.net \
  --to recipient@example.org --connection primary
bun src/sending.ts status
```

## Cost and availability

Budget for an always-on Machine (the template starts at shared CPU, 1 GiB RAM),
a dedicated IPv4 ($2/month), volume capacity ($0.15/GB/month, or $1.50/month
for 10 GB), Managed Postgres, and usage-based snapshots and egress. Managed
Postgres starts at $4/month for the Developer plan. Basic is $38/month plus
storage. Machine pricing varies by region. Certificate, DNS and external SMTP
charges depend on your providers. [Fly pricing](https://fly.io/pricing?view=full)

The volume is attached to one Machine and is local to one host. Managed
Postgres availability does not replicate the Instance Databases or Message
Objects on that volume. Run this template in a single region with one Machine
until there is a deployment design with replicated Instance storage.

## Validate changes

Run `python3 deploy/fly/check-config.py` and `bash -n deploy/fly/start.sh` from
the repository root. After launch, use
`fly config validate --strict --config deploy/fly/fly.toml` and run the external
protocol checks above.

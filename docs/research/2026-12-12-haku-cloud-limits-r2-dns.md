# Haku Cloud message size limits, Cloudflare R2, and DNS resolver

> Point-in-time evidence, not a decision. What Haku decided is in the [ADRs](../adr/), the [architecture](../architecture.md) and the [stack](../stack.md); what is still open is in the [issues](https://github.com/hotkeyemail/haku/issues).

Research date: 2026-12-12. Scope: three Haku Cloud architecture questions verified against primary vendor documentation and a local Cloudflare Wrangler R2 smoke test:

1. **#108 — Message size limits vs. managed platform limits:** Does Haku's default `HAKU_MAX_MESSAGE_SIZE` (25 MiB) fit Cloudflare Workers, R2, D1, Turso, and major SMTP providers?
2. **#109 — Cloudflare R2 for Message Objects:** Verify R2's limits, pricing, S3 API compatibility, zero egress fees, conditional writes, SHA-256 integrity, and local Workers binding behavior.
3. **#107 — Haku Cloud's DNS resolver:** Compare self-hosted Unbound, Cloudflare `1.1.1.1`, Quad9 (`9.9.9.10` unfiltered), and cloud VPC resolvers (AWS Route 53 Resolver / Hetzner) on sender-domain privacy, DNSSEC/AD-bit support, rate limits, latency, Workers compatibility, and operational complexity.

---

## Summary

| Issue | Finding | Recommendation |
| --- | --- | --- |
| **#108** Message size limits | **25 MiB (`26,214,400` B, +8 KiB prep headroom) fits all managed storage and transport limits**, including Workers Paid HTTP body (100 MB), R2 single PUT (5 GiB), and major SMTP providers (Gmail 25 MB send / 50 MB receive; Exchange Online 35/36 MB). The **real bottleneck is Workers' 128 MB per-isolate memory ceiling**, and JMAP currently advertises a hardcoded `50,000,000` B (`max_size_upload`) in [`crates/protocol/src/jmap.rs`](../../crates/protocol/src/jmap.rs) that exceeds `HAKU_MAX_MESSAGE_SIZE` by ~2×. | Keep `HAKU_MAX_MESSAGE_SIZE` at **25 MiB** on Haku Cloud (Workers Paid required; Free's 10 ms CPU is unviable). Derive JMAP `max_size_upload` from `HAKU_MAX_MESSAGE_SIZE` (25 MiB) and stream message bodies to R2 rather than buffering multiple copies inside the 128 MB isolate. |
| **#109** Confirm Cloudflare R2 | **Confirmed strong fit.** $0 egress, 5 GiB single PUT (5 TiB max), S3 API + native Workers binding, atomic create-once (`If-None-Match: *` / `onlyIf: { etagDoesNotMatch: "*" }`), and native SHA-256 checksum validation. Standard storage is **$0.0185/GB-month** for new pay-as-you-go accounts (legacy $0.015 grandfathered until 2027-03-15); Class A **$4.50/M**, Class B **$0.36/M** (`DeleteObject` free). Local `wrangler@4.173.1` smoke test passed 64 KiB, 1 MiB, and 25 MiB PUT/HEAD/GET/DELETE with exact SHA-256 integrity and `412` on duplicate create-once writes. | Confirm **Cloudflare R2** for Haku Cloud Message Objects. Use Workers R2 bindings on Workers and the S3 API on native fallback, with `onlyIf: { etagDoesNotMatch: "*" }` and `sha256` checksums on content-addressed keys (`messages/<instance>/<sha256>`). |
| **#107** DNS resolver | **Two distinct surfaces:** native Relay (`infra/relay`, e.g., AWS EC2) can speak UDP/TCP directly, while Cloudflare Workers **cannot open raw UDP sockets** and must use DoH (`fetch()` or `node:dns`). AWS Route 53 VPC Resolver has a hard **1,024 PPS/ENI** cap and **strips the DNSSEC AD bit** (breaking future DANE/#127). Quad9's default `9.9.9.9` filters domains and can break legitimate mail; **`9.9.9.10` / `dns10.quad9.net`** is unfiltered + DNSSEC. | Run **self-hosted Unbound** (QNAME minimization + DNSSEC + AD bit) on Haku Cloud's native Relay hosts. For Workers Compute, use **Quad9 Unfiltered DoH (`dns10.quad9.net`)** at launch (or `1.1.1.1` DoH if minimizing vendor count is preferred, noting Cloudflare already hosts Compute), with an authenticated internal DoH frontend in front of Haku's own Unbound as the full-privacy target. |

---

## 1. Message size limits vs. managed platform limits (#108)

### 1.1 Haku's current limits

- **SMTP / IMAP / Submission default:** `DEFAULT_MAX_MESSAGE_SIZE = 25 * 1024 * 1024` (**25 MiB = 26,214,400 bytes**), configurable via `HAKU_MAX_MESSAGE_SIZE` across Edge, Compute, and Relay ([`crates/contract/src/lib.rs`](../../crates/contract/src/lib.rs), [`crates/protocol/src/imap.rs`](../../crates/protocol/src/imap.rs), [`docs/architecture.md`](../architecture.md#inbound-mail)).
- **Preparation headroom:** Compute and Relay allow up to **+8 KiB (8,192 bytes)** above `HAKU_MAX_MESSAGE_SIZE` for prepended `Received`, `Authentication-Results`, and `DKIM-Signature` headers — **26,222,592 bytes** total ([`docs/architecture.md`](../architecture.md#worker-to-haku-relay), [`infra/relay/src/config.rs`](../../infra/relay/src/config.rs)).
- **JMAP mismatch to fix:** [`crates/protocol/src/jmap.rs`](../../crates/protocol/src/jmap.rs) currently hardcodes `Limits::DEFAULT.max_size_upload = 50_000_000` (~47.68 MiB, also advertised as `maxSizeAttachmentsPerEmail`) and `max_size_request = 10_000_000` (~9.54 MiB). A JMAP client can therefore upload a 47 MiB blob that will later fail `Email/import` or `EmailSubmission/set` at 25 MiB, and composing/base64-encoding a large upload (~33% expansion) in a 128 MB Workers isolate risks OOM.

### 1.2 Platform and provider limits comparison

| Layer / Provider | Limit | Exact value | Fit with 25 MiB (+8 KiB) | Primary source |
| --- | --- | --- | --- | --- |
| **Cloudflare Workers** | Memory per isolate | **128 MB** (Free & Paid, hard cap) | **Tightest constraint.** Shared across concurrent requests in one isolate; streaming I/O and single-copy parsing are mandatory. | [Workers Limits](https://developers.cloudflare.com/workers/platform/limits/) |
| **Cloudflare Workers** | HTTP request body | **100 MB** (Free/Pro), **200 MB** (Business), up to **5 GB** (Enterprise) | **Fits** (~4× headroom on Free/Pro). | [Workers Limits](https://developers.cloudflare.com/workers/platform/limits/) |
| **Cloudflare Workers** | CPU time per invocation | **10 ms** (Free); **30 s** default, up to **5 min** configurable (Paid) | **Paid required.** 10 ms Free cannot run Argon2id, SHA-256 on 25 MiB, MIME parsing, or RSA-2048 DKIM signing. | [Workers Limits](https://developers.cloudflare.com/workers/platform/limits/) |
| **Cloudflare Workers** | Subrequests per invocation | **50** external + 1,000 CF services (Free); **10,000** default / up to 10M (Paid) | **Fits** on Paid. | [Workers Limits](https://developers.cloudflare.com/workers/platform/limits/) |
| **Cloudflare R2** | Object & PUT size | **5 GiB** single PUT; **5 TiB** max object (4.995 TiB / 10,000 parts multipart); 1,024 B key; 8,192 B metadata | **Fits** with ~200× headroom. Workers binding inherits Workers' 100 MB request body cap. | [R2 Limits](https://developers.cloudflare.com/r2/platform/limits/) |
| **Cloudflare D1** | Database / row / query | **10 GB** DB (Paid) / **500 MB** (Free); **2,000,000 B (2 MB)** max string/BLOB/row; **100,000 B** max SQL; **100** bound params | **Fits** (raw messages live in R2, never D1). Keep stored `ENVELOPE`/`BODYSTRUCTURE` metadata well below 2 MB and batch statements ≤ 100 params. | [D1 Limits](https://developers.cloudflare.com/d1/platform/limits/) |
| **Turso (libSQL)** | Database / row / payload | Plan-dependent DB quota (e.g., 9 GB Developer baseline; configurable `--size-limit`; SQLite max 281 TB); **1 GB** SQLite row/BLOB; HTTP/Hrana bounded by client/edge memory | **Fits** (metadata only). D1's stricter 2 MB row / 100 KB SQL / 100 param caps remain the cross-backend floor ([ADR 0002](../adr/0002-provider-agnostic-instance-metadata.md)). | [Turso Docs](https://docs.turso.tech/) |
| **Cloudflare Email Routing** *(reference)* | Max message size | **25 MiB** total (headers + body + attachments) | Exact match (Haku's Edge handles SMTP directly, not Email Routing). | [Email Routing Limits](https://developers.cloudflare.com/email-routing/limits/) |
| **Gmail / Google Workspace** | Outbound / Inbound | **25 MB** send / **50 MB** receive (defaults) | **Aligned** with Gmail's 25 MB send ceiling; well under 50 MB receive. | [Gmail / Workspace](https://support.google.com/mail/answer/6584) |
| **Microsoft Exchange Online** | Outbound / Inbound | **35 MB** send / **36 MB** receive (defaults; admin range 1–150 MB) | **Fits** both directions. | [Exchange Online Limits](https://learn.microsoft.com/en-us/office365/servicedescriptions/exchange-online-service-description/exchange-online-limits) |

### 1.3 Practical implications for #108

1. **Keep 25 MiB (`26,214,400` B) as Haku Cloud's default `HAKU_MAX_MESSAGE_SIZE`.** It matches Gmail's outbound limit, fits Exchange Online, and leaves ~4× headroom under Workers' 100 MB HTTP body limit. Note that 25 MiB of RFC 5322 wire bytes accommodates ~18.5 MiB of binary attachments after ~33% MIME base64 overhead.
2. **Require Workers Paid for Haku Cloud Compute/Worker** (10 ms Free CPU is insufficient; Paid gives 30 s–5 min CPU and 10 GB D1).
3. **Treat 128 MB isolate memory as the binding limit.** Stream Edge → Compute → R2 (`request.body` piped to `env.BUCKET.put`) and R2 → Compute → Edge/Relay without duplicating the full 25 MiB buffer in Wasm linear memory.
4. **Align JMAP `max_size_upload` with `HAKU_MAX_MESSAGE_SIZE`** (currently hardcoded to 50 MB in `crates/protocol/src/jmap.rs`) so clients get an immediate upload limit error rather than failing later at `Email/import` or risking isolate OOM.

---

## 2. Cloudflare R2 for Message Objects (#109)

Haku stores raw RFC 5322 messages as immutable, content-addressed Message Objects (`messages/<instance>/<SHA-256>`), flushed before the instance database metadata commit, read directly by Compute and Worker, and deleted only when all mailbox and pending-delivery references are released ([`docs/architecture.md`](../architecture.md#storage)).

### 2.1 Capabilities and pricing

- **S3 API + Workers binding:** R2 exposes both a standard S3-compatible API (`PutObject`, `GetObject`, `HeadObject`, `DeleteObject`, multipart) for native Rust / fallback deployments and a native Workers binding (`env.BUCKET`) with no S3 signing overhead ([R2 Workers API](https://developers.cloudflare.com/r2/api/workers/workers-api-reference/), [R2 S3 API Compatibility](https://developers.cloudflare.com/r2/api/s3/api/)).
- **Zero egress fees:** **$0/GB** for internet egress across all storage classes — directly relevant to IMAP `FETCH`, JMAP downloads, and outbound relay streaming ([R2 Pricing](https://developers.cloudflare.com/r2/pricing/)).
- **Pricing (Standard storage):**
  - **Storage:** **$0.0185 / GB-month** for new pay-as-you-go subscriptions (existing pay-as-you-go accounts grandfathered at **$0.015 / GB-month** until March 15, 2027). Infrequent Access is **$0.01 / GB-month** plus **$0.01 / GB** retrieval.
  - **Class A operations** (`PutObject`, `CopyObject`, `ListObjects`, `CompleteMultipartUpload`): **$4.50 / million** (Standard) / $9.00 / million (IA).
  - **Class B operations** (`GetObject`, `HeadObject`): **$0.36 / million** (Standard) / $0.90 / million (IA).
  - **Deletes:** `DeleteObject` is **free** (not billed as Class A or B).
  - **Monthly free tier:** 10 GB-month Standard storage, 1 million Class A ops, 10 million Class B ops ([R2 Pricing](https://developers.cloudflare.com/r2/pricing/)).
- **Conditional writes & SHA-256 integrity:**
  - **Create-once deduplication:** Both S3 (`If-None-Match: *`) and the Workers binding (`onlyIf: { etagDoesNotMatch: "*" }`) evaluate atomically at commit time; concurrent or duplicate writes return `412 PreconditionFailed` (S3) or `null` (Workers), matching Haku's content-addressed deduplication model ([R2 Conditional Operations](https://developers.cloudflare.com/r2/api/s3/api/)).
  - **Integrity checks:** Workers `R2PutOptions` accepts a `sha256` digest directly (alongside SHA-1/384/512), and the S3 API supports `SHA256` checksums (`COMPOSITE`), rejecting mismatched payloads before committing ([R2 Workers API](https://developers.cloudflare.com/r2/api/workers/workers-api-reference/)).

### 2.2 Local Wrangler R2 smoke test

Tested on 2026-12-12 using `wrangler@4.173.1 dev --local` (same pinned version as [`deploy/cloudflare/wasm-smoke/README.md`](../../deploy/cloudflare/wasm-smoke/README.md)) with an `[[r2_buckets]]` binding in an isolated `/tmp` workspace. Each case streamed a synthetic RFC 5322 message (`messages/inst-smoke/<sha256>`) through `env.MESSAGES.put(key, request.body, { sha256, onlyIf: { etagDoesNotMatch: "*" } })`, verified a duplicate create-once PUT returned `412`, timed `HEAD`, streamed `GET` and verified full-body SHA-256 equality, then `DELETE`d and confirmed `404`:

| Object size | PUT (Worker / Total) | Duplicate `onlyIf` | HEAD (Worker / Total) | GET (Worker / Total) | DELETE (Worker / Total) | Post-DELETE | SHA-256 integrity |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **64 KiB** (65,536 B) | 39 ms / 53.23 ms | `412` | 2 ms / 9.24 ms | 2 ms / 9.10 ms | 3 ms / 7.81 ms | `404` | Pass |
| **1 MiB** (1,048,576 B) | 25 ms / 31.52 ms | `412` | 1 ms / 5.60 ms | 2 ms / 9.55 ms | 2 ms / 5.70 ms | `404` | Pass |
| **25 MiB** (26,214,400 B) | 520 ms / 553.29 ms | `412` | 1 ms / 5.26 ms | 1 ms / 111.21 ms | 4 ms / 9.54 ms | `404` | Pass |

*Note: Local Wrangler simulates R2 on local disk via Miniflare/workerd, so absolute latencies reflect local I/O rather than Cloudflare's production network, but the run confirms streaming 25 MiB through a Workers isolate, `sha256` checksum acceptance, atomic `onlyIf: { etagDoesNotMatch: "*" }` deduplication, and bit-exact binary round-trip integrity.*

### 2.3 Recommendation for #109

**Confirm Cloudflare R2 for Haku Cloud Message Objects.** No blockers or architectural mismatches were found. Use the Workers R2 binding on Workers Compute/Worker and the S3 API for native fallback, always writing with `onlyIf: { etagDoesNotMatch: "*" }` and `sha256` verification.

---

## 3. Haku Cloud's DNS resolver (#107)

### 3.1 Haku's DNS access patterns and constraints

Haku performs DNS lookups in two places ([`docs/architecture.md`](../architecture.md#inbound-mail), [`docs/stack.md`](../stack.md#mail-engine)):

1. **Compute** (inbound mail auth: SPF, DKIM, DMARC, ARC, `iprev` PTR; plus uncached DKIM selector activation checks): 2 s per-lookup timeout, 5 s total auth budget, bounded TTL-respecting cache. **Workers runtime constraint:** Cloudflare Workers do **not** support raw UDP sockets; DNS from Workers must use **DNS over HTTPS (DoH)** via `fetch()` (or `node:dns`, which uses `1.1.1.1` DoH under the hood and counts against subrequests) ([Workers TCP Sockets](https://developers.cloudflare.com/workers/runtime-apis/tcp-sockets/), [Workers `node:dns`](https://developers.cloudflare.com/workers/runtime-apis/nodejs/dns/)).
2. **Relay (`infra/relay`)** (outbound direct-to-MX delivery on native hosts with port 25 & PTR, e.g., AWS EC2): MX and A/AAAA lookups via `hickory-resolver` (`system-config` + `tokio`), plus future MTA-STS and DANE/TLSA ([#127](https://github.com/hotkeyemail/haku/issues/127)).

**Privacy threat model:** Every inbound SPF/DKIM/DMARC/PTR lookup exposes the **sender's domain** (and DKIM selector) to the recursive resolver operator; every outbound MX lookup exposes the **recipient's domain**. Any third-party resolver operator sees Haku Cloud's domain-level communication graph.

### 3.2 Resolver comparison matrix

| Criterion | Self-hosted Unbound (on Relay/Edge VPC) | Cloudflare `1.1.1.1` (DoH / UDP) | Quad9 Unfiltered `9.9.9.10` / `dns10.quad9.net` *(not `9.9.9.9`)* | Cloud VPC resolver (AWS Route 53 / Hetzner) |
| --- | --- | --- | --- | --- |
| **Sender/recipient domain visibility** | **Best (none to 3rd parties).** Only authoritative servers see queries, minimized label-by-label via RFC 7816 QNAME minimization (`qname-minimisation: yes`). | **Visible to Cloudflare** (same vendor already hosting Workers/R2). Audited no-sell/no-profiling policy; client IP not written to disk; debug logs wiped within 25 h. | **Visible to Quad9** (Swiss non-profit; diversifies away from Cloudflare). Strips client IP at edge; no PII/NXDOMAIN profiling; no ECS; GDPR/RFC 8932 aligned. | **Visible to cloud host** (AWS/Hetzner). Route 53 supports VPC query logging; Hetzner resolvers (`185.12.64.1`–`2`) are shared across datacenter tenants. |
| **DNSSEC & AD bit** | **Full validation + AD bit** (`auto-trust-anchor-file`). Ready for future DANE/TLSA (#127). | **Full validation + AD bit** (including post-quantum ML-DSA-44). | **Full validation + AD bit** enabled on `9.9.9.10` as well as `9.9.9.9`. | **Broken for DANE on AWS:** Route 53 VPC Resolver ignores `DO`/`CD` bits and **never sets the `AD` bit** even when VPC DNSSEC is enabled. Hetzner DNSSEC behavior is undocumented. |
| **Filtering risk** | None (full control). | None on `1.1.1.1` (unfiltered). | **Must use `9.9.9.10` / `dns10.quad9.net`.** Default `9.9.9.9` blocks domains on threat feeds and would cause false mail auth/MX failures. | None documented. |
| **Rate limits & DNSBL impact** | **No 3rd-party QPS cap**; dedicated egress IPs avoid shared-resolver DNSBL blocks (e.g., Spamhaus). | No published user quota, but undocumented DDoS/abuse throttling; shared egress IPs are blocked by some DNSBLs. | Requests coordination above **500 QPS per egress IP** (or >5,000 users behind a forwarder); automated edge throttling possible if uncoordinated. | **AWS hard limit: 1,024 PPS per ENI** (shared with IMDS & NTP, non-increasable; silent packet drops omitted from query logs). Hetzner shared egress IPs can hit DNSBL blocks. |
| **Latency** | **Lowest on native hosts** (<1 ms local cache hit); extra hop if Workers calls an internal DoH proxy. | **Lowest from Workers** (co-located anycast / `node:dns`); low anycast from native. | Low anycast; slightly higher from Workers than co-located `1.1.1.1`. | Very low inside VPC; **unreachable from Cloudflare Workers**. |
| **Workers compatibility** | Requires a small authenticated DoH frontend (e.g., `dnsdist` / `doh-proxy` in front of Unbound). | **Native** (`https://cloudflare-dns.com/dns-query` or `node:dns`). | **Native DoH** (`https://dns10.quad9.net/dns-query`). | **Not compatible** (VPC-only). |
| **Operational complexity** | **Moderate** (run & monitor Unbound per region + root trust anchor updates). | **Zero.** | **Zero** (until >500 QPS requires coordination). | **Zero** on VPC hosts; unusable on Workers. |

Primary sources: [NLnet Labs Unbound](https://unbound.docs.nlnetlabs.nl/), [Cloudflare 1.1.1.1 Privacy Commitments](https://developers.cloudflare.com/1.1.1.1/privacy/public-dns-resolver/), [Quad9 Service Addresses & Privacy](https://www.quad9.net/service/service-addresses-and-features/), [Quad9 Enterprise/High-Volume Guidance](https://docs.quad9.net/), [AWS Route 53 Resolver Quotas & DNSSEC](https://docs.aws.amazon.com/Route53/latest/DeveloperGuide/resolver-dnssec-validation.html), [AWS VPC DNS Limits](https://docs.aws.amazon.com/vpc/latest/userguide/vpc-dns.html), [Hetzner Recursive DNS](https://docs.hetzner.com/dns-console/dns/general/recursive-name-servers/).

### 3.3 Recommendation for #107

Split by runtime so each host uses the strongest resolver it can reach cleanly:

1. **Native Relay hosts (`infra/relay` on EC2/VPS) — Self-hosted Unbound.** Running a local validating Unbound daemon (`qname-minimisation: yes`, `auto-trust-anchor-file`, `val-permissive-mode: no`) on Relay hosts eliminates third-party visibility into recipient domains, avoids AWS's silent 1,024 PPS/ENI cap and stripped AD bit, prevents shared-resolver DNSBL blocks, and is immediately ready for DANE/TLSA ([#127](https://github.com/hotkeyemail/haku/issues/127)).
2. **Compute on Cloudflare Workers — Staged DoH:**
   - **Launch (zero extra ops):** Use **Quad9 Unfiltered DoH (`https://dns10.quad9.net/dns-query`)** if Haku wants to avoid concentrating sender-domain DNS metadata with Cloudflare (its Workers/R2 vendor) while keeping strict DNSSEC and no filtering. *(Alternatively, if minimizing external dependencies and latency matters more than vendor separation—given Cloudflare already processes Compute's HTTP requests—`1.1.1.1` DoH is the zero-hop fallback.)* Never use Quad9's filtered `9.9.9.9` endpoint for mail auth.
   - **Target state (full privacy parity):** Expose an authenticated internal DoH endpoint in front of Haku's own Unbound resolvers (or run Compute natively alongside Unbound if [#105](https://github.com/hotkeyemail/haku/issues/105) selects native Compute), removing all third-party resolver operators from the sender-domain path.

# Haku Cloud deployment topology and operational cost

> Point-in-time evidence, not a decision. What Haku decided is in the [ADRs](../adr/), the [architecture](../architecture.md) and the [stack](../stack.md); what is still open is in the [issues](https://github.com/hotkeyemail/haku/issues).

Research date: 2026-12-12. Scope: **#106 — Haku Cloud deployment topology and operational cost**, verified against primary vendor pricing and platform limit documentation, building on already-established constraints in [`docs/architecture.md`](../architecture.md#haku-cloud), [`docs/adr/0002-provider-agnostic-instance-metadata.md`](../adr/0002-provider-agnostic-instance-metadata.md), [`docs/adr/0009-postgresql-job-queue-with-instance-outbox.md`](../adr/0009-postgresql-job-queue-with-instance-outbox.md), and [`docs/research/2026-12-12-haku-cloud-limits-r2-dns.md`](2026-12-12-haku-cloud-limits-r2-dns.md).

---

## Summary

| Scale Tier | Workload Assumption | Monthly Cost (with D1) | Monthly Cost (with Turso) | Cost / Instance / mo (D1 / Turso) |
| --- | --- | ---: | ---: | ---: |
| **Idle / Launch** *(idle floor)* | 0–10 Instances, minimal traffic | **$41.48** | **$46.47** *(Dev)* | — *(floor)* |
| **100 Instances** | 500 Mail Accounts, 50k emails/mo, 25 GB R2, 5 GB metadata | **$84.60** | **$89.59** *(Dev)* | **$0.85 / $0.90** |
| **1,000 Instances** | 5,000 Mail Accounts, 500k emails/mo, 250 GB R2, 50 GB metadata | **$183.69** | **$191.94** *(Scaler)* | **$0.18 / $0.19** |
| **10,000 Instances** | 50,000 Mail Accounts, 5M emails/mo, 2.5 TB R2, 500 GB metadata | **$811.42** | **$657.17** *(Scaler)* | **$0.081 / $0.066** |

*Baseline profile: Hetzner Cloud for persistent Edge + native Relay, Cloudflare Workers Paid + Hyperdrive for Compute/Worker, Cloudflare R2 for Message Objects, and Managed PostgreSQL (AWS RDS Single-AZ at Idle, Multi-AZ from 100+ Instances). Full breakdowns and AWS/Neon/Supabase variants follow below.*

### Key Takeaways

1. **Idle floor is ~$41–$46/month** on the recommended hybrid topology (Hetzner Edge/Relay + Cloudflare Workers/R2 + single-AZ managed PostgreSQL), or **~$89–$94/month** if Edge and Relay run on AWS EC2. Scale-to-zero Compute/Worker keeps per-Instance marginal cost below **$0.09/Instance/month** at 10,000 Instances.
2. **Database-per-Instance limits & crossover (D1 vs. Turso):**
   - Both **Cloudflare D1** (100,000 DBs included on Workers Paid; up to 1,000,000 max at $0.10/extra DB/mo) and **Turso** (unlimited DBs and unlimited active DBs on all paid plans) fit Haku's 1-DB-per-Instance model through 10,000+ Instances.
   - **Cost crossover:** D1 is slightly cheaper up to ~1,000 Instances (included 5 GB / 25B reads / 50M writes in the $5 Workers Paid plan). At **10,000 Instances (500 GB metadata)**, **Turso Scaler ($267.00/mo)** is **37% cheaper than D1 ($421.25/mo)** because Turso's storage overage is $0.50/GB vs. D1's $0.75/GB and Scaler includes 100M writes vs. D1's 50M.
   - **Operational constraint:** A single Cloudflare Worker script is capped at **~5,000 static D1 bindings**, and D1's HTTP REST API is subject to Cloudflare's global **1,200 requests / 5 minutes** rate limit. Running 10,000 D1 databases therefore requires sharded Pool Workers or Dynamic Worker Loaders—and **D1 cannot practically serve a native Rust Compute fallback**. Turso connects over HTTP/Hrana by per-Instance URL with no binding cap and works identically from both Workers and native Compute.
3. **Avoid AWS EC2 for persistent Edge at scale:** AWS's $0.09/GB internet egress turns Edge's passthrough traffic (SMTP ingest → Compute, Compute/R2 → IMAP/JMAP clients) into **~$450/mo of egress fees** at 10,000 Instances—more than the entire Compute, R2, and Edge VPS bill combined. Hetzner Cloud includes **20 TB/server/month** (EU) for $0.
4. **PostgreSQL cannot scale to zero in production:** Haku's Edge routing long-poll, `LISTEN`/`NOTIFY` hints (IMAP IDLE / JMAP EventSource), and Worker's 30-second `sending_catalog` heartbeat keep the Platform Registry awake continuously. Size and price PostgreSQL as an always-on Multi-AZ service from 100+ Instances onward.
5. **Launch profile (0–100 Instances) costs ~$26–28/month** with Turso Free, PlanetScale Postgres `PS-5` HA and two OVHcloud Edge + Relay nodes. Neon Free and Aiven Free cannot carry the always-on Platform Registry. See [§5](#5-launch-profile-0100-instances).

---

## 1. Primary-Source Pricing & Limits

All rates verified against official vendor documentation on 2026-12-12.

### 1.1 Cloudflare Workers Paid & Hyperdrive

| Metric | Included (Workers Paid) | Overage Rate | Key Constraints | Primary Source |
| --- | --- | --- | --- | --- |
| **Base plan** | **$5.00 / month** | — | Required for Haku Cloud (Free's 10 ms CPU is unviable; see [#108](2026-12-12-haku-cloud-limits-r2-dns.md)) | [Workers Pricing](https://developers.cloudflare.com/workers/platform/pricing/) |
| **Requests** | **10M / month** | **$0.30 / million** | Inbound requests billed; outbound subrequests not billed | [Workers Pricing](https://developers.cloudflare.com/workers/platform/pricing/) |
| **CPU time** | **30M CPU ms / month** | **$0.02 / million CPU ms** | Active CPU only (I/O waits on R2, D1/Turso, Hyperdrive, DoH are free). Max 30 s default / 5 min configurable per invocation | [Workers Pricing](https://developers.cloudflare.com/workers/platform/pricing/) |
| **Memory** | **128 MB / isolate** | Hard cap | Shared across concurrent requests in one isolate; streaming required | [Workers Limits](https://developers.cloudflare.com/workers/platform/limits/) |
| **Bandwidth / Egress** | **$0 / GB** | $0 | No data transfer fees | [Workers Pricing](https://developers.cloudflare.com/workers/platform/pricing/) |
| **Hyperdrive** | **Included in Workers Paid** | **$0** | Global PostgreSQL connection pooling & optional query caching; $0 query/egress fees | [Hyperdrive Pricing](https://developers.cloudflare.com/hyperdrive/platform/pricing/) |

### 1.2 Instance Metadata: Cloudflare D1 vs. Turso

| Dimension | Cloudflare D1 (Workers Paid) | Turso (Developer / Scaler / Pro) |
| --- | --- | --- |
| **Base subscription** | **$0 extra** (bundled with $5/mo Workers Paid) | **Developer:** $4.99/mo *(annual)* · **Scaler:** $29/mo *($24.92 annual)* · **Pro:** $499/mo *($416.58 annual)* |
| **Max DBs per account / org** | **100,000 included**; up to **1,000,000 max** ($0.10/extra DB/mo). *(Free: 10 DBs)* | **Unlimited** total DBs and **unlimited active DBs** on all paid plans *(active-DB caps removed)*. *(Free: 100 DBs)* |
| **Max size per DB** | **10 GB** (Paid) / 500 MB (Free) | Configurable (SQLite 281 TB ceiling; plan quota pools across DBs) |
| **Storage included / overage** | **5 GB** included / **$0.75 / GB-mo** | **Dev:** 9 GB (+$0.75/GB) · **Scaler:** 24 GB (+$0.50/GB) · **Pro:** 50 GB (+$0.45/GB) |
| **Rows read included / overage** | **25B / mo** included / **$0.001 / M** ($1.00 / B) | **Dev:** 2.5B (+$1.00/B) · **Scaler:** 100B (+$0.80/B) · **Pro:** 250B (+$0.75/B) |
| **Rows written included / overage** | **50M / mo** included / **$1.00 / M** | **Dev:** 25M (+$1.00/M) · **Scaler:** 100M (+$0.80/M) · **Pro:** 250M (+$0.75/M) |
| **Per-tenant routing from Workers** | **~5,000 static bindings/Worker cap.** Beyond that requires sharded Pool Workers or Dynamic Worker Loaders. REST API capped at **1,200 req / 5 min** globally. | **Dynamic URL routing** (`libsql://<db>.turso.io` over HTTP/Hrana). No binding count limit. |
| **Native Compute fallback** | **Blocked in practice** (REST API 1,200 req / 5 min cap; no wire driver) | **Native support** (`libsql` / HTTP Hrana directly from Tokio/Rust) |
| **PITR / Backups** | Time Travel (30-day restore on Paid) | **Dev:** 3 days · **Scaler:** 14 days · **Pro:** 30 days |
| **Primary sources** | [D1 Pricing](https://developers.cloudflare.com/d1/platform/pricing/), [D1 Limits](https://developers.cloudflare.com/d1/platform/limits/), [CF API Limits](https://developers.cloudflare.com/fundamentals/api/reference/limits/) | [Turso Pricing](https://turso.tech/pricing), [Turso Docs](https://docs.turso.tech/) |

### 1.3 Cloudflare R2 (Message Objects)

Already verified in [`docs/research/2026-12-12-haku-cloud-limits-r2-dns.md`](2026-12-12-haku-cloud-limits-r2-dns.md):

| Metric | Standard Rate (New PAYG) | Monthly Free Tier | Notes |
| --- | --- | --- | --- |
| **Storage** | **$0.0185 / GB-month** | 10 GB-month | Legacy PAYG $0.015 grandfathered until 2027-03-15 |
| **Class A ops** (`PutObject`, `ListObjects`, etc.) | **$4.50 / million** | 1 million | `onlyIf` conditional create-once + SHA-256 supported |
| **Class B ops** (`GetObject`, `HeadObject`) | **$0.36 / million** | 10 million | — |
| **Deletes** (`DeleteObject`) & **Egress** | **$0** | Unlimited | Zero internet egress fee |

Primary source: [Cloudflare R2 Pricing](https://developers.cloudflare.com/r2/pricing/).

### 1.4 Managed PostgreSQL (Platform Registry & Job Queue)

| Provider & Tier | Compute Rate | Storage Rate | Always-On Monthly Estimates (Compute + Storage) | HA & Notes |
| --- | --- | --- | --- | --- |
| **AWS RDS PostgreSQL** (`us-east-1`, Graviton `db.t4g`, gp3) | `micro` (1 GB): $0.016/hr ($11.68/mo)<br>`small` (2 GB): $0.032/hr ($23.36/mo)<br>`medium` (4 GB): $0.065/hr ($47.45/mo)<br>`large` (8 GB): $0.130/hr ($94.90/mo)<br>*(Multi-AZ = 2×)* | **$0.115 / GB-mo** (Single-AZ)<br>**$0.230 / GB-mo** (Multi-AZ) | Idle (`micro` 1-AZ, 20 GB): **$13.98**<br>100 (`small` M-AZ, 20 GB): **$51.32**<br>1k (`medium` M-AZ, 50 GB): **$106.40**<br>10k (`large` M-AZ, 100 GB): **$212.80** | Synchronous Multi-AZ failover; predictable flat billing; native `LISTEN`/`NOTIFY`. [AWS RDS Pricing](https://aws.amazon.com/rds/postgresql/pricing/) |
| **Neon** (Launch / Scale) | **Launch:** $0.106 / CU-hr (up to 16 CU)<br>**Scale:** $0.222 / CU-hr (up to 56 CU)<br>*(1 CU ≈ 1 vCPU, 4 GB RAM)* | **$0.35 / GB-mo** (+$0.20/GB-mo PITR history; 500 GB egress free) | Idle (0.25 CU Launch, 2 GB): **$20.05**<br>100 (0.5 CU Launch, 10 GB): **$42.19**<br>1k (1 CU Launch, 25 GB): **$86.13**<br>10k (2 CU Launch / Scale, 100 GB): **$189.76 / $359.12** | Autoscaling + instant branching; scale-to-zero disabled in prod due to Edge/Worker polling. [Neon Pricing](https://neon.com/pricing) |
| **Supabase Pro** | **$25/mo base** (incl. $10 credit = Micro).<br>Small: +$5 net · Medium: +$50 net · Large: +$100 net | **8 GB** included; overage billed per GB (~$0.125/GB) | Idle (Micro): **$25.00**<br>100 (Small, 10 GB): **~$30.25**<br>1k (Medium, 25 GB): **~$77.13**<br>10k (Large, 100 GB): **~$136.50** | Single-AZ by default (read replicas / HA extra); simple fixed tiers. [Supabase Pricing](https://supabase.com/pricing) |

### 1.5 Persistent Edge & Native Relay Hosts

| Provider | Instance / Component | Specs | Approx. Monthly Price | Bandwidth & Port 25 Policy |
| --- | --- | --- | ---: | --- |
| **Hetzner Cloud** *(EU / US)* | `CX23` (cost-optimized) | 2 vCPU, 4 GB RAM, 40 GB NVMe | **~$5.00 / mo** (€3.79–€5.99) | **20 TB included** (EU) / 1 TB (US, ~€1/TB overage). **Outbound port 25/465 blocked** until account is ≥1 month old + 1 paid invoice, then unlocked via support ticket per project. [Hetzner Cloud](https://www.hetzner.com/cloud/) |
| **Hetzner Cloud** | `CX32` | 4 vCPU, 8 GB RAM, 80 GB NVMe | **~$8.00 / mo** (~€6.80) | Same as above |
| **Hetzner Cloud** | `LB11` / `LB21` Load Balancer | 10k / 20k+ concurrent connections, IPv4+IPv6 | **~$6.00 / ~$17.00 / mo** | 20 TB included (EU) |
| **AWS EC2** *(us-east-1)* | `t4g.small` / `t4g.medium` / `t4g.large` | 2 vCPU 2 GB / 2 vCPU 4 GB / 2 vCPU 8 GB (Graviton2) | **$12.26 / $24.53 / $49.06 / mo** | **100 GB/mo free, then $0.09/GB egress.** Outbound port 25 throttled by default; unlocked via AWS Support form + rDNS on Elastic IP (**$3.65/mo per EIP**). [AWS EC2 Pricing](https://aws.amazon.com/ec2/pricing/on-demand/) |
| **AWS NLB** | Network Load Balancer | L4 TCP/TLS passthrough | **~$16.43 / mo** + LCU | Required for HA TCP (SMTP/IMAP) on AWS |

---

## 2. Scale-Tier Cost Model (Idle, 100, 1k, 10k Instances)

### 2.1 Workload Assumptions

Each tier scales linearly from the same per-Instance profile (~5 Mail Accounts/Instance, ~100 emails/Mail Account/month, ~500 KB average stored message, ~50 MB metadata/Instance):

| Parameter | Idle / Launch | 100 Instances | 1,000 Instances | 10,000 Instances | Basis |
| --- | ---: | ---: | ---: | ---: | --- |
| **Instances** | 0–10 | 100 | 1,000 | 10,000 | 1 SQLite DB per Instance |
| **Mail Accounts** | 0–50 | 500 | 5,000 | 50,000 | 5 accounts / Instance |
| **Emails / month** | <1,000 | 50,000 | 500,000 | 5,000,000 | ~80% inbound, ~20% outbound |
| **R2 Storage** | <1 GB | 25 GB | 250 GB | 2,500 GB (2.5 TB) | ~500 KB avg Message Object |
| **R2 Class A / B ops** | <10k | 0.06M / 0.25M | 0.6M / 2.5M | 6M / 25M | 1.2× PUTs, 5× GET/HEADs per email |
| **Metadata Storage** | <0.5 GB | 5 GB | 50 GB | 500 GB | 50 MB / Instance |
| **DB Rows Read / Written** | <0.1B / <0.1M | 0.06B / 1M | 0.6B / 10M | 6B / 100M | ~20 writes/email; ~100 rows/sync |
| **Workers Requests** | <0.1M | 0.7M | 7.0M | 70.0M | 4 calls/email + 1,000 syncs/acct/mo |
| **Workers CPU ms** | <0.5M | 3.5M | 35.0M | 350.0M | ~5 ms avg active CPU/req (I/O free) |

*Sensitivity check on DB reads:* Even if unindexed IMAP/JMAP searches multiply row reads by 5× (30B rows read at 10,000 Instances), D1's overage above 25B is only **$5.00/mo** and Turso Scaler remains $0 overage (100B included). **Metadata storage ($/GB-mo) and row writes dominate Instance DB cost, not reads.**

### 2.2 Detailed Monthly Cost Breakdown (Recommended Hybrid Profile)

*Profile: Hetzner Cloud (Edge + Relay) · Cloudflare Workers Paid + Hyperdrive (Compute + Worker) · Cloudflare R2 (Message Objects) · AWS RDS PostgreSQL (Single-AZ at Idle, Multi-AZ at 100+).*

| Component | Idle / Launch | 100 Instances | 1,000 Instances | 10,000 Instances | Notes |
| --- | ---: | ---: | ---: | ---: | --- |
| **Cloudflare Workers Paid + Hyperdrive** | $5.00 | $5.00 | $5.10 | $29.40 | Base $5; 10k adds 60M req ($18) + 320M CPU ms ($6.40) |
| **Cloudflare R2** | $0.00 | $0.28 | $4.44 | $73.97 | Net of free tier (10 GB, 1M A, 10M B); $0 egress |
| **Managed PostgreSQL (RDS)** | $13.98 | $51.32 | $106.40 | $212.80 | `t4g.micro` 1-AZ → `small`/`medium`/`large` Multi-AZ |
| **Persistent Edge + Relay (Hetzner)** | $22.50 | $28.00 | $34.00 | $74.00 | 2×–4× Edge + LB + 1×–4× Relay + IPv4s; 20 TB/node |
| **Subtotal (Shared Infra)** | **$41.48** | **$84.60** | **$149.94** | **$390.17** | Identical regardless of D1 vs. Turso |
| | | | | | |
| **Option A: Cloudflare D1** | **$0.00** | **$0.00** | **$33.75** | **$421.25** | 1k: 45 GB×$0.75; 10k: 495 GB×$0.75 + 50M writes×$1 |
| **Total Monthly (with D1)** | **$41.48** | **$84.60** | **$183.69** | **$811.42** | — |
| **Cost / Instance / mo (with D1)** | *(idle floor)* | **$0.85** | **$0.18** | **$0.081** | — |
| | | | | | |
| **Option B: Turso** *(Dev → Scaler)* | **$4.99** | **$4.99** | **$42.00** | **$267.00** | Idle/100: Dev ($4.99); 1k: Scaler ($29+$13); 10k: Scaler ($29+$238) |
| **Total Monthly (with Turso)** | **$46.47** | **$89.59** | **$191.94** | **$657.17** | *(Turso Pro for 30-day PITR at 10k = $701.50 → $1,091.67 total)* |
| **Cost / Instance / mo (with Turso)** | *(idle floor)* | **$0.90** | **$0.19** | **$0.066** | — |

### 2.3 Infrastructure Variant Comparison (AWS-Only Edge/Relay vs. Hetzner)

| Edge + Relay Host Profile | Idle / Launch | 100 Instances | 1,000 Instances | 10,000 Instances | Primary Cost Driver |
| --- | ---: | ---: | ---: | ---: | --- |
| **Hetzner Cloud** *(recommended)* | $22.50 | $28.00 | $34.00 | $74.00 | Compute + LB only (20 TB/node EU traffic included) |
| **AWS EC2 + NLB + EIPs (compute only)** | $70.17 | $88.66 | $138.19 | $518.53 | Graviton `t4g`, NLB ($16+/mo), EIPs ($3.65/IP) |
| **AWS EC2 internet egress ($0.09/GB)** | ~$0.00 | ~$2.25 | ~$45.00 | **~$450.00** | ~5 TB/mo Edge passthrough (SMTP→Compute + IMAP/JMAP→clients) |
| **AWS EC2 Edge+Relay Total** | **$70.17** | **$90.91** | **$183.19** | **$968.53** | **13× more expensive than Hetzner at 10k Instances** |

*Note on Native Compute + Worker Fallback:* Replacing Cloudflare Workers Compute/Worker with native Rust containers on Hetzner adds only **~$10/mo** at Idle/100 Instances (2× `CX23`) and **~$32–$48/mo** at 10,000 Instances (4×–6× `CX32`), while keeping R2 over the S3 API ($0 egress) and Turso over HTTP/Hrana.

---

## 3. D1 vs. Turso: Technical & Cost Comparison for 1-DB-per-Instance

| Criterion | Cloudflare D1 | Turso | Winner for Haku Cloud |
| --- | --- | --- | --- |
| **Account DB count cap** | 100,000 included (1,000,000 max at $0.10/extra DB) | Unlimited total & unlimited active DBs | **Tie** (both exceed 10k Instances easily) |
| **Dynamic per-Instance access from Workers** | **Hard friction:** ~5,000 static bindings/Worker script. Requires sharded Pool Workers or Dynamic Worker Loaders; REST API capped at 1,200 req/5 min. | **Clean:** Dynamic HTTP/Hrana URL per Instance (`libsql://<id>.turso.io`) resolved from Platform Registry. | **Turso** |
| **Cost at 0–1,000 Instances** | **$0–$33.75/mo** (included 5 GB / 50M writes) | **$4.99–$42.00/mo** (Dev/Scaler) | **D1** (by ~$5–$8/mo) |
| **Cost at 10,000 Instances (500 GB)** | **$421.25/mo** ($0.75/GB + $1/M writes) | **$267.00/mo** ($0.50/GB, 100M writes incl.) | **Turso** (**37% cheaper**) |
| **Native Compute fallback compatibility** | **No** (REST API 1,200 req/5 min blocks production use) | **Yes** (identical HTTP/Hrana protocol from Rust/Tokio) | **Turso** |
| **Workers latency** | Co-located on Cloudflare's network (native binding) | Extra HTTP hop from Workers to Turso region (mitigated by co-locating region) | **D1** |

**Recommendation for [ADR 0002](../adr/0002-provider-agnostic-instance-metadata.md):** Keep both adapters behind the provider-agnostic storage trait, but **validate Turso first as the primary Haku Cloud metadata backend** if Haku wants zero static-binding sharding complexity, lower cost above ~2,000 Instances, and seamless fallback to native Compute. If D1 is chosen for launch to minimize vendor count and Workers latency, plan the Pool Worker / Dynamic Worker Loader topology before crossing ~2,000–5,000 Instances.

---

## 4. Recommended Haku Cloud Deployment Topology

### 4.1 Architecture & Request Paths

```text
                        ┌──────────────────────────────────────────────────────┐
                        │                 Public Internet                      │
                        └───────┬──────────────────────────┬───────────────────┘
                                │ SMTP 25/465/587          │ HTTPS (Console / API)
                                │ IMAP 143/993 · JMAP 443  │
                                ▼                          ▼
               ┌────────────────────────────────┐  ┌───────────────────────────┐
               │   L4 Load Balancer (Hetzner)   │  │  Control Plane (Workers / │
               │   LB11/LB21 · TCP passthrough  │  │  Pages: Console + API)    │
               └───────────────┬────────────────┘  └─────────────┬─────────────┘
                               │                                 │
              ┌────────────────┴────────────────┐                │
              ▼                                 ▼                │
    ┌──────────────────┐              ┌──────────────────┐       │
    │ Edge Node 1 (HA) │              │ Edge Node 2 (HA) │       │
    │ infra/edge (TLS) │              │ infra/edge (TLS) │       │
    └────────┬─────────┘              └────────┬─────────┘       │
             └────────────────┬────────────────┘                 │
                              │ Internal HTTPS (Edge secret)     │ Internal HTTPS
                              ▼                                  ▼ (CP secret)
               ┌──────────────────────────────────────────────────────────────┐
               │       Cloudflare Workers Paid: Compute & Worker              │
               │  • Compute: mail ops, auth, DKIM, Outbox publish, DoH DNS    │
               │  • Worker: job claim/delivery, retries, sending controls     │
               └───┬──────────────────┬──────────────────┬────────────────┬───┘
                   │ Workers Binding  │ HTTP/Hrana or    │ Hyperdrive     │ HTTPS + Bearer
                   │ (0 egress)       │ D1 Pool Binding  │ (pooled PG)    │ (Expect: 100-cont)
                   ▼                  ▼                  ▼                ▼
         ┌──────────────────┐ ┌──────────────┐ ┌──────────────────┐ ┌───────────────────┐
         │  Cloudflare R2   │ │ Turso / D1   │ │ Managed Postgres │ │ Native Relay Pool │
         │  Message Objects │ │ 1 DB per     │ │ (Multi-AZ RDS)   │ │ infra/relay +     │
         │  messages/<id>/  │ │ Instance     │ │ Registry, Queue, │ │ Unbound DNS       │
         │  <sha256>        │ │              │ │ NOTIFY, Outbox   │ │ (Probation + Std) │
         └──────────────────┘ └──────────────┘ └──────────────────┘ └─────────┬─────────┘
                                                                              │ Port 25 + PTR
                                                                              ▼
                                                                     Remote MX Servers
```

### 4.2 Regional Placement

- **Single primary region at launch** (e.g., **EU-Central: Frankfurt/Falkenstein** or **US-East: Virginia/Ashburn**) to keep every hop inside <5 ms RTT:
  - **Edge + Relay:** Hetzner EU (`fsn1`/`nbg1` or `hel1`) or Hetzner US (`ash`) + AWS `eu-central-1` / `us-east-1` if using AWS for Relay IP pools.
  - **Managed PostgreSQL:** Same metro as Edge and Turso/D1 primary (e.g., AWS RDS `eu-central-1` or `us-east-1`), fronted by Cloudflare Hyperdrive.
  - **Cloudflare Workers + R2:** Enable **Smart Placement** on Compute/Worker so Cloudflare executes isolates near PostgreSQL and Turso/D1 rather than at the client's nearest PoP, cutting multi-query round-trips during IMAP/JMAP sync and delivery.
  - **Turso / D1:** Pin primary group/location hint to the same metro (`fra` / `iad` / `weur` / `enam`).

### 4.3 High Availability & Failover

| Layer | HA Strategy | Degraded Behavior |
| --- | --- | --- |
| **Edge (`infra/edge`)** | **2+ active nodes** across separate hosts/zones behind an L4 TCP load balancer (for IMAP/JMAP/Submission) and equal-priority MX records or LB VIP (for inbound SMTP). Stateless except for in-memory route cache and TLS sessions. | If one node fails, LB drains/drops it; SMTP senders retry (`4xx`), IMAP/JMAP clients reconnect to surviving node. During a brief PostgreSQL outage, Edge serves stale cached routes for up to **1 hour** ([`docs/architecture.md`](../architecture.md#routing)). |
| **Compute & Worker** | **Cloudflare Workers** (inherently multi-zone, auto-scaling). Cron trigger every minute sweeps missed Outbox flags and due jobs as backup to on-demand wakeups ([ADR 0009](../adr/0009-postgresql-job-queue-with-instance-outbox.md)). | Stateless; automatic regional failover by Cloudflare. |
| **Platform Registry (PG)** | **Multi-AZ managed PostgreSQL** (RDS Multi-AZ from 100+ Instances) with automated failover (~60 s) and daily snapshots + PITR. | Inbound SMTP/IMAP continues via Edge's 1-hour route cache for read/login checks where cached; job-creating operations fail cleanly with `451` / `serverUnavailable` until PG recovers (zero silent loss). |
| **Instance DBs & R2** | Managed replication + PITR (Turso 14–30 day PITR / D1 Time Travel; R2 durable object storage). | Per-Instance blast radius; one Instance's failure does not affect others. |
| **Relay Pool (`infra/relay`)** | **2+ Relay nodes** separating **Probation** and **Standard** IP pools ([ADR 0005](../adr/0005-relay-pool-with-sending-controls.md)), each running local recursive **Unbound** DNS. | If a Relay node is down or saturated (`HTTP 429`), Worker defers the batch (60 s on saturation, exponential backoff on failure) and retries on healthy pool nodes without losing delivery state. |

### 4.4 Fallback Path to Native Compute & Worker

If [`#105`](https://github.com/hotkeyemail/haku/issues/105) (Workers execution trial) hits blockers—such as 128 MB isolate memory pressure during 25 MiB MIME composition/DKIM signing, `workers-rs` gaps, or `LISTEN`/`NOTIFY` long-poll ergonomics for IMAP IDLE / JMAP EventSource—Haku Cloud can fall back cleanly with **zero changes to storage or protocol clients**:

1. Deploy `infra/compute` and `infra/worker` as native Rust containers on the same Hetzner cluster (2× `CX23` at launch ≈ **+$10/mo**, scaling to 4×–6× `CX32` ≈ **+$32–$48/mo** at 10,000 Instances).
2. Keep **Cloudflare R2** via its S3-compatible API (`$0` egress, same `If-None-Match: *` and `SHA256` integrity).
3. Keep **Turso** via HTTP/Hrana (no static binding cap, identical schema/adapter)—note that **D1 is not viable under native Compute** due to the 1,200 req/5-min REST API cap.
4. Connect directly to **PostgreSQL** over private/TLS pooling (eliminating Hyperdrive and enabling native `LISTEN`/`NOTIFY` for zero-poll IMAP IDLE and JMAP EventSource).
5. Point Compute directly at the local **Unbound** resolver on the VPC, removing third-party DoH from the inbound mail auth path immediately.

---

## 5. Launch Profile (0–100 Instances)

The scale-tier model above prices a production-shaped topology from day one. For launch, Haku Cloud trades some headroom for a lower floor while keeping every stateful service managed. Free-tier and entry-plan limits below were checked against the vendors' pricing pages on 2026-12-12.

### 5.1 Profile

| Component | Launch choice | Monthly |
| --- | --- | ---: |
| **Compute & Worker** | Cloudflare Workers Paid + Hyperdrive (Free's 10 ms CPU is unviable) | $5.00 |
| **Message Objects** | Cloudflare R2 (≈25 GB at 100 Instances, net of free tier) | ~$0.28 |
| **Instance metadata** | Turso Free | $0.00 |
| **Platform Registry & Job Queue** | PlanetScale Postgres `PS-5` HA (1 primary + 2 replicas), storage and egress billed separately | $15.00 + storage |
| **Edge + Relay** | 2× OVHcloud instances under Dokploy, both running Edge and Relay (one exists already) | ~€5–7 for the second |
| **Total** | | **~$26–28 + Postgres storage** |

That is roughly a third of the $84.60 the production-shaped model gives at 100 Instances.

### 5.2 Instance metadata: Turso Free

| Limit | Turso Free | Model at 100 Instances |
| --- | --- | --- |
| Databases | 100 | 100 (plus any staging or test databases) |
| Storage | 5 GB | ≈5 GB (50 MB/Instance) |
| Rows read / month | 500M | ≈60M |
| Rows written / month | 10M | ≈1M |
| Point-in-time restore | 1 day | — |

Source: [Turso Pricing](https://turso.tech/pricing). Turso's [usage and billing docs](https://docs.turso.tech/help/usage-and-billing) say a query over a plan quota fails with `BLOCKED`. Under [ADR 0007](../adr/0007-accept-mail-only-after-durable-storage.md) that rejects new mail with temporary errors rather than losing it, but it is still an outage. Database count and storage both reach their limit at 100 Instances, so move to **Developer ($4.99/mo: unlimited databases, 9 GB, 10-day PITR)** at roughly 70–80 Instances.

### 5.3 Platform Registry: why not a free tier

PostgreSQL holds no mail content, but it holds routing, the job queue, Outbox flags and Sending Activations, so mail stops when it does ([architecture](../architecture.md#background-work)). It is never idle: Worker refreshes `sending_catalog` and each activation every 30 seconds, Edge long-polls for routing revisions, and IMAP IDLE and JMAP EventSource wait on `LISTEN`/`NOTIFY`.

| Option | Price | Fit |
| --- | ---: | --- |
| **Neon Free** | $0 | **Not viable.** 100 CU-hours/project/month covers a 0.25 CU compute for 400 of 730 hours, and scale-to-zero (5 min) cannot fire under constant traffic. The allowance runs out around day 17, and the project is suspended until the next period. [Neon Plans](https://neon.com/docs/introduction/plans) |
| **Aiven Free** | $0 | **Not for production.** 1 CPU, 1 GB RAM, 1 GB storage, `max_connections` 20, a single disaster-recovery backup, no SLA, and Aiven may change the cloud or region at any time. Developer ($5) and Hobbyist ($12) are single-node with a single backup; the first plan with a standby node is Business ($180). [Aiven Pricing](https://aiven.io/pricing?product=pg), [Aiven free tier](https://aiven.io/docs/products/postgresql/concepts/pg-free-tier) |
| **PlanetScale Postgres `PS-5`** | $5 single node / **$15 HA** | **Recommended.** No free tier. `PS-5` is 1/16 vCPU and 512 MiB RAM; HA is 1 primary + 2 replicas. Backups run every 12 hours with 2-day retention and PITR in that window at no extra charge. `PS-10` HA (1/8 vCPU, 1 GiB) is $30 on arm64 when 512 MiB gets tight. Prices are for AWS `us-east-1`. [PlanetScale Pricing](https://planetscale.com/pricing), [Backups](https://planetscale.com/docs/postgres/backups) |

PlanetScale's managed PgBouncer runs only in transaction pooling mode, which does not support `LISTEN`/`NOTIFY` or session-level advisory locks. Edge, Worker and any native Compute must connect directly to the primary on port 5432 for notifications; pooled traffic can use port 6432 or Hyperdrive ([PlanetScale connecting](https://planetscale.com/docs/postgres/connecting)). Whether `LISTEN` works over Hyperdrive was not verified.

### 5.4 Edge and Relay on OVHcloud with Dokploy

- **Port 25:** OVHcloud blocks outbound port 25 by default on Public Cloud and some VPS ranges, and blocks it automatically on abuse ([relay study](2026-12-12-haku-cloud-relay-reputation.md)). Confirm the product type and have the block lifted before the Relay sends.
- **PTR:** self-serve for IPv4 and IPv6. Set it on both IPs and check each against Spamhaus ZEN and Microsoft SNDS before admitting it to a pool.
- **Ports:** Edge needs raw TCP on 25, 465, 587, 143 and 993 and the client's address. Dokploy's Traefik holds 80 and 443, so route JMAP through Traefik or run Edge with host networking.
- **Redundancy:**
  - Inbound SMTP fails over through two MX records of equal priority.
  - IMAP, JMAP and Submission have no load balancer. With DNS round-robin, a client that resolves to a failed node fails until DNS changes.
- **IP warm-up:** each Relay IP builds its own reputation, so ramp both from low volume.

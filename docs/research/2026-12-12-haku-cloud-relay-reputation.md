# Haku Cloud relay hosting and bounce/complaint thresholds

> Point-in-time evidence, not a decision. What Haku decided is in the [ADRs](../adr/), the [architecture](../architecture.md) and the [stack](../stack.md); what is still open is in the [issues](https://github.com/hotkeyemail/haku/issues).

Research date: 2026-12-12. Scope: two Haku Cloud operational questions for [#100](https://github.com/hotkeyemail/haku/issues/100) (unblocking [#101](https://github.com/hotkeyemail/haku/issues/101), reputation-based sending controls and operator notifications), verified against primary provider documentation and mailbox-provider policies:

1. **Relay hosting providers (`infra/relay`):** Compare AWS EC2, Hetzner Cloud, Vultr, Scaleway, DigitalOcean, and OVHcloud on outbound TCP port 25 policy, reverse DNS (PTR) for IPv4 and IPv6, dedicated clean IPv4 availability, IP reputation / Spamhaus PBL & SBL risk, and monthly pricing.
2. **Industry bounce and complaint thresholds:** Gather primary-source limits from Google & Yahoo Bulk Sender Guidelines (2024–2026), Microsoft Outlook.com / SNDS / JMRP (May 2025+ requirements), and major ESP enforcement benchmarks (Amazon SES, Postmark, Mailgun, SendGrid), then synthesize concrete, implementable thresholds, minimum sample sizes, and probation-to-standard pool rules for Haku Cloud.

Background constraints from Haku's architecture: Cloudflare Workers cannot open outbound port 25, so Worker keeps the queue and sending controls and hands the final direct-to-MX SMTP connection to a Haku-operated **Relay Pool** on hosts that allow port 25 and configurable PTR ([ADR 0005](../adr/0005-relay-pool-with-sending-controls.md), [architecture](../architecture.md#haku-cloud-sending-controls)). Bulk and marketing mail is out of scope at launch. A sending pause stops outbound mail only; receiving, IMAP, and JMAP keep working. Native Relay hosts run local recursive Unbound with QNAME minimization and DNSSEC validation ([architecture](../architecture.md#haku-cloud)).

---

## Summary

| Question | Finding | Recommendation |
| --- | --- | --- |
| **Relay hosting provider** | **AWS EC2** offers the cleanest IP reputation baseline, predictable port 25 approval (~48h, no 30-day billing wait), programmatic IPv4 PTR (`modify-address-attribute`), and multi-region / BYOIP scaling—at ~$9.78–$15.91/mo per host+EIP (plus egress). **Hetzner Cloud** is ~50% cheaper (~$4.70–$7.10/mo with 20 TB traffic) with best-in-class self-serve IPv4 **and** IPv6 PTR, but blocks outbound ports 25/465 until an account is **≥ 30 days old and has paid its first invoice**. **DigitalOcean** effectively blocks port 25 permanently on new accounts; **Vultr** frequently denies port 25 tickets and has higher recycled-IP blocklist risk. | Launch **primary US/EU pools on AWS EC2** (`t4g.micro` / `t4g.small` ARM64 + Elastic IPs, `ipv4`-only unless IPv6 PTR is provisioned via Support). Provision a **Hetzner Cloud** account 30+ days ahead as a **secondary EU / cost-optimized pool** for provider diversity and dual-stack IPv4+IPv6 PTR. Pre-flight check every allocated IP against Spamhaus ZEN and Microsoft SNDS before pool admission. |
| **Bounce & complaint thresholds** | Google & Yahoo enforce a **< 0.30%** hard spam-complaint ceiling (target **< 0.10%**), calculated on inbox-delivered mail; Microsoft enforces SPF+DKIM+DMARC at > 5,000/day (May 2025) and monitors complaints/traps via SNDS & JMRP. Major ESPs warn/review at **5% hard bounce / 0.10% complaint** and pause at **10% hard bounce / 0.10%–0.50% complaint**. Amazon SES avoids fixed-window false positives via a **representative volume** lookback. | Use **dual rolling windows (24h spike + 7d sustained)** with **minimum sample volume (`N`) and minimum absolute event count (`k`)** guards. For established (`standard` pool) Instances: **complaints** warn at `≥ 0.08%`, throttle at `≥ 0.15% (24h) / 0.12% (7d)`, **auto-pause at `≥ 0.25% (24h) / 0.20% (7d)`** (`N ≥ 200`, `k ≥ 3`); **hard bounces** warn at `≥ 3.0%`, throttle at `≥ 5.0%`, **auto-pause at `≥ 10.0% (24h) / 8.0% (7d)`** (`N ≥ 50`, `k ≥ 8`). Start new Instances in a separate **`probation` pool** (50 → 250 recipients/day ramp) with tighter sample guards (`N ≥ 25`) until 14 clean days. |

---

## 1. Relay hosting providers (`infra/relay`)

Direct-to-MX delivery requires four infrastructure primitives per Relay Pool slot: **(1) unblocked outbound TCP port 25**, **(2) stable, dedicated public IPv4** (and optionally IPv6) with clean reputation, **(3) configurable Forward-Confirmed Reverse DNS (FCrDNS / PTR)** matching the Relay's `EHLO` hostname, and **(4) low-friction IP isolation** so `probation`, `standard`, and `dedicated` pools never share egress IPs.

### 1.1 Provider comparison matrix

| Provider | Outbound port 25 policy | Reverse DNS / PTR (IPv4 & IPv6) | Dedicated IPv4 availability | IP reputation / Spamhaus (PBL/SBL/CSS) | Entry monthly price (compute + 1 IPv4) | Verdict |
| --- | --- | --- | --- | --- | --- | --- |
| **AWS EC2** | Blocked by default per Region; removable via AWS Support form (~48h review; requires anti-spam plan & EIPs). | **IPv4:** Self-serve via Console / CLI (`modify-address-attribute`). **IPv6:** Support ticket / `ip6.arpa` delegation only (not self-serve). | Elastic IPs (5/Region default, quota-increasable); BYOIP `/24` supported. | **Best cloud baseline** (default port 25 block curbs casual abuse), but recycled EIPs can still appear on PBL/SBL/CSS—must pre-screen. | **~$9.78/mo** (`t4g.micro` ~$6.13 + EIP ~$3.65, `us-east-1`) + EBS/egress; `t3.micro` ~$11.24/mo; `t4g.small` ~$15.91/mo. | **Primary recommendation** |
| **Hetzner Cloud** | Outbound ports **25 & 465** blocked by default; unblock request eligible only after **account ≥ 30 days old + first invoice paid** (case-by-case). | **IPv4 & IPv6:** Free, self-serve via Cloud Console and REST API. | Primary IPv4 **€0.50/mo** add-on; Floating IPs available. | **Moderate risk** (budget VPS attracts abusers); strict/fast Abuse suspensions. Must pre-screen IPs. Local Unbound avoids Hetzner resolver DNSBL limits. | **~€4.29–€6.49/mo** (~$4.70–$7.10/mo) for `CAX11` (2 vCPU ARM64, 4 GB RAM, 20 TB) + €0.50 IPv4; `CX23` x86 ~€6.49/mo. | **Secondary / EU pool** (pre-age account 30d+) |
| **Vultr** | Blocked by default; unblock via Support ticket (business URL, volume, SPF/DKIM/DMARC). **Approval not guaranteed; frequent denials.** | **IPv4 & IPv6:** Free, self-serve via Customer Console (6–12h propagation). | 1 primary IPv4 included; extra IPv4s ~$2–$4/mo with justification. | **Higher dirty-IP incidence** from recycled VPS pools (Spamhaus/Barracuda); often requires cycling instances. | **~$5–$6/mo** (1 vCPU, 1 GB RAM, 1 IPv4). | **Fallback only** (unreliable unblock) |
| **Scaleway** | Outbound 25/465/587 blocked by default; **self-serve unblock** ("Enable SMTP" in Security Groups) after KYC identity verification. | **IPv4 & IPv6:** Self-serve on Flexible IPs in Console/API. | Flexible IPs available per instance. | Moderate VPS reputation; must pre-screen Flexible IPs. | ~€4–€8/mo (entry Stardust/DEV1 + Flexible IP). | **Viable EU backup** |
| **OVHcloud** | Blocked by default on Public Cloud & some VPS (**permanently blocked on Local Zones**); automated port 25 blocks on abuse. | **IPv4 & IPv6:** Self-serve in OVHcloud Control Panel. | Additional/Failover IPs available. | Mixed VPS/Public Cloud reputation; strict automated anti-spam cutoffs. | ~€5–€7/mo (entry VPS / Public Cloud). | **Viable EU alternative** (avoid Local Zones) |
| **DigitalOcean** | Blocked by default on ports 25 (and 465/587 on newer accounts); **effectively permanently blocked on new accounts** (historical 60-day path tightened to near-blanket refusals). | Self-serve via Droplet hostname / Reserved IP. | 1 primary IPv4 included; Reserved IPs available. | Frequently listed on cloud/VPS blocklists. | ~$4–$6/mo (Droplet). | **Excluded** |
| **GCP** *(per ADR 0005)* | Permanently blocked; cannot be lifted. | — | — | — | — | **Excluded** |

*Primary provider sources:*
- AWS EC2 port 25 & quotas: [EC2 Service Quotas](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/ec2-resource-limits.html), [AWS re:Post — Remove port 25 restriction](https://repost.aws/knowledge-center/ec2-port-25-throttle), [EC2 Configurable Reverse DNS](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/Using_Elastic_Addressing_Reverse_DNS.html), [AWS Public IPv4 Pricing ($0.005/hr)](https://aws.amazon.com/vpc/pricing/).
- Hetzner Cloud: [Hetzner Docs — Why can I not send any mails from my server?](https://docs.hetzner.com/cloud/servers/faq/#why-can-i-not-send-any-mails-from-my-server), [Hetzner Docs — Reverse DNS](https://docs.hetzner.com/dns-console/dns/general/reverse-dns/), [Hetzner Cloud Pricing](https://www.hetzner.com/cloud/).
- Vultr: [Vultr Docs — SMTP Port 25 Policy](https://docs.vultr.com/what-ports-are-blocked), [Vultr Docs — Reverse DNS](https://docs.vultr.com/how-to-configure-reverse-dns).
- Scaleway / DigitalOcean / OVHcloud: [Scaleway — Enable SMTP](https://www.scaleway.com/en/docs/instances/how-to/configure-security-groups/), [DigitalOcean — SMTP Port 25 Policy](https://docs.digitalocean.com/support/why-is-smtp-blocked/), [OVHcloud — Email / Port 25 & Reverse DNS](https://help.ovhcloud.com/csm/en-dedicated-servers-configuring-reverse-dns).
- Blocklists: [Spamhaus PBL](https://www.spamhaus.org/blocklists/policy-blocklist/), [Spamhaus SBL / CSS](https://www.spamhaus.org/blocklists/spamhaus-blocklist/), [Spamhaus IP Check](https://check.spamhaus.org/).

### 1.2 Key operational nuances for Haku's Relay Pool

1. **AWS EC2 IPv6 PTR caveat:** `aws ec2 modify-address-attribute` only configures PTR for **IPv4 Elastic IPs**; VPC-assigned IPv6 addresses require an AWS Support ticket or `ip6.arpa` delegation. Because Gmail strictly rejects IPv6 senders lacking valid PTR/FCrDNS, AWS EC2 relays should set `HAKU_RELAY_ADDRESS_FAMILY=ipv4` by default unless IPv6 PTR is explicitly verified for every host. On Hetzner Cloud, self-serve IPv6 PTR makes `both` (dual-stack) straightforward.
2. **AWS EIP vs. NAT Gateway:** Run `infra/relay` directly on EC2 instances with attached Elastic IPs (not behind a shared NAT Gateway or Fargate `awsvpc`), as documented in [edge-and-relay-hosting.md](edge-and-relay-hosting.md#23-aws-ecs-ec2-vs-fargate-details). Direct EIPs give deterministic per-pool IP isolation and avoid per-NAT-Gateway EIP approval friction.
3. **Pre-admission IP hygiene:** Before adding any newly allocated AWS EIP or Hetzner IP to a Relay Pool, run an automated pre-flight check against Spamhaus ZEN (`check.spamhaus.org`), Barracuda BRBL, and Microsoft SNDS. If an IP is listed on SBL/CSS, release and reallocate rather than attempting delisting on an unused IP; if listed on PBL only, submit a Spamhaus PBL removal after setting FCrDNS.
4. **Local Unbound on Relay hosts:** Running self-hosted recursive Unbound on each Relay host (per [architecture.md](../architecture.md#haku-cloud)) also avoids Hetzner's and AWS's shared-resolver DNSBL query limits if Haku ever checks blocklists locally.

### 1.3 Concrete Relay hosting recommendation

- **Primary pool (launch):** **AWS EC2** (`t4g.micro` or `t4g.small` Graviton2 ARM64, `us-east-1` first, then `eu-central-1`), running `infra/relay` + Unbound, one dedicated Elastic IP per pool slot:
  - **1× `probation` host/EIP** (isolates new/unwarmed Instances).
  - **1–2× `standard` hosts/EIPs** (established Instances, load-balanced / failover).
  - **On-demand `dedicated` EIPs** (paid tier; can attach secondary EIPs to dedicated Relay hosts or dedicate small instances per customer).
  - *Launch cost (2× `t4g.micro` + 2× EIP + EBS):* **~$21/month** before egress.
- **Secondary / multi-region EU pool (Day 30+):** **Hetzner Cloud** (`CAX11` ARM64 in `fsn1`/`nbg1`, ~€4.29–€6.49/mo each with 20 TB traffic). Open the Hetzner account at least **30 days before** needing it so the first invoice clears and the port 25 unblock ticket is approved ahead of cutover. This gives Haku Cloud **two independent ASNs/providers**—critical resilience if a single cloud provider ever throttles or suspends a range—plus native IPv6 PTR and dramatically cheaper egress as volume grows.

---

## 2. Industry bounce and complaint thresholds

### 2.1 Mailbox provider requirements (2024–2026)

| Provider | Applicability | Authentication & infrastructure | Spam complaint threshold | Feedback & telemetry mechanism | Primary source |
| --- | --- | --- | --- | --- | --- |
| **Google (Gmail)** | All senders; strict bulk rules at **≥ 5,000 messages/day** to personal `@gmail.com` / `@googlemail.com` (once crossed on a primary domain, bulk status is permanent). | SPF + DKIM + DMARC (min `p=none`) with From alignment; valid FCrDNS (PTR); TLS; RFC 8058 one-click unsubscribe for subscribed/marketing mail. | **Target: `< 0.10%`**; **Hard ceiling: `< 0.30%`** ("avoid ever reaching 0.30% or higher"). Calculated against **inbox-delivered** messages (not total sent). | **Google Postmaster Tools** (Compliance, Spam Rate, IP/Domain Reputation, Delivery Errors). No traditional ARF FBL; uses **`Feedback-ID` header** for ESP-level per-tenant spam-rate attribution. | [Google Email Sender Guidelines](https://support.google.com/a/answer/81126), [Postmaster Tools](https://postmaster.google.com/) |
| **Yahoo Mail** | All senders; bulk standards aligned with Google (no fixed public volume floor). | SPF + DKIM + DMARC (min `p=none`) with alignment; valid PTR; TLS; RFC 8058 one-click unsubscribe for marketing mail. | **Target: `< 0.10%`**; **Hard ceiling: `< 0.30%`**. Calculated against **inbox-delivered** messages. | **Yahoo Sender Hub** & **Complaint Feedback Loop (CFL)** — delivers **ARF** reports keyed on **DKIM domain** (requires DKIM signing). | [Yahoo Sender Best Practices](https://senders.yahooinc.com/best-practices/) |
| **Microsoft (Outlook.com / Hotmail / Live)** | High-volume mandate effective **May 5, 2025** for **> 5,000 messages/day** to Microsoft consumer domains. | Mandatory **SPF pass + DKIM pass + DMARC** (min `p=none`) with alignment; non-compliant mail goes to Junk and is rejected with `550 5.7.515`. | Dynamic SmartScreen reputation; industry-aligned ceiling **< 0.30%** (target **< 0.10%**). Spam-trap hits heavily penalized. | **SNDS** (Smart Network Data Service — IP-level complaints, filter status, trap hits) & **JMRP** (Junk Mail Reporting Program — ARF complaint reports per sending IP). | [Microsoft — Strengthening Email Ecosystem (May 2025)](https://techcommunity.microsoft.com/blog/microsoftdefenderforoffice365blog/strengthening-email-ecosystem-outlook%E2%80%99s-new-requirements-for-high%E2%80%90volume-senders/4399730), [Microsoft SNDS](https://sendersupport.olc.protection.outlook.com/snds/) |

**Critical telemetry implication for Haku Cloud:**
- **Yahoo CFL** and **Microsoft JMRP** deliver individual **ARF** (Abuse Reporting Format, RFC 5965) complaint messages that Haku Cloud can ingest automatically, attribute to the exact `Instance` + `Submission`, add the recipient to the Instance's suppression list, and increment the Instance's complaint counter.
- **Gmail does not send ARF reports.** To attribute Gmail complaints to individual Instances on shared Relay Pool IPs, Haku Cloud should inject a **`Feedback-ID`** header (e.g., `Feedback-ID: <opaque_instance_token>:haku-cloud`) on outbound mail and enroll Haku's Relay IPs/domains in Google Postmaster Tools' Feedback Loop (FBL) dashboard.

### 2.2 Major ESP enforcement benchmarks

| ESP | Hard bounce warning / review | Hard bounce pause / suspension | Complaint warning / review | Complaint pause / suspension | Sample-size / windowing approach | Primary source |
| --- | --- | --- | --- | --- | --- | --- |
| **Amazon SES** | **≥ 5.0%** (Account Under Review; CloudWatch alarm recommended at **3.0%**; healthy `< 2.0%`). | **≥ 10.0%** (Sending Paused). | **≥ 0.10%** (Account Under Review; CloudWatch alarm recommended at **0.05%**). | **≥ 0.50%** (Sending Paused). | **Representative volume** (dynamic lookback window, not fixed 24h/7d) so low-volume senders aren't falsely tripped by 1–2 bounces. Excludes soft bounces & verified domains. | [AWS SES Reputation FAQs](https://docs.aws.amazon.com/ses/latest/dg/faqs-metrics.html), [SES Account Review](https://docs.aws.amazon.com/ses/latest/dg/reputationdashboardmessages.html) |
| **Postmark** | Monitored continuously; alerts before limit. | **≥ 10.0%** (server/account paused, mail queued). | Monitored continuously; alerts before limit. | **≥ 0.10%** (server/account paused). | No fixed daily send cap; evaluated on recent sending volume with human/automated review. | [Postmark — Bounce & Spam Thresholds](https://postmarkapp.com/support/article/1046-what-is-postmarks-spam-complaint-and-bounce-rate-threshold) |
| **Mailgun (Sinch)** | **> 2.0%** unhealthy; **≥ 5.0%** compliance trigger. | **≥ 5.0%** (domain temporarily disabled / probation). | **≥ 0.10%** flagged / warning. | Sustained **0.10%–0.30%** (domain disabled / account suspended). | Rolling monitoring; probation rate-limits (e.g., 100/hr) used before full termination. | [Mailgun — Bounce & Complaint Best Practices](https://www.mailgun.com/blog/deliverability/email-bounce-rates/) |
| **SendGrid (Twilio)** | Sustained **≥ 2.0%–5.0%** triggers compliance review. | **≥ 5.0%** (probation / suspension). | **≥ 0.10%** triggers review/warning. | **≥ 0.10%–0.30%** sustained (probation / suspension). | Rolling campaign & account monitoring; automated probation before termination. | [Twilio SendGrid — Deliverability & Compliance](https://www.twilio.com/docs/sendgrid/ui/analytics-and-reporting/reputation) |

---

## 3. Recommended sending controls for Haku Cloud (#100 → #101)

Haku Cloud's launch scope is **person-to-person and transactional mail** (bulk/marketing mail is out of scope per [ADR 0005](../adr/0005-relay-pool-with-sending-controls.md)). Because Instances share Relay Pool IPs, Haku Cloud must auto-pause abusive or compromised Instances **before** they push a shared IP over Google/Yahoo's **0.30%** complaint ceiling, while ensuring low-volume legitimate Instances never suffer false-positive pauses from 1–2 typos.

### 3.1 Metric definitions

- **Hard bounce:** A terminal `confirmed_failed` recipient outcome from `crates/delivery` caused by a permanent `5xx` SMTP recipient/destination rejection (e.g., `5.1.1` unknown user, `5.1.2` bad destination, `5.1.10` null MX, `550`/`551`/`553`/`554` recipient rejection) to an **external domain** (excluding domains verified in the same Instance). Exclude soft bounces (`4xx`, `retry_exhausted`), local configuration/policy errors (`domain_ownership_lost`, `message_bare_line_ending`, `size_limit`), and Test Sends.
- **Spam complaint:** A verified complaint event attributed to the Instance via ARF FBLs (Microsoft JMRP, Yahoo CFL, others) or Google Postmaster Tools `Feedback-ID` telemetry.
- **Denominator (`N`):**
  - Hard bounce rate = `hard_bounces / total_external_terminal_attempts` (`accepted_by_remote + confirmed_failed`).
  - Spam complaint rate = `complaints / total_external_accepted` (`accepted_by_remote`).
- **Dual rolling windows:** Evaluate **both** a **rolling 24-hour window** (fast compromise / runaway-script detection) and a **rolling 7-day window** (sustained hygiene degradation). A threshold fires when **either** window crosses its rate limit **AND** meets both the **minimum sample size (`N`)** and **minimum absolute event count (`k`)** guards.

### 3.2 Exact thresholds for established (`standard` pool) Instances

| Metric | State | Rolling 24h rate | Rolling 7d rate | Min sample size (`N`) | Min absolute events (`k`) | Automated action |
| --- | --- | --- | --- | --- | --- | --- |
| **Spam complaint rate** | **Healthy** | `< 0.08%` | `< 0.08%` | — | — | Normal sending. |
| **Spam complaint rate** | **Warning** | `≥ 0.08%` | `≥ 0.08%` | `≥ 100` accepted | `≥ 2` complaints | Console banner + Transactional Email to Organization owner + API event (`sending.reputation_warning`). |
| **Spam complaint rate** | **Throttle / Review** | `≥ 0.15%` | `≥ 0.12%` | `≥ 200` accepted | `≥ 2` complaints | Cap daily Instance quota to **50%**; demote to `probation` pool if 7d window trips; notify owner + operator alert (`sending.throttled`). |
| **Spam complaint rate** | **Auto-Pause** | `≥ 0.25%` | `≥ 0.20%` | `≥ 200` accepted | `≥ 3` complaints | **Pause outbound sending** (inbound/IMAP/JMAP stay up); notify owner + operator alert (`sending.paused`). |
| **Hard bounce rate** | **Healthy** | `< 3.0%` | `< 3.0%` | — | — | Normal sending. |
| **Hard bounce rate** | **Warning** | `≥ 3.0%` | `≥ 3.0%` | `≥ 50` attempted | `≥ 5` hard bounces | Console banner + Transactional Email + API event (`sending.reputation_warning`). |
| **Hard bounce rate** | **Throttle / Review** | `≥ 5.0%` | `≥ 5.0%` | `≥ 50` attempted | `≥ 5` hard bounces | Cap daily Instance quota to **50%**; notify owner + operator alert (`sending.throttled`). |
| **Hard bounce rate** | **Auto-Pause** | `≥ 10.0%` | `≥ 8.0%` | `≥ 50` attempted | `≥ 8` hard bounces | **Pause outbound sending**; notify owner + operator alert (`sending.paused`). |

**Why these guards prevent false positives:**
- Sending 2 emails with 1 typo (50% bounce) has `N = 2 < 50` and `k = 1 < 5` → **no warning, no pause**.
- Sending 150 emails in a week with 1 stray spam click (0.67%) has `N = 150 < 200` and `k = 1 < 3` → **no pause** (and `k = 1 < 2` → no warning).
- Auto-pausing complaints at **0.25% (24h) / 0.20% (7d)** keeps a clear safety margin below Google/Yahoo's **0.30%** enforcement cliff.

**Compromised-account circuit breaker (1-hour spike guard):**
- Regardless of the 24h/7d windows above, immediately **Auto-Pause** if an Instance records **≥ 25 hard bounces in a rolling 1-hour window** with a 1-hour hard bounce rate **> 25%**, or **≥ 5 spam complaints in 24 hours** on any volume under 2,000 accepted messages. This stops stolen Mail Account credentials or a broken script mid-blast before the 24h denominator dilutes the spike.

### 3.3 New / unwarmed Instances (`probation` pool) vs. established (`standard` / `dedicated`)

| Pool tier | Daily recipient limit (Instance / Mail Account) | Hourly burst cap (Instance) | Threshold overrides | Promotion / graduation criteria |
| --- | --- | --- | --- | --- |
| **`probation` — Stage 1 (Days 0–3)** | **50 / 25** per rolling 24h | **15 / hr** | Tighter sample guards: hard-bounce auto-pause at `≥ 10%` with **`N ≥ 25`, `k ≥ 5`**; complaint auto-pause at **`k ≥ 2`** (`N ≥ 50`). | Auto-advance to Stage 2 after 3 days with 0 pauses, bounce `< 3%`, complaints `< 0.08%`. |
| **`probation` — Stage 2 (Days 4–14)** | **250 / 100** per rolling 24h | **60 / hr** | Same tighter sample guards (`N ≥ 25` bounces, `k ≥ 2` complaints). | **Graduate to `standard`** after **≥ 14 calendar days**, **≥ 100 accepted external messages** across **≥ 3 distinct sending days**, **0 auto-pauses**, 7d bounce `< 3.0%`, 7d complaints `< 0.08%` (or manual operator approval). |
| **`standard` (Established)** | **5,000 / 500** per rolling 24h *(matches existing `HAKU_INSTANCE_DAILY_RECIPIENT_LIMIT` / `HAKU_MAIL_ACCOUNT_DAILY_RECIPIENT_LIMIT` defaults)* | **500 / hr** | Full table in §3.2. | Demote back to `probation` on sustained 7d throttle or post-pause resume. |
| **`dedicated` (Paid tier)** | Contract / plan limit (e.g., 25,000+ / day after IP warm-up) | Plan limit | Same warnings & Console telemetry; auto-pause relaxed to AUP floor (`≥ 0.30%` complaints or Spamhaus listing) since tenant does not endanger shared-pool neighbors. | Assigned dedicated EIP(s) with dedicated FCrDNS and SNDS/Postmaster monitoring. |

### 3.4 Suppression lists, notifications, and resume flow (input to #101)

1. **Per-Instance suppression list:** Automatically add a recipient address to the Instance's suppression list on any hard bounce (`5.1.1`, `5.1.2`, `5.1.10`) or ARF spam complaint. Worker checks the suppression list before calling Relay and fails suppressed recipients locally without hitting remote MXs (and without double-counting them as fresh bounces). Instance owners can inspect and manually remove an address in the Console (e.g., after a recipient fixes a mistyped/recreated mailbox).
2. **Notifications:** All warning, throttle, and pause notifications are sent to Organization owners via **Transactional Email** (which never passes through the Relay Pool, per [GLOSSARY.md](../../GLOSSARY.md#platform)) and emitted as structured API/webhook events, alongside Console status showing current state, measured 24h/7d rates, sample counts (`k / N`), and exact pause reason.
3. **Resume workflow:**
   - **First hard-bounce pause:** Allow self-serve resume after a mandatory cooldown (e.g., 1 hour) once the owner acknowledges the pause and reviews suppressed/bouncing recipients; resumed Instance returns to `probation` pool until 7 clean days.
   - **Repeat hard-bounce pause (within 30 days) or any spam-complaint / circuit-breaker pause:** Require operator review before resuming.
4. **Self-hosted Haku:** Reputation thresholds and auto-pause remain **off by default** on self-hosted installs ([architecture.md](../architecture.md#haku-cloud-sending-controls)), while still recording the same structured delivery outcomes so self-hosters can opt in or inspect bounce rates.

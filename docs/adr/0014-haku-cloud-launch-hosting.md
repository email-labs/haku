# Haku Cloud launches on PlanetScale Postgres, Turso and an OVHcloud Edge and Relay pair

For its first 100 Instances, Haku Cloud runs on a hosting set chosen to keep the monthly floor near $30 while every stateful service stays managed, with no database migration or backup work of our own. The Platform Registry runs on PlanetScale Postgres `PS-5` with high availability (one primary and two replicas, $15/month plus storage). Instance Databases run on Turso Free. Edge and Relay run together on two OVHcloud instances under Dokploy. Compute and Worker run on Cloudflare Workers Paid, and Message Objects in R2. The PostgreSQL holds no mail content, but routing, the job queue, Outbox flags and Sending Activations live there and it is never idle, so it needs always-on, managed and highly available hosting from the first Instance. The costs and limits behind this are in the [launch profile study](../research/2026-12-12-haku-cloud-topology-cost.md#5-launch-profile-0100-instances).

This is how Haku Cloud, the managed service, is hosted. It is an operating choice, not a preference among adapters: Haku keeps supporting every major platform through adapters, and self-hosted deployments choose their own. For Instance Databases, D1 and Turso stay equal backends as [ADR 0002](0002-provider-agnostic-instance-metadata.md) requires, and Turso must still pass that ADR's validation before Haku Cloud uses it in production. Haku Cloud runs Turso because its free tier covers launch and it also serves the native Compute fallback, which D1's REST API limits rule out.

## Considered Options

- **Neon Free for the Platform Registry**: 100 CU-hours a month covers a 0.25 CU compute for about 400 of 730 hours, and its 5-minute scale-to-zero never fires under Worker's 30-second heartbeat and Edge's routing long poll. The project would be suspended around day 17 of every month.
- **Aiven for the Platform Registry**: the free plan has 1 GB, 20 connections, a single backup, no SLA, and Aiven may move its cloud or region. The $5 and $12 plans are single-node with a single backup, and the first plan with a standby node is Business at $180/month.
- **Self-hosted PostgreSQL on the OVHcloud pair**: costs nothing extra but makes backups, failover and upgrades our work. That is what this decision avoids.
- **AWS RDS Multi-AZ for the Platform Registry**: about $51/month at 100 Instances, more than three times PlanetScale's HA price for similar failover.
- **Hetzner Cloud or AWS EC2 for Edge and Relay**: both were the studies' recommendations. We already run OVHcloud with Dokploy, and a second instance there costs about €5–7/month. Hetzner blocks outbound port 25 until an account is 30 days old with a paid invoice, and EC2 charges $0.09/GB for the egress that Edge passes through.
- **Cloudflare D1 for Instance Databases**: costs nothing extra on Workers Paid, but needs sharded Pool Workers past about 5,000 bindings and cannot serve native Compute.

## Consequences

- **Postgres connections:** PlanetScale's managed PgBouncer pools only by transaction, which cannot carry `LISTEN`/`NOTIFY`. Edge, Worker and native Compute connect directly to the primary on port 5432. Pooled traffic uses port 6432 or Hyperdrive.
- **Postgres size:** `PS-5` has 512 MiB of RAM. `PS-10` HA, at $30/month on arm64, is the next step.
- **Turso Free limits:** it allows 100 databases and 5 GB, and both run out at about 100 Instances. A query over quota fails as `BLOCKED`, so incoming mail gets temporary errors until the plan changes. Haku Cloud moves to Turso Developer ($4.99/month) before about 80 Instances. Free keeps 1 day of restore history; Developer keeps 10.
- **OVHcloud ports:** OVHcloud blocks outbound port 25 on Public Cloud and some VPS ranges, and blocks it automatically on abuse. Both instances need it open before the Relay sends.
- **Edge ports:** Edge needs raw TCP on its mail ports and the client's address alongside Dokploy's Traefik, which holds 80 and 443.
- **Relay IPs:** the pair gives two sending IPs, enough to separate [ADR 0005](0005-relay-pool-with-sending-controls.md)'s probation and standard pools. Each IP needs reverse DNS, a blocklist check and a warm-up from low volume.
- **Failover:** inbound SMTP fails over through two MX records of equal priority. IMAP, JMAP and Submission have no load balancer, so a client that resolves to a failed node fails until DNS changes.
- **Revisit point:** this set is for the first 100 Instances. Past that, the scale tiers in the study apply and this decision is reviewed.

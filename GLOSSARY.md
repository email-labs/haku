# Haku

Haku is an email infrastructure platform: organizations create isolated email environments and manage domains, mail accounts and mail inside them.

## Platform

**Organization**:
The top-level owner of **Instances**, owned by the **User** it belongs to (the **User** who created it, or the **User** the **Administrator** created it for) and, on **Self-hosted Haku**, the **Administrator**.
_Avoid_: Team, workspace, tenant

**User**:
A person who signs in to the console or **CLI** to manage the **Organizations** they own.
_Avoid_: Member, account

**Instance**:
An independent email environment owned by an **Organization**, with its own **Domains** (always at least one, which may be a **Pending Domain**), **Mail Accounts**, settings and isolated data.
_Avoid_: Server, tenant, environment

**Control Plane**:
The console, management API, **CLI** and SDK, through which **Users** manage **Organizations**, **Instances**, **Domains** and **Mail Accounts**.
_Avoid_: Product layer, management layer, dashboard

**Management API**:
The HTTP API of the **Control Plane**, for developers' own applications as much as the console, **CLI** and SDK. It manages resources and never reads or sends **Messages**, which is what JMAP is for.
_Avoid_: Public API, REST API, email API

**API Key**:
A revocable credential for the **Management API**, belonging either to one **Organization**, for an application, or to a **User**, for the **CLI** and their own scripts.
_Avoid_: Access token, service account

**Caller**:
Who makes a **Management API** request: a **User**, through a session or their own **API Key**, or an **Organization**, through its **API Key**.
_Avoid_: Principal, actor

**Platform Registry**:
The PostgreSQL database that holds **Organizations**, **Instances**, their routing and the job queue.
_Avoid_: Platform metadata, control database

**Haku Cloud**:
The managed deployment of Haku, operated by the Haku project.
_Avoid_: SaaS, hosted Haku

**Self-hosted Haku**:
A deployment of Haku run by an **Administrator** on their own infrastructure, with the same **Mail Engine** as **Haku Cloud**.
_Avoid_: On-premise, native deployment

**Administrator**:
The **User** who administers a **Self-hosted Haku** deployment, and an owner of every one of its **Organizations**.
_Avoid_: Operator, superuser, root

**Transactional Email**:
Email the **Control Plane** sends to **Users**, such as **Sign-in Links**, over an SMTP server the deployment configures. It never passes through the **Relay Pool**.
_Avoid_: Notification email, system mail

**Sign-in Link**:
A single-use, expiring URL that signs a **User** in once they confirm it, either emailed to them or issued by an **Administrator**.
_Avoid_: Magic link, login link

**CLI**:
The command-line program a **User** runs on their own machine to call the management API through `@haku/sdk`.
_Avoid_: Server Command, operator CLI

**Server Command**:
A `haku` command run inside the `api` image, in-process, with no HTTP request; shell access to the container authorizes it.
_Avoid_: Operator command, CLI

## Mail

**Domain**:
An internet domain connected to and verified for one **Instance**, under which **Mail Accounts** have addresses.

**Primary Domain**:
The one **Domain** or **Pending Domain** by which an **Instance** is named: the first one added, until another is made primary.
_Avoid_: Main domain, default domain

**Pending Domain**:
An internet domain added to an **Instance** whose ownership TXT record has not yet passed its **Record Check**; it becomes a **Domain** once it does.
_Avoid_: Domain claim, unverified domain

**Mail Account**:
An email address with credentials that a mail client or application uses to send and receive over JMAP, IMAP and SMTP, belonging to one **Instance**.
_Avoid_: Account, user, mailbox

**Suspended Mail Account**:
A **Mail Account** that cannot sign in or send, but still receives and keeps its mail.
_Avoid_: Disabled account, blocked account

**Mail Account Setup Link**:
A single-use link that lets the person using a **Mail Account** set its password.
_Avoid_: Invitation, invite link, password reset link

**Message**:
A single email held by a **Mail Account**, which keeps one identity while it is in one or more **Mailboxes**.

**Submission**:
An accepted request by a **Mail Account** to send an email to one or more envelope recipients.

**Delivery Adapter**:
The native interface **Worker** calls to hand off a prepared **Message** batch and obtain an outcome for each recipient.

**Claim**:
One **Worker**'s time-limited right to work on a Job, numbered so that a takeover fences whoever held it before.
_Avoid_: Lease, lock

**Handoff Permission**:
**Worker**'s authorization to release the bytes that can complete delivery after confirming **Domain** ownership and durably recording the recipients that might receive the **Message**.

**Delivery outcome**:
Where one envelope recipient of a **Submission** stands, one of a closed set that keeps confirmed failure apart from delivery that may have happened.
_Avoid_: Delivery status (except JMAP's `deliveryStatus`), bounce state

**Submission status**:
The **Delivery outcome** and last diagnostic of each envelope recipient of a **Submission**, in versions that **Worker** reports and **Compute** applies.
_Avoid_: Delivery status (except JMAP's `deliveryStatus`)

**Failure notice**:
The report **Compute** stores in the submitting **Mail Account**'s INBOX for a recipient **Haku** stopped trying without confirming acceptance.
_Avoid_: Bounce, DSN, NDR

**Retry window**:
The time after a **Submission** is accepted during which **Worker** can start another delivery attempt.
_Avoid_: TTL, queue lifetime

**Sending Connection**:
A named way for **Worker** to hand off outbound mail, either through an external SMTP provider or through **Relay**, declared in deployment configuration.
_Avoid_: Smart host, transport, provider config

**Sending Activation**:
The record of which **Sending Connection** a **Domain**'s owning **Instance** proved through a passing **Test Send**. It ends when the **Instance** loses the **Domain**.
_Avoid_: Active config, current relay

**Sending readiness**:
Whether a **Domain**'s **Sending Activation** can accept **Submissions** now, as **Worker** last verified its current generation against the loaded **Sending Connection**. It is `ready`, or `not_ready` with the reason.
_Avoid_: Health, activation status

**Test Send**:
An **Administrator**'s check that a **Sending Connection** can hand off a **Message** from a **Mail Account** on a **Domain** to one explicit recipient. It is not a **Submission**.
_Avoid_: Test Submission, probe

**DKIM selector**:
A named DKIM key of a **Domain**, published at `<selector>._domainkey.<domain>`, moving through pending, active, retiring, revoked and removed.
_Avoid_: DKIM key, DKIM record, key pair

**Required Records**:
The DNS records a **Domain** must publish before its **Instance** can use it: the ownership TXT record, the MX record and the record of each published **DKIM selector**.
_Avoid_: DNS setup, DNS configuration, expected records

**Record Check**:
The latest DNS lookup of one of a **Domain**'s **Required Records**, saying whether the published value matches and when it was looked up.
_Avoid_: DNS check, DNS verification

**Key-encryption key**:
The deployment secret that seals each stored DKIM private key in its **Instance Database**.
_Avoid_: Master key, signing key, DKIM secret

**Thread**:
The **Messages** of one **Mail Account** that belong to the same conversation.
_Avoid_: Conversation

**Mailbox**:
A named collection of **Messages** inside a **Mail Account**, such as INBOX or Sent.
_Avoid_: Folder, inbox (except for INBOX itself)

**Mailbox tree**:
The hierarchy of one **Mail Account**'s **Mailboxes**, which JMAP shows as names and parents and IMAP as paths, such as `Archive/Sub`.
_Avoid_: Folder tree

## Infrastructure

**Mail Engine**:
The shared Rust code in `crates/` that **Edge**, **Compute**, **Worker** and **Relay** are built from.
_Avoid_: Mail server, backend

**Edge**:
The always-running service that holds protocol connections and routes each request to its **Instance**.
_Avoid_: Gateway, ingress, proxy

**Compute**:
The service that runs mail operations on demand and is the only one that opens **Instance Databases**.
_Avoid_: Engine, backend, API server

**Worker**:
The service that runs **Jobs**: outgoing delivery, retries and maintenance.
_Avoid_: Queue runner, background service

**Relay**:
The opt-in service in **Self-hosted Haku** that handles direct-to-MX delivery of Haku-signed **Messages** from **Worker**.

**Destination Policy**:
The rules **Relay** applies to a destination domain's MX and address records to choose the public addresses it may connect to, or to report why none is usable.
_Avoid_: Routing rules, MX logic

**Static Route**:
An **Administrator**'s configured host and port for one destination domain, which **Relay** uses instead of MX lookup and the public-address check.
_Avoid_: Override, route table

**Instance Database**:
The SQLite-compatible database that holds one **Instance**'s **Mail Accounts**, **Mailboxes**, **Message** metadata and change history.
_Avoid_: Mail metadata store, tenant database

**Message Storage**:
Where an **Instance** keeps its **Message Objects**: a filesystem or S3-compatible bucket.
_Avoid_: Blob store, object store

**Message Object**:
The raw stored bytes of one email. Copies within one **Instance** can refer to the same **Message Object**.
_Avoid_: Blob (except in JMAP), raw message file

**Storage Quota**:
The most bytes of mail a **Mail Account** or an **Instance** may hold, counted in **Message** sizes for a **Mail Account** and distinct **Message Objects** for an **Instance**.
_Avoid_: Quota (alone), disk limit, mailbox size limit

**Recipient Limit**:
The most envelope recipients a **Mail Account** or an **Instance** may send to in a rolling 24 hours.
_Avoid_: Quota, sending quota, rate limit

**Delivery Fingerprint**:
A hash of a received message that ignores the trace header fields added on each delivery attempt, used to recognise a sender's retry.
_Avoid_: Dedupe key, message hash

**Change Counter**:
The number in each **Mail Account** that every change increments, from which JMAP states, IMAP modification sequences and push notifications derive.
_Avoid_: Version, revision, modseq (except in IMAP)

**Job**:
A unit of background work held in the queue in the **Platform Registry**, referring to data without containing it.
_Avoid_: Task, event

**Outbox**:
The table in an **Instance Database** that records the **Jobs** a change needs, written in the same atomic write as the change.
_Avoid_: Pending jobs, event log

**Relay Pool**:
The hosts that make the final outbound SMTP connections for **Worker**.
_Avoid_: Mail transfer agent, smart host

**Request ID**:
The ID of one HTTP request, logged so the request can be followed. **Edge** gives one to each call it makes to **Compute**, and the **Management API** gives one to each request it receives and returns it in `X-Request-Id`.

**Event name**:
The stable dot-delimited name in the `event` field of an operational log line, such as `job.claimed`.
_Avoid_: Log message, event (for a **Job**)

# Storage Quotas count Message sizes per Mail Account and distinct Message Objects per Instance

Nothing capped how much mail a Mail Account or Instance could store, so one Instance could grow Haku Cloud's Message Storage cost without limit and one Mail Account could fill a self-hosted disk. Haku now gives each Mail Account and each Instance a Storage Quota, and counts them differently: a Mail Account is charged the full RFC 822 size of every Message it holds, even when its Message Object is shared, while an Instance is charged the bytes of its distinct referenced Message Objects. Both running totals, and a reference count for each Message Object, live in the Instance Database and change in the same guarded write that adds or drops a reference ([ADR 0008](0008-instance-database-is-the-serialization-point.md)). Limits live in the Platform Registry and are set through the Control Plane; on Haku Cloud the billing plan fixes the Instance limit.

## Considered Options

- **Charge a Mail Account only its share of deduplicated bytes**: matches storage cost, but a user's usage would change when another Mail Account deletes a copy, and IMAP and JMAP quotas describe message sizes, not shared storage.
- **Charge the Instance the sum of its Mail Accounts' usage**: simpler, but it overcounts shared Message Objects and misses bytes held only by pending Submissions and uploads, so it would not bound what Message Storage holds.
- **Compute usage on demand instead of keeping counters**: no counters to keep correct, but every delivery would scan metadata, and Instance usage needs distinct objects across all Mail Accounts.
- **Configure limits with environment variables**, as the Recipient Limits are: cannot vary per Instance or Mail Account, and cannot follow a Haku Cloud plan.
- **Reject inbound mail over quota permanently with `552`**: senders would bounce mail the user could receive after freeing space. A temporary `452 4.2.2` lets retries succeed. Writes by the user's own client (IMAP `APPEND`, JMAP import, the Sent copy of a send) fail permanently, since the user can act on them at once.

## Consequences

- Over-quota writes are refused, never answered by deleting mail. Deletes, moves and flag changes always succeed, so a lowered limit or a downgraded plan leaves existing mail in place.
- Clients see only their Mail Account's quota through IMAP `QUOTA` (RFC 9208) and JMAP Quotas (RFC 9425). A refusal caused by a full Instance uses the same replies with explanatory text.
- Message Object reference counts give coordinated cleanup ([#118](https://github.com/hotkeyemail/haku/issues/118)) the condition it needs: an object at zero references is unreferenced.
- "Quota" alone is ambiguous: storage limits are Storage Quotas and the rolling 24-hour sending limits are Recipient Limits.

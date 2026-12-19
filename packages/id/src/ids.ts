// Generated from crates/id/src/lib.rs by `cargo run -p haku-id --bin generate`. Do not edit.

import { defineId, type IdOf } from "./typeid";

/** Identifies an **Organization**, the owner of **Instances**. */
export const OrganizationId = defineId("org", "OrganizationId");
/** Identifies an **Organization**, the owner of **Instances**. */
export type OrganizationId = IdOf<typeof OrganizationId>;

/** Identifies a **User**, a person who signs in on behalf of an **Organization**. */
export const UserId = defineId("user", "UserId");
/** Identifies a **User**, a person who signs in on behalf of an **Organization**. */
export type UserId = IdOf<typeof UserId>;

/** Identifies an **Instance**, an independent email environment. */
export const InstanceId = defineId("inst", "InstanceId");
/** Identifies an **Instance**, an independent email environment. */
export type InstanceId = IdOf<typeof InstanceId>;

/** Identifies a **Domain** of an **Instance**, pending or admitted. */
export const DomainId = defineId("dom", "DomainId");
/** Identifies a **Domain** of an **Instance**, pending or admitted. */
export type DomainId = IdOf<typeof DomainId>;

/** Identifies a **Mail Account** within its **Instance**. */
export const MailAccountId = defineId("acct", "MailAccountId");
/** Identifies a **Mail Account** within its **Instance**. */
export type MailAccountId = IdOf<typeof MailAccountId>;

/** Identifies a **Mailbox** of a **Mail Account**. */
export const MailboxId = defineId("mbx", "MailboxId");
/** Identifies a **Mailbox** of a **Mail Account**. */
export type MailboxId = IdOf<typeof MailboxId>;

/** Identifies a **Message** in one **Mail Account**, kept across its **Mailboxes**. */
export const MessageId = defineId("msg", "MessageId");
/** Identifies a **Message** in one **Mail Account**, kept across its **Mailboxes**. */
export type MessageId = IdOf<typeof MessageId>;

/** Identifies a **Thread**: the 128 bits of the first **Message** stored in it. */
export const ThreadId = defineId("thr", "ThreadId");
/** Identifies a **Thread**: the 128 bits of the first **Message** stored in it. */
export type ThreadId = IdOf<typeof ThreadId>;

/** Identifies a **Submission**, from SMTP `DATA` or JMAP `EmailSubmission/set`. */
export const SubmissionId = defineId("sub", "SubmissionId");
/** Identifies a **Submission**, from SMTP `DATA` or JMAP `EmailSubmission/set`. */
export type SubmissionId = IdOf<typeof SubmissionId>;

/** Identifies a Job in the queue; a **Submission**'s Job shares the **Submission**'s 128 bits. */
export const JobId = defineId("job", "JobId");
/** Identifies a Job in the queue; a **Submission**'s Job shares the **Submission**'s 128 bits. */
export type JobId = IdOf<typeof JobId>;

/** Identifies one delivery attempt of a Job. */
export const AttemptId = defineId("att", "AttemptId");
/** Identifies one delivery attempt of a Job. */
export type AttemptId = IdOf<typeof AttemptId>;

/** Identifies a **Test Send**. */
export const TestSendId = defineId("test", "TestSendId");
/** Identifies a **Test Send**. */
export type TestSendId = IdOf<typeof TestSendId>;

/** Identifies one running **Worker** process. */
export const WorkerId = defineId("wkr", "WorkerId");
/** Identifies one running **Worker** process. */
export type WorkerId = IdOf<typeof WorkerId>;

/** Identifies one call from **Edge** to **Compute**, so it can be followed across both. */
export const RequestId = defineId("req", "RequestId");
/** Identifies one call from **Edge** to **Compute**, so it can be followed across both. */
export type RequestId = IdOf<typeof RequestId>;

/** Identifies a **User**'s sign-in session. */
export const SessionId = defineId("sess", "SessionId");
/** Identifies a **User**'s sign-in session. */
export type SessionId = IdOf<typeof SessionId>;

/** Identifies a **User**'s linked sign-in credential (Better Auth's `account` table). */
export const CredentialId = defineId("cred", "CredentialId");
/** Identifies a **User**'s linked sign-in credential (Better Auth's `account` table). */
export type CredentialId = IdOf<typeof CredentialId>;

/** Identifies an **Organization** membership. */
export const MembershipId = defineId("mem", "MembershipId");
/** Identifies an **Organization** membership. */
export type MembershipId = IdOf<typeof MembershipId>;

/** Identifies an **Organization** invitation. */
export const InvitationId = defineId("inv", "InvitationId");
/** Identifies an **Organization** invitation. */
export type InvitationId = IdOf<typeof InvitationId>;

/** Identifies an API Key. */
export const ApiKeyId = defineId("key", "ApiKeyId");
/** Identifies an API Key. */
export type ApiKeyId = IdOf<typeof ApiKeyId>;

/** Identifies a Better Auth verification record. */
export const VerificationId = defineId("ver", "VerificationId");
/** Identifies a Better Auth verification record. */
export type VerificationId = IdOf<typeof VerificationId>;

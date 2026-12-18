# Identifiers are prefixed TypeIDs stored as text

Every identifier Haku mints for a domain concept—including each **Domain** added to an **Instance**, pending or admitted (`dom_…`, [ADR 0022](0022-address-management-resources-by-id.md))—and for Better Auth's tables in the Platform Registry is a [TypeID](https://github.com/jetify-com/typeid/tree/main/spec): a short lowercase prefix naming its type, `_`, and a UUIDv7 in 26 lowercase Crockford base32 characters, such as `msg_01jfx3k9q8e7b2m4n6p8r0t2v4`. Better Auth's `account` table (linked sign-in credentials) uses `cred` so it is not confused with `acct` (Mail Account). Both the Platform Registry and Instance Databases store the whole string as `TEXT`, so an ID copied from a log, an SMTP reply or a JMAP response finds its row in `psql` or `sqlite3` unchanged. Identifiers that a protocol or an outside party defines keep their own form: IMAP UIDs and ModSeqs, `Message-ID` headers, DKIM selector names, key-encryption key names, blob IDs and DNS domain names themselves.

The Rust crate `haku-id` (`crates/id`) is the one registry: each ID type is declared there with its prefix through `define_ids!`. A generator writes the committed TypeScript `@haku/id` (`packages/id`) prefixes and branded types from it, and CI fails when that file is stale. Both implementations of the encoding are tested against one shared file of vectors, including the upstream TypeID spec's valid and invalid cases. Both are Apache-2.0, so the SDK ([ADR 0003](0003-agpl-with-apache-sdk.md)) and the console can depend on them, and `haku-id` stays portable for `crates/core` ([ADR 0004](0004-portable-mail-engine-core.md)).

## Considered Options

- **Base58 of 4 timestamp bytes and 16 random bytes, as formizee's `@formizee/id`**: 160 bits do not fit a `uuid` column, mixed case goes against RFC 8620's advice that JMAP IDs not differ only by case, and the reference implementation's 32-bit millisecond timestamp wraps every 49.7 days.
- **Prefixed UUIDv7 in hex**: simplest, but 36 or more characters and the least readable.
- **Storing raw 128 bits (`uuid`, 16-byte `BLOB`) and adding the prefix at the boundary**: about 15 bytes smaller per ID and index entry, but what a database shell shows can no longer be searched in logs, which defeats the purpose.
- **One Rust implementation exposed to TypeScript through WebAssembly or a native Node add-on**: one copy of the encoding, at the cost of a build step in a workspace that has none, a binary in the SDK, and for a native add-on no browser support. The encoding is small and fixed by its spec; the prefix list is what changes, and the generator keeps that in one place.
- **Third-party TypeID libraries**: the encoding is short enough to own, and owning it adds no dependency to the SDK.

## Consequences

- An ID's type is visible in its text and enforced by its Rust newtype or TypeScript branded type; parsing rejects a wrong prefix.
- IDs sort by creation millisecond and reveal their creation time. Order within one millisecond is not defined, and nothing relies on it.
- Where one record's identity is another's by design, the 128 bits are shared under each type's prefix through an explicit conversion: a Thread's ID is its first Message's (`ThreadId::for_first_message`), and a Submission's Job ID is the Submission's (`JobId::for_submission`).
- A prefix, once released, is part of the API: changing one is a breaking change.

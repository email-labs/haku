# Address management resources by ID, on flat paths

Management API paths and console URLs name every resource by its prefixed ID ([#312](https://github.com/email-labs/haku/issues/312)), never by a slug, domain name or address. The API is first for developers' applications that run unattended and store references, so a reference must not change when someone renames an Organization, and must not point at a different Mail Account after one is deleted and another is created at the same address.

IDs are unique in the deployment, so paths are flat: a collection sits under its parent (`/v1/instances/{instanceId}/mail-accounts`) and a single resource stands alone (`/v1/mail-accounts/{mailAccountId}`). A Domain gets an ID (`dom_…`) when it is added, while still a Pending Domain, and keeps it once admitted: two Instances can both have the same name pending, so a name does not identify one.

## Considered Options

- **Slugs for Organizations and Instances, names and addresses below them.** Readable in URLs and on the command line, but renaming breaks every caller, and slugs need reserved words, rename warnings and redirects.
- **Either a slug or an ID.** Prefixed IDs make the two distinguishable, but every resource then has two references and integrations can still store the one that changes.
- **Nested paths with IDs.** Repeats parents that the ID already determines, and makes callers store each one.

## Consequences

- Haku has no slugs. Better Auth's organization plugin requires one, so it holds the Organization's ID and is never shown.
- Console URLs are not readable; pages show Organization names and each Instance's Primary Domain.
- Mail Accounts live in Instance Databases, so the Platform Registry needs an index from each Mail Account's ID to its Instance.
- The Storage Quota endpoints that name a Mail Account by address move to its ID.

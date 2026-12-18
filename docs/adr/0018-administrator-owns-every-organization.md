# The Administrator owns every Organization through the Better Auth organization plugin

Haku keeps Organizations in the Better Auth organization plugin rather than its own tables, so the plugin's ownership rules, sessions and edge cases, such as never losing the last owner, come for free. The plugin has no notion of an install-wide administrator, so on Self-hosted Haku the Administrator is added as a real owner of every Organization, beside the User it belongs to (the User who created it, or the User the Administrator created it for). Every authorization check is then the same question, "does the caller own this Instance's Organization?", answered by the plugin's membership for Users and the Administrator alike.

[ADR 0023](0023-organization-api-keys.md) amends this: a management API caller can also be an Organization, through its own API Key.

## Considered Options

- **Haku's own `organizations` table with one owner column.** Simple, but reimplements what the plugin already handles, and Haku Cloud's sign-up flow wants the plugin anyway.
- **The Administrator as a separate power outside membership.** Keeps "one owner" literal, but every check needs an Administrator branch, the plugin's `hasPermission` and `listOrganizations` stop answering for the Administrator, and the admin plugin cannot act on Organizations it is not a member of.

## Consequences

- Hooks keep the owner set fixed: at creation, the Administrator is added when another User creates an Organization, and the target User is added when the Administrator creates one on their behalf. After creation, hooks refuse invitations, adding members, removing any member, changing any member's role and leaving until sharing is designed ([#267](https://github.com/email-labs/haku/issues/267)).
- Every management API caller is a User: the console authenticates with the Better Auth session cookie, and scripts and the developer CLI send a per-User API key as a bearer token (Better Auth's API key plugin), which resolves to its User. Both go through the same ownership check, and install-wide actions check the Administrator flag. `HAKU_CONTROL_PLANE_SECRET` stays an internal credential between the control plane and Compute and is never accepted on the management API listener; in-process `haku` commands in the `api` image handle first-run setup and lockout recovery instead.
- Adding Administrators later ([#266](https://github.com/email-labs/haku/issues/266)) must add each one as an owner of every existing Organization.

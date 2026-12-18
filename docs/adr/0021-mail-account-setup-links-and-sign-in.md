# Mail Account Setup Links and Mail Account sign-in

The person using a Mail Account can choose its password and manage it on their own Mail Account page. Creating a Mail Account still generates a password and returns it once, so the account works at once, for an application as much as a person; a **Mail Account Setup Link** is optional, issued at creation or later, and lets the person set their own password. Afterwards they sign in to the Mail Account page with their address and Mail Account password. Most mailboxes belong to people who want their own password, and who otherwise have to ask whoever manages the Organization for anything about their account.

This revises two earlier rules. Passwords were only ever generated; now a person may choose one, so the API refuses passwords shorter than 12 or longer than 128 characters and any on a bundled list of common and breached passwords. And platform sign-in was kept apart from Mail Account credentials; now the console's origin accepts Mail Account credentials too. The separation still holds where it matters: a Mail Account session is its own kind of session, never a User session, never reaches the management API, and only reads and changes its own Mail Account through Compute, which owns Instance data.

An application can also choose the password through the management API, on creation or reset, so that one moving its customers to Haku can keep the passwords they have. The same rules apply, and the API does not return a password it was given.

- **Setup Links:** shown once to copy, and also emailed to an outside address when Transactional Email is on; that address is used for the one email and not stored. A link lasts 7 days, works once, and opens a confirm page first so mail scanners cannot spend it. Issuing one cancels the Mail Account's earlier link, because it sets a credential. Only a hash of the token is stored.
- **Sign-in:** rate-limited per address and per IP, like IMAP sign-in.
- **The page:** password change, connection settings, received and sent statistics, storage used against the Storage Quota, and deleting the Mail Account. Self-deletion is an Instance setting, off by default, because an Organization may need to keep a mailbox after its person leaves.

## Considered Options

- **Generated passwords only**, the earlier rule. Simplest and never weak, but every person depends on whoever manages the Organization to pass on and reset a password they cannot choose.
- **A Setup Link page that lasts only as long as the link**, with no Mail Account sign-in. Keeps the console's origin free of Mail Account credentials, but leaves nowhere to change a password, see usage or connect a new device later.
- **Signing in to the Mail Account page with a link delivered to the mailbox.** Needs no password on the web, but needs a working mail client first; deferred ([#307](https://github.com/email-labs/haku/issues/307)).

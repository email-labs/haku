# Applications use API Keys that belong to an Organization

An application calls the management API with an API Key that belongs to one Organization and reaches only that Organization. This amends [ADR 0018](0018-administrator-owns-every-organization.md), under which every caller was a User: a User's key reaches every Organization that User owns, and the Administrator's reaches the whole deployment, which is far more than a backend should hold. Users keep their own API Keys for the CLI and their scripts.

Both kinds come from Better Auth's API key plugin, as two configurations, one owned by `user` and one by `organization`. An Organization's key has no session or User behind it, so authorization starts from a caller that is either a User or an Organization. Organization keys cannot create Organizations or take install-wide actions.

A key is `read` or `full`, has no expiry unless its creator sets one, is shown once and can be revoked at once. Only a signed-in User creates or revokes keys, through Better Auth's routes, never with a key: a leaked key must not be able to mint a replacement that survives its revocation.

## Considered Options

- **User keys only.** One kind of caller, but an application inherits everything its User owns, and stops working if that User goes.
- **Finer scopes or keys for one Instance from the start.** Safer for some applications, but they can be added later without breaking existing keys.

## Consequences

- The plugin's rate limiter applies per key: 100 requests in 10 seconds by default, which self-hosters can change or turn off. Its own default, 10 requests a day, is never used. It starts a new count only after a key has been idle for the whole window, so the window must stay short, or a steady caller is eventually refused however slowly it calls. Limits are copied onto a key when it is created, so changing them affects new keys only; turning the limiter off affects all.
- The plugin does not document what happens to a key when its Organization or User is deleted, so Haku must delete it and test that.

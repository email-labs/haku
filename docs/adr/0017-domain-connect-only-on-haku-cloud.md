# Domain Connect writes DNS records only on Haku Cloud; Self-hosted Haku uses manual records or a scoped provider API token

Haku wants to write a Domain's records (the mail hostname's A and AAAA, the ownership TXT and the MX) at the user's DNS provider, so nobody copies them by hand. Domain Connect's one-approval flow can do this, but a template whose record values are variables, such as the mail hostname's IP address, has to be signed. Providers check the signature against a public key published under the template's `syncPubKeyDomain`, a domain the Haku project controls ([research](../research/dns-provider-automation.md#15-can-one-haku-template-serve-self-hosted-installs)). Haku Cloud therefore uses Domain Connect, signing with a key the Haku project holds and publishes under its own domain. Self-hosted Haku does not use Domain Connect. Its Administrators add the records by hand, or give Haku a Cloudflare or AWS Route 53 API token limited to one zone's DNS, which Haku stores encrypted at rest. Whichever path writes the records, Haku reports a Domain's records as ready only after a fresh DNS lookup confirms them, because a provider's redirect after an apply is not proof.

## Considered Options

- **A Haku-run key directory for Self-hosted Haku**: Haku publishes each install's public key under its own domain, so every install can sign Domain Connect requests. Rejected because Self-hosted Haku would depend on a service the Haku project operates, against [ADR 0013](0013-external-smtp-and-opt-in-direct-relay.md)'s rule that self-hosted installs run without Haku-run infrastructure, and because Haku would be vouching for DNS changes made by installs it does not operate.
- **One shared signing key in every self-hosted install**: protects nothing, because anyone who extracts the key from the published code can sign a link that points a victim's mail hostname at their own address.
- **`warnPhishing` instead of signing**: gives a consent-page warning with no cryptographic guarantee. Cloudflare ignores it, and the Templates repository rules forbid it in new templates.
- **A template per self-hosted install**: each template is onboarded with each DNS provider by hand, by email or contract, so this does not scale past a few installs.

## Consequences

- The Haku project owns a `providerId` domain and a `syncPubKeyDomain` for Haku Cloud, publishes and rotates the signing key there, and onboards its template with each DNS provider, starting with Cloudflare and IONOS.
- Self-hosted setup and the console show the records to add, and check them with a live lookup. The API-token path covers only Cloudflare and Route 53, and the token stays in the Administrator's own deployment.
- A stored provider token can change every record in its zone, so Haku asks for the narrowest scope each provider offers (one zone's DNS on Cloudflare, one hosted zone and named record types on Route 53) and never shows a stored token again.

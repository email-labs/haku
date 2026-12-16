# DNS provider automation for mail hostname and Domain records

> Point-in-time evidence from December 16, 2026. It answers [issue #256](https://github.com/hotkeyemail/haku/issues/256). The settled design uses Domain Connect only on Haku Cloud, and manual records or a scoped provider API token on Self-hosted Haku ([ADR 0017](../adr/0017-domain-connect-only-on-haku-cloud.md)). It does not decide the first-run setup design ([#52](https://github.com/hotkeyemail/haku/issues/52)). Live DNS and HTTP probes were run on the research date and are reproducible with the commands shown.

Haku's first-run prototype shows an **Open Cloudflare** button that would apply the mail hostname's A and AAAA records in one approval. This research checks whether Haku can create the records it needs at the user's DNS provider without the user copying them by hand. It covers the [Domain Connect](https://github.com/Domain-Connect/spec) protocol, which provider implements it, what a shared Haku template needs when each self-hosted install has its own IP addresses, and the API-token and manual alternatives. A [Domain](../../GLOSSARY.md#mail) is verified through DNS ([architecture](../architecture.md#domains)), so this work is about how records get written, not about how ownership is proven.

## Summary

| Question | Finding |
| --- | --- |
| Can Haku apply records without manual copying? | **Yes, for some providers.** Domain Connect's synchronous flow lets a user approve a Haku-defined template at their DNS provider. Coverage is limited to providers that implement it. Cloudflare and IONOS are live on the [DNS providers list](https://domainconnect.org/dns-providers), and Vercel publishes its own integration guide. AWS Route 53 is not on that list. |
| Which providers implement it? | Listed on [domainconnect.org](https://domainconnect.org/dns-providers): IONOS, Cloudflare, GoDaddy, Vercel, Plesk, NameSilo, FENO, Glauca, DomainChief and WordPress.com (Automattic). Verified live: Cloudflare-hosted zones (sync only) and IONOS-hosted zones (sync and async). Vercel's settings endpoint returns sync only, and its docs say it only applies to Vercel nameservers. GoDaddy, Plesk, NameSilo, FENO, Glauca, DomainChief and Automattic are **listed but not verified** here. |
| Sync or async? | **Synchronous** for Cloudflare and Vercel. **Both** for IONOS, which returns `urlAsyncUX` as well as `urlSyncUX`. Domain Connect recommends sync for new integrations ([getting started](https://www.domainconnect.org/getting-started/)). |
| Does a shared Haku template work for self-hosted installs with their own IPs? | **Only with signing.** The IP is a template variable, so the spec's phishing rule applies and Haku must sign each apply request ([spec, security considerations](https://github.com/Domain-Connect/spec/blob/master/Domain%20Connect%20Spec%20Draft.adoc)). The public key must be published in DNS under a domain Haku controls, which is `syncPubKeyDomain`. Each self-hosted install needs its own key host under that domain, so Haku would have to publish per-install keys. This is an open decision (see [open questions](#open-questions)). `warnPhishing` is not a substitute: Cloudflare ignores it and some providers reject it by policy. |
| Is a template per self-hosted install possible? | Not practical. Each template has to be onboarded with each DNS provider by hand, by email or contract ([spec, onboarding considerations](https://github.com/Domain-Connect/spec/blob/master/Domain%20Connect%20Spec%20Draft.adoc)). |
| What does async (OAuth) add? | A later or unattended apply, such as re-applying DKIM. It needs a manually registered OAuth client with each provider, and only a few providers support it. Not needed for first-run setup. |
| Alternatives without Domain Connect | **Cloudflare API token** scoped to one zone's DNS Write and Zone Read, with an expiry and optional IP filter. **Route 53** IAM policy limited to `ChangeResourceRecordSets` on one hosted zone, with condition keys for record types and names. **Manual records** with a fresh lookup against public resolvers, as Haku already does for DKIM ([architecture, DKIM verification](../architecture.md#dkim-signing-and-selector-rotation)). Each has trade-offs listed in section 3. |
| Records in scope now | Mail hostname **A and AAAA** (DNS-only, never proxied), the Domain's **ownership TXT**, and the **MX** for the Domain. A Domain Connect template can carry all three. The apply is confirmed by a live DNS lookup, not by the provider's redirect. |
| DKIM, SPF, DMARC later | Templates can carry them: SPF through the `SPFM` record type, DKIM as a TXT under a fixed `._domainkey` suffix, DMARC as a TXT with a conflict prefix. Cloudflare ignores several conflict settings, so the exact behaviour per provider needs testing when sending arrives. |

## 1. Domain Connect protocol

The protocol is defined by the [draft specification](https://github.com/Domain-Connect/spec/blob/master/Domain%20Connect%20Spec%20Draft.adoc). The spec repository's `.adoc` copy is "not actively developed". It points to the [IETF draft](https://domain-connect.github.io/spec/) as the editors' copy and to the [last published IETF draft](https://datatracker.ietf.org/doc/draft-ietf-dconn-domainconnect/) ([spec README](https://github.com/Domain-Connect/spec)). The latest commit on the spec repository's master branch is dated 2026-03-01.

### 1.1 Synchronous apply flow

1. **Discovery.** The Service Provider (here, Haku) queries a TXT record named `_domainconnect` in the domain's zone. The value is a host, for example `api.cloudflare.com/client/v4/dns/domainconnect`. Discovery works on the zone root only ([spec, DNS provider discovery](https://github.com/Domain-Connect/spec/blob/master/Domain%20Connect%20Spec%20Draft.adoc)).
2. **Settings.** `GET https://{_domainconnect}/v2/{domain}/settings` returns JSON with `providerId`, `providerName`, `urlAPI` (required), and `urlSyncUX` or `urlAsyncUX` (each optional). A missing `urlSyncUX` means the sync flow is not supported. A 404 means the provider does not host that zone ([spec, discovery](https://github.com/Domain-Connect/spec/blob/master/Domain%20Connect%20Spec%20Draft.adoc)).
3. **Template support check.** `GET {urlAPI}/v2/domainTemplates/providers/{providerId}/services/{serviceId}`. 200 means the provider has onboarded the template, and 404 means it has not ([spec, query supported template](https://github.com/Domain-Connect/spec/blob/master/Domain%20Connect%20Spec%20Draft.adoc)).
4. **Apply URL.** The user is sent to `{urlSyncUX}/v2/domainTemplates/providers/{providerId}/services/{serviceId}/apply?domain=…&host=…&<variables>&redirect_uri=…&state=…&key=…&sig=…`. `domain` is the zone root, `host` is optional and names the subdomain, and each template variable is a name/value pair ([spec, apply template URL](https://github.com/Domain-Connect/spec/blob/master/Domain%20Connect%20Spec%20Draft.adoc)).
5. **Consent.** The user signs in at the provider, the provider verifies control of the zone, shows the records it will write, and asks for confirmation. The provider may disclose conflicts however it chooses ([spec, protocol overview](https://github.com/Domain-Connect/spec/blob/master/Domain%20Connect%20Spec%20Draft.adoc)).
6. **Return.** The browser goes to `redirect_uri` with `state`, plus `error` on failure. Unless the request is signed, `redirect_uri` must be within the template's `syncRedirectDomain`. The spec says a Service Provider cannot assume the records were written from the redirect alone and should verify in DNS ([spec, verification of changes](https://github.com/Domain-Connect/spec/blob/master/Domain%20Connect%20Spec%20Draft.adoc)).

### 1.2 Signing requests

The spec's signing scheme ([spec, digitally sign requests](https://github.com/Domain-Connect/spec/blob/master/Domain%20Connect%20Spec%20Draft.adoc)):

- `sig` is a signature over the full query string, excluding `sig` and `key`, with each value URL-encoded first. The only algorithm specified is SHA-256 with x509-encoded RSA.
- `key` names a TXT host under the template's `syncPubKeyDomain`. The public key is published as one or more TXT records (`p=1,a=RS256,d=…`, split across several records if needed). The `key` value lets the Service Provider rotate keys.
- A template that sets `syncPubKeyDomain` requires signed requests. Signing is optional for templates that do not set it.

Provider-specific signing rules: Cloudflare always checks the signature and requires `sig` to be the last query parameter ([Cloudflare docs](https://developers.cloudflare.com/dns/reference/domain-connect/)). Vercel requires signatures on every sync apply and signs with RSA-SHA256 ([Vercel docs](https://vercel.com/docs/domains/domain-connect)).

### 1.3 Templates and variables

A template is JSON with `providerId` (a domain the Service Provider controls), `serviceId`, `records` and optional fields such as `version`, `syncPubKeyDomain`, `syncRedirectDomain`, `warnPhishing`, `syncBlock` and `multiInstance` ([spec, template definition](https://github.com/Domain-Connect/spec/blob/master/Domain%20Connect%20Spec%20Draft.adoc)). Record types: A, AAAA, CNAME, NS, TXT, MX, SRV, SPFM and others, with fields such as `host`, `pointsTo`, `data`, `ttl`, `priority`, `groupId`, `essential`, `txtConflictMatchingMode` and `txtConflictMatchingPrefix` ([spec, template record](https://github.com/Domain-Connect/spec/blob/master/Domain%20Connect%20Spec%20Draft.adoc)).

Variables are `%name%` placeholders filled from the apply URL. Built-in variables are `%host%`, `%domain%` and `%fqdn%` ([spec, variables](https://github.com/Domain-Connect/spec/blob/master/Domain%20Connect%20Spec%20Draft.adoc)). `groupId` lets one template be applied in stages, for example a verification TXT first and MX later ([spec, template introduction](https://github.com/Domain-Connect/spec/blob/master/Domain%20Connect%20Spec%20Draft.adoc)).

The Templates repository rules for authors are binding for accepted templates ([Templates README, quality guidelines](https://github.com/Domain-Connect/Templates/blob/master/README.md#template-quality-guidelines)):

- Set `syncPubKeyDomain` in every template. `warnPhishing` is "a weaker, UI-only warning with no cryptographic backing", and the rules say some providers reject it by policy.
- Never set `syncPubKeyDomain` and `warnPhishing` together.
- Set `syncRedirectDomain` when `redirect_uri` is used.
- Scope variables narrowly. A bare variable as a whole record value (such as an IP) is allowed only with a written justification in the PR.
- Never write `%host%` explicitly, and do not put variables in `host` to target subdomains; use the `host` parameter.
- Use `essential: OnApply` on records the user may edit later.

### 1.4 Registering a template

1. **Publish the template in the public repository.** Templates are named `providerId.serviceId.json` in the root of [Domain-Connect/Templates](https://github.com/Domain-Connect/Templates). The contributor must test in the [Online Editor](https://domainconnect.paulonet.eu/dc/free/templateedit), paste the test-results link in the PR, run `dc-template-linter -merge-or-fail` (fast track) and `-tolerate warn` (must exit 0), and bump `version` on any change ([Templates README](https://github.com/Domain-Connect/Templates/blob/master/README.md#submitting-a-pull-request)). The repository [AGENTS.md](https://github.com/Domain-Connect/Templates/blob/master/AGENTS.md) says AI tools must not invent editor test links.
2. **Review.** PRs that pass the automerge check get the `automerge-possible` label and merge faster. Others wait for a maintainer ([Templates README](https://github.com/Domain-Connect/Templates/blob/master/README.md#submitting-a-pull-request)). Acceptance into the repository does not mean any DNS provider supports the template.
3. **Onboard with each DNS provider.** This is manual and out of band. The spec says terms are not defined by the protocol and a provider may be selective, require a contract, or charge ([spec, onboarding considerations](https://github.com/Domain-Connect/spec/blob/master/Domain%20Connect%20Spec%20Draft.adoc)). The [getting-started guide](https://www.domainconnect.org/getting-started/) says onboarding "is done by contacting them". Concrete examples: Cloudflare needs the GitHub links, the FQDNs holding `syncPubKeyDomain` TXT records, a logo, and a default proxy status for A/AAAA/CNAME ([Cloudflare docs](https://developers.cloudflare.com/dns/reference/domain-connect/)). Vercel needs an email to `domainconnect@vercel.com` with a demo video ([Vercel docs](https://vercel.com/docs/domains/domain-connect)).

### 1.5 Can one Haku template serve self-hosted installs?

The mail hostname's address is the problem. Each self-hosted install has its own IP, so the template needs an `A` and `AAAA` record whose value is a variable:

```json
{ "type": "A", "host": "mail", "pointsTo": "%ipv4%", "ttl": 3600 }
```

The variable is unavoidable here, because an address record's value cannot carry a fixed prefix. Under the spec, that makes the template phishable: a crafted link can point the user's mail host at an attacker's address and the provider's consent page will look legitimate ([spec, risk of phishing with open template parameters](https://github.com/Domain-Connect/spec/blob/master/Domain%20Connect%20Spec%20Draft.adoc)). The spec lists three mitigations: disable sync (OAuth only), sign requests, or set `warnPhishing`.

The three options work out as follows for Haku:

- **Signing is the only mitigation that protects against forged links.** `warnPhishing` gives no cryptographic guarantee, and Cloudflare ignores it ([Cloudflare docs](https://developers.cloudflare.com/dns/reference/domain-connect/)). Vercel and Cloudflare both require signed sync requests.
- **The key must sit under a domain Haku controls.** `syncPubKeyDomain` is the domain that serves the key TXT records. For Haku Cloud, the Haku project can publish one key per deployment under that domain, just as Vercel's model expects the service to publish its key under its own domain ([Vercel docs](https://vercel.com/docs/domains/domain-connect)). For self-hosted installs, Haku would have to publish each install's public key itself, because an Administrator cannot write records under Haku's domain. A single shared Haku key would sit in every self-hosted binary and so protect nothing against a third party who extracts it. Both self-hosted options need a decision (open question 2).
- **Redirects.** Unless signed, `redirect_uri` must match `syncRedirectDomain`. Self-hosted consoles have different hostnames, so a single shared template either lists unknown domains or requires signing, and signing is the only workable choice.
- **Host and domain limits.** The `host` parameter may hold a fixed label such as `mail`, which the spec allows for subdomains. Haku must not use a variable in `host`, as the Templates rules forbid it.

For Haku Cloud, the mail hostname would point at Haku's own inbound addresses on Edge, the ingress service ([architecture, services](../architecture.md#services)). Those addresses are fixed for the deployment, so the Haku project could publish a separate template without an IP variable. The relay pool handles outbound delivery and is not the mail host ([ADR 0005](../adr/0005-relay-pool-with-sending-controls.md)). A single signed template works for both deployment types as long as the key-publication question is answered.

### 1.6 Asynchronous (OAuth) flow

Use async only when sync cannot do the job: the user may not be present when a change is needed, or the change repeats over time. The spec says an OAuth-based DNS provider issues an authorization code that the Service Provider exchanges for a bearer token, which then permits applying a named template to a named domain and host through the provider's API ([spec, asynchronous flow](https://github.com/Domain-Connect/spec/blob/master/Domain%20Connect%20Spec%20Draft.adoc)).

Three costs stop it being the first-run path:

- The Service Provider registers as an OAuth client with each DNS provider, a manual process ([spec, OAuth setup](https://github.com/Domain-Connect/spec/blob/master/Domain%20Connect%20Spec%20Draft.adoc)). A self-hosted Haku install would need a registered client per provider, under Haku's identity.
- The Templates repo says that async-only templates use `syncBlock: true`, and that "only a fraction of DNS providers support the async flow… onboarding is never automatic" ([Templates README](https://github.com/Domain-Connect/Templates/blob/master/README.md#template-quality-guidelines)).
- Applying a template asynchronously can return a conflict error, and the spec allows a `force` parameter to bypass it ([spec, apply template via API](https://github.com/Domain-Connect/spec/blob/master/Domain%20Connect%20Spec%20Draft.adoc)).

Only IONOS of the providers checked returns `urlAsyncUX` in its live settings.

## 2. Provider support

Evidence was taken on 2026-12-16 from the [DNS providers page](https://domainconnect.org/dns-providers), from live DNS (`dig`), and from read-only GETs to settings endpoints. "Listed" means the provider appears on that page; "verified" means I checked a live zone or settings response.

| Provider | Status | Sync | Async | Restrictions and notes |
| --- | --- | --- | --- | --- |
| **Cloudflare** | Listed; **verified live** | Yes, only | No | Sync only. Signature required, `sig` last. `redirect_uri` is checked only through the signature. `syncBlock` and `warnPhishing` are ignored. `essential` and TXT conflict modes are ignored. APEXCNAME makes onboarding fail. Default proxy status is set per template ([Cloudflare docs](https://developers.cloudflare.com/dns/reference/domain-connect/)). |
| **IONOS** | Listed; **verified live** (`ionos.com` zone) | Yes | Yes | Returns `urlSyncUX` and `urlAsyncUX`, `market: es` and `urlControlPanel` in settings. The IONOS consumer page says the user confirms the changes ([IONOS](https://domainconnect.ionos.com/)). No IONOS developer documentation for Domain Connect was found in primary sources. |
| **Vercel** | Listed; **verified live** (settings, Vercel-hosted zones) | Yes, only | No | Only zones on Vercel's nameservers. Signature required on every sync apply. Onboarding by email with a demo video. Also publish the template to the public repository ([Vercel docs](https://vercel.com/docs/domains/domain-connect)). |
| **GoDaddy** | Listed; **not verified** | Unknown | Unknown | The DNS providers page lists GoDaddy as live. I could not find a GoDaddy-hosted test zone. GoDaddy's own Domain Connect developer documentation was not found in primary sources. GoDaddy's Domains API is a separate product. |
| **Plesk, NameSilo, FENO, Glauca, DomainChief, Automattic (WordPress.com)** | Listed; **not verified** | Unknown | Unknown | Listed on the providers page only. NameSilo's and Plesk's own domains resolve to Cloudflare nameservers, so they do not show their DNS-provider implementation. |
| **AWS Route 53** | **Not listed** | No | No | Not on the providers page at the research date. Route 53 is covered only by the API alternative in section 3. |

Live checks used:

```bash
dig +short NS cloudflare.com; dig +short TXT _domainconnect.cloudflare.com
dig +short NS ionos.com;       dig +short TXT _domainconnect.ionos.com
curl -s https://api.cloudflare.com/client/v4/dns/domainconnect/v2/cloudflare.com/settings
curl -s https://api.domainconnect.ionos.com/v2/ionos.com/settings
curl -s https://domainconnect.vercel.com/v2/vercel.com/settings
```

Results: `_domainconnect` resolves to `api.cloudflare.com/client/v4/dns/domainconnect` for `cloudflare.com` (Cloudflare nameservers) and to `api.domainconnect.ionos.com` for `ionos.com` (IONOS nameservers). Settings for `cloudflare.com` have no `urlAsyncUX`. Settings for `ionos.com` have both. Vercel's settings return only sync URLs. `vercel.com` itself has no `_domainconnect` record, which is consistent with Vercel's rule that it applies only to Vercel-hosted domains.

The [Templates repository](https://github.com/Domain-Connect/Templates) has 3,813 template files, but the `providerId` values are mostly service providers, not DNS providers. Its `godaddy.com.*` and `google.com.*` templates are service templates from those companies, not DNS-provider support. It does not show DNS-provider implementation.

## 3. Alternatives without Domain Connect

### 3.1 Cloudflare API token

- **Scope.** The token template "Edit zone DNS" grants DNS permissions, and a custom token can restrict zone resources. Cloudflare's permission names are **DNS Write** and **DNS Read** in the Zone category ([Cloudflare permissions](https://developers.cloudflare.com/fundamentals/api/reference/permissions/)). Listing zones to find the zone ID needs **Zone Read** ([same page](https://developers.cloudflare.com/fundamentals/api/reference/permissions/)). A zone-scoped token can be limited to one zone with a token expiry and client IP filtering ([Cloudflare token docs](https://developers.cloudflare.com/fundamentals/api/get-started/create-token/)).
- **Write.** `POST https://api.cloudflare.com/client/v4/zones/{zone_id}/dns_records` takes `type`, `name`, `content`, `ttl` and `proxied`. Set `proxied: false` for the mail host ([Cloudflare API](https://developers.cloudflare.com/api/resources/dns/subresources/records/methods/create/)).
- **Security.** Cloudflare says the secret is shown once and "anyone with this token can perform the authorized actions against the resources that the token has access to" ([token docs](https://developers.cloudflare.com/fundamentals/api/get-started/create-token/)). A stored token therefore needs encryption at rest and a scope no wider than one zone's DNS.
- **Deployment fit.** Self-hosted Haku would store a token the Administrator created. Haku Cloud would store tokens of customers' Cloudflare accounts, a larger exposure that the Haku project would have to justify.

### 3.2 AWS Route 53

- **Write.** `POST /2013-04-01/hostedzone/{Id}/rrset` with a `ChangeBatch` whose `Action` is `CREATE`, `DELETE` or `UPSERT` ([Route 53 API](https://docs.aws.amazon.com/Route53/latest/APIReference/API_ChangeResourceRecordSets.html)). `UPSERT` creates or updates a record set.
- **Permissions.** `route53:ChangeResourceRecordSets` is the write action, with `route53:ListResourceRecordSets` for reads and `route53:GetChange` for status ([Route 53 IAM actions](https://docs.aws.amazon.com/service-authorization/latest/reference/list_amazonroute53.html)). The resource type is `hostedzone`, so a policy can target one zone. Three condition keys narrow a write: `route53:ChangeResourceRecordSetsActions` (CREATE, UPSERT, DELETE), `route53:ChangeResourceRecordSetsNormalizedRecordNames`, and `route53:ChangeResourceRecordSetsRecordTypes` ([same page](https://docs.aws.amazon.com/service-authorization/latest/reference/list_amazonroute53.html)). A policy can therefore allow only `UPSERT` of `A`, `AAAA` and `TXT` on `mail.<domain>` and `<domain>`.
- **Security.** Long-lived IAM access keys are the typical risk. Haku should recommend short-lived credentials or a dedicated IAM role, which I did not verify in primary sources for this research.

### 3.3 Manual records with a live check

Haku's own DKIM verification already does this: it runs a "fresh, uncached TXT lookup" through Compute's resolver before activating a selector ([architecture, DKIM DNS verification](../architecture.md#dkim-signing-and-selector-rotation)). The same method works for the A, AAAA, MX and ownership TXT records. Check authoritative answers, not a cache, so a stale resolver does not hide a missing record. A check against public resolvers can lag by the record's TTL, so the UI should say "not yet visible" rather than "failed". This needs no provider cooperation, and it is the fallback for every provider without an API or Domain Connect. The user still copies the records by hand.

## 4. Scope: records involved

| Record | Now | Template support | Notes |
| --- | --- | --- | --- |
| Mail hostname **A** and **AAAA** | Yes | Yes (`host` parameter, fixed label such as `mail`) | Must be DNS-only. Cloudflare's proxy "only applies to HTTP/HTTPS", and `MX` and `TXT` cannot be proxied ([Cloudflare proxy status](https://developers.cloudflare.com/dns/proxy-status/)). Cloudflare applies a default per template, so the template must request DNS-only. |
| Domain **ownership TXT** | Yes | Yes | Use a fixed prefix such as `haku-verification=%token%` (Templates rule 6), `txtConflictMatchingMode` and a prefix. Cloudflare ignores conflict modes and conflicts only on identical content ([Cloudflare docs](https://developers.cloudflare.com/dns/reference/domain-connect/)). Haku still verifies it with a live lookup, since the redirect is not proof ([spec, verification](https://github.com/Domain-Connect/spec/blob/master/Domain%20Connect%20Spec%20Draft.adoc)). |
| **MX** | Yes | Yes | Target is the mail hostname, so it is a variable too (`pointsTo: "%mailhost%"`). Priority may be a variable only as the sole content of its value (spec, priority). |
| DKIM | Later | Yes, as TXT under `%selector%._domainkey` | Templates rule 7 gives the DKIM pattern. Haku's selector names are `haku-<yyyymmdd>-<random>` ([architecture](../architecture.md#dkim-signing-and-selector-rotation)). RSA-length keys may need several TXT strings, and their limits at each provider are untested. |
| SPF | Later | Yes, as `SPFM` | Cloudflare merges `SPFM` rules into a single record ([Cloudflare docs](https://developers.cloudflare.com/dns/reference/domain-connect/)). Plain TXT SPF is forbidden by the Templates rules. |
| DMARC | Later | Yes, as TXT with conflict prefix | Conflict handling at Cloudflare is identical-content only, so a second DMARC record could appear. Needs a test. |

## 5. Recommendation

1. **Keep the Cloudflare button as a real option, not the default.** Domain Connect at Cloudflare is sync-only and needs the Haku template onboarded by email. Build the template, sign requests, and onboard with Cloudflare, but only after the signing and key-publication decision is made (open question 2). Until then, the button can open Cloudflare's control panel and show the records, with the live check.
2. **Self-hosted Haku.** Keep manual records with a live check as the default. A Domain Connect path for self-hosted is worth building only after the key question is settled. Without per-install keys, the template cannot be signed safely, and warnPhishing is not enough. An alternative is an API token the Administrator creates, with a local live check, offered for Cloudflare and Route 53 only.
3. **Haku Cloud.** Domain Connect fits well: the Haku project owns the `providerId` domain, the `syncPubKeyDomain` and the signing key, and onboards each provider that matters. Use Cloudflare and IONOS first, add Vercel if Haku Cloud customers use it, and offer a Cloudflare or Route 53 token flow for the rest. Store tokens encrypted, scope them to one zone, and show the expiry and scope to the user.
4. **Naming.** Use "Domain" and "Instance" from the [glossary](../../GLOSSARY.md). Keep "Open Cloudflare" only for an action that really writes records; otherwise call it "Open Cloudflare DNS".
5. **Verification always.** Whatever writes the records, Haku checks the result with a fresh lookup before reporting the Domain as ready, as the architecture already does for DKIM.

No ADR needs to change for this research. Two decisions would need one: a Haku-run key directory for self-hosted signing ([ADR 0013](../adr/0013-external-smtp-and-opt-in-direct-relay.md) says self-hosted delivery is independent of Haku-run infrastructure), and storing provider API tokens in self-hosted installs. Both should be proposed as ADRs, not decided here.

## Open questions

1. **Haku's `providerId` and signing domain.** Which domain will the Haku project hold for `providerId` and `syncPubKeyDomain`, and who operates its DNS?
2. **Per-install keys for self-hosted.** Should Haku run a key directory under its own domain, so each self-hosted install has its own key host? This adds an operated dependency for self-hosted. Alternatively, accept manual records for self-hosted. Needs an ADR.
3. **Template variables for the mail host.** Does a `%ipv4%` variable with a fixed `mail` host pass Cloudflare and IONOS onboarding review, given the bare-variable rule? Needs the Online Editor test and a provider review.
4. **Proxy status.** Cloudflare's `proxied` default is per template. Does Cloudflare's onboarding accept a DNS-only default for A/AAAA? Needs confirmation from Cloudflare.
5. **GoDaddy, Plesk, NameSilo, FENO, Glauca, DomainChief, Automattic.** Are they live as DNS providers, and do they support sync, async or both? Needs a live zone test for each.
6. **IONOS developer documentation.** The primary documentation for IONOS's Domain Connect implementation was not found. Its async behaviour and market-specific endpoints (`market: es`) need checking.
7. **Long DKIM TXT records.** Can each provider carry multi-string DKIM records in a template? Untested.
8. **Route 53 credentials.** Which credential model should Haku recommend for AWS (IAM role, access keys, or a credential helper)? The primary AWS docs were not read for this point.
9. **Template onboarding cost.** Some providers may require a contract or fee ([spec, onboarding considerations](https://github.com/Domain-Connect/spec/blob/master/Domain%20Connect%20Spec%20Draft.adoc)). Is any provider's onboarding costly enough to change the plan?
10. **Sending records later.** DKIM selector rotation through a template (a `groupId` per selector) has not been designed.

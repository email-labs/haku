# Mail client autoconfiguration for Apple Mail and Thunderbird

> Point-in-time evidence, not a decision. What Haku decided is in the [ADRs](../adr/), the [architecture](../architecture.md) and the [stack](../stack.md); what is still open is in the [issues](https://github.com/hotkeyemail/haku/issues).

Research date: 2026-12-12. Question: [#193](https://github.com/hotkeyemail/haku/issues/193).

Sources checked: Mozilla `comm-central` at [`8ebe98dd`](https://github.com/mozilla/releases-comm-central/tree/8ebe98dd06e45571bd5f1eb28c2f02e8692bc52b) (`FetchConfig.sys.mjs`, `FindConfig.sys.mjs`, `mailnews.js`); commit [`6ea08ac1`](https://github.com/mozilla/releases-comm-central/commit/6ea08ac162649b3a891cc662b6d12a54025c6b47) (dated 2024-02-28); Apple `device-management` at [`9e7fdbe2`](https://github.com/apple/device-management/tree/9e7fdbe23990b2551c4b29b39bc8b0de956805eb) (`com.apple.mail.managed.yaml`, `TopLevel.yaml`, `example1.plist`); [Bugzilla 711472](https://bugzilla.mozilla.org/show_bug.cgi?id=711472) and [342242](https://bugzilla.mozilla.org/show_bug.cgi?id=342242); RFC 6186, 7817 and 8314 text; [draft-ietf-mailmaint-pacc-05](https://datatracker.ietf.org/doc/draft-ietf-mailmaint-pacc/) (2 December 2026); Let's Encrypt's TLS client EKU notice; local repo files; and the local `man profiles` on this Mac (macOS 27.2.1).

**Evidence labels**
- **Verified (source):** read from the pinned source, RFC text, or Apple's schema in this session.
- **Documented, not re-verified:** from a web page this session could not fetch or from memory. Treat as unconfirmed.
- **Pending real-client test:** runtime behavior of closed-source clients, or end-to-end behavior against Haku. Nothing in this note has been run against a real client.

---

## Recommendation

1. **Thunderbird:** serve one static HTTPS AutoConfig XML for the deployment's Edge base domain at `https://autoconfig.<edge-base-domain>/mail/config-v1.1.xml`. Each custom Domain whose MX points at `HAKU_EDGE_HOSTNAME` is then found through Thunderbird's MX fallback. This needs no per-Domain DNS or certificate. Thunderbird does this for the MX base domain only, so it is not a per-Domain step. Haku's code does not serve this file today; the deployment's HTTPS reverse proxy must.
2. **Apple Mail:** generate a password-free `com.apple.mail.managed` `.mobileconfig` per Mail Account, with explicit host, port and TLS values and `OutgoingPasswordSameAsIncomingPassword` set to `true`. Start with it unsigned. Apple's schema says the one-prompt behavior works only in interactive installs, which fits a user-installed profile.
3. **Manual fallback:** publish the five-field table in section 3, for Thunderbird 115 ESR, managed Apple devices that block manual profiles, and users who prefer it.
4. **Do not depend on DNS SRV or PACC for #193.** Neither Thunderbird nor Apple Mail has verified SRV use, and PACC is an unfinished IETF draft (section 2.3).

Apple's own tooling aside, the decisive open item is a fresh-account Apple Mail test on a disposable macOS user or VM (section 5). Until it runs, the Apple route is unverified.

---

## 1. Haku's current configuration (verified in repo)

- One shared Edge hostname `HAKU_EDGE_HOSTNAME`, one certificate pair from `HAKU_TLS_CERTIFICATE` / `HAKU_TLS_KEY`. Edge re-reads it every minute. Per-Domain hostnames and built-in ACME are deferred ([#119](https://github.com/hotkeyemail/haku/issues/119)). See [architecture: Routing](../architecture.md#routing), [`infra/edge/src/config.rs`](../../infra/edge/src/config.rs).
- IMAP `143`: before TLS, `CAPABILITY` is `IMAP4rev1 STARTTLS LOGINDISABLED IDLE MOVE`. After STARTTLS it is `IMAP4rev1 AUTH=PLAIN IDLE MOVE`. `LOGIN` is accepted as a command but is not advertised. IMAP `993` is implicit TLS. See [`crates/protocol/src/imap.rs`](../../crates/protocol/src/imap.rs) (lines 55, 560).
- SMTP Submission: `587` requires STARTTLS, `465` is implicit TLS. Authentication is `AUTH PLAIN` only, and only after TLS. See [`crates/protocol/src/smtp/submission.rs`](../../crates/protocol/src/smtp/submission.rs) and the [deploy README](../../deploy/docker/README.md).
- JMAP listens on loopback `8080`. HTTPS for JMAP is the deployment's reverse proxy's job (`HAKU_EDGE_JMAP_ORIGIN`).
- **No AutoConfig XML, `.well-known/autoconfig` route, or `.mobileconfig` generator exists in the repo.** The only mention of those terms is in [`docs/research/jmap.md`](jmap.md).

Haku's Edge does not serve HTTP(S) for AutoConfig or profiles. Any proposal that says "Edge HTTPS origin" needs the reverse proxy to be part of the design.

---

## 2. Mechanisms, one by one

### 2.1 Thunderbird: MX fallback to shared HTTPS AutoConfig (verified in source)

`FindConfig.parallelAutoDiscovery` runs `fromDisk`, `fromISP`, `fromDB` and `forMX` in parallel; the highest-priority success wins ([`FindConfig.sys.mjs`](https://github.com/mozilla/releases-comm-central/blob/8ebe98dd06e45571bd5f1eb28c2f02e8692bc52b/mail/components/accountcreation/modules/FindConfig.sys.mjs)).

For `forMX` ([`FetchConfig.sys.mjs`, `fetchConfigForMX`](https://github.com/mozilla/releases-comm-central/blob/8ebe98dd06e45571bd5f1eb28c2f02e8692bc52b/mail/components/accountcreation/modules/FetchConfig.sys.mjs)):
- It resolves the MX host, takes `sld = getBaseDomainFromHost(mx)`, and `mxDomain = getNextSubDomain(mx)`. It throws if `sld == domain`.
- For each of `mxDomain` (if different) and `sld`, it races an HTTPS-only ISP fetch of `https://autoconfig.<lookupDomain>/mail/config-v1.1.xml?emailaddress=…` with an ISPDB lookup.
- So for `custom.example` with MX `mail.haku-host.example`, the request goes to `https://autoconfig.haku-host.example/mail/config-v1.1.xml?emailaddress=alice%40custom.example`. The ISPDB request carries only domain names.

Notes that affect Haku:
- **Version:** Bug 711472 is `RESOLVED FIXED`. Commit `6ea08ac1`, which adds the `autoconfig.<mx>` lookup, is dated 2024-02-28, after 115 ESR's branch point. So 125 and later, including 128 ESR, have it, and 115 ESR does not. Exact release number to confirm against release notes.
- **Privacy:** the full address is sent in `emailaddress` unless `mailnews.auto_config.fetchFromISP.sendEmailAddress` is false (default `true`). The shared endpoint should be static and ignore the query, and access logs should drop query strings.
- **Several MX records:** `getMX` sorts with `a.prio > b.prio`, which is a boolean comparator. Publish exactly one MX per custom Domain. (Source inference from the code shown.)
- **No SMTP check:** `ConfigVerifier` only verifies IMAP login. A broken `<outgoingServer>` does not fail setup. Sending must be tested separately.
- **Document format:** `readFromXML` needs a `<domain>` element; it does not require it to match the custom Domain. `%EMAILADDRESS%` is substituted.
- **Content type:** responses are parsed as XML only when `Content-Type` begins with `text/xml`, `application/xml` or `text/rdf` (`FetchHTTP.sys.mjs`). Serve `application/xml; charset=utf-8`.

Minimal XML (`<password>` deliberately absent):

```xml
<?xml version="1.0" encoding="UTF-8"?>
<clientConfig version="1.1">
  <emailProvider id="haku-host.example">
    <domain>haku-host.example</domain>
    <displayName>Haku Mail</displayName>
    <incomingServer type="imap">
      <hostname>mail.haku-host.example</hostname>
      <port>993</port>
      <socketType>SSL</socketType>
      <authentication>password-cleartext</authentication>
      <username>%EMAILADDRESS%</username>
    </incomingServer>
    <outgoingServer type="smtp">
      <hostname>mail.haku-host.example</hostname>
      <port>465</port>
      <socketType>SSL</socketType>
      <authentication>password-cleartext</authentication>
      <username>%EMAILADDRESS%</username>
    </outgoingServer>
  </emailProvider>
</clientConfig>
```

A `587` / `STARTTLS` outgoing entry can be added as a second `outgoingServer`. Whether Thunderbird picks it or the first is a test item.

**Guess fallback fails for custom Domains.** `GuessConfig` treats a TLS hostname mismatch as `ERROR_MISMATCH` and rejects the candidate (`GuessConfig.sys.mjs`). A custom Domain pointing at Edge therefore gets no guessed config, which is why AutoConfig matters.

### 2.2 DNS SRV (RFC 6186 / 8314 / 7817)

- **Thunderbird:** no SRV lookup for IMAP or SMTP. `DNS.srv()` exists but is used only for `_autodiscover._tcp` in Exchange Autodiscover (`ExchangeAutoDiscover.sys.mjs`). A search of `comm-central` for `_imaps._tcp` and `_submission._tcp` returned no hits. Bugzilla 342242 is `NEW`, last changed 2025-10-17. **Verified.**
- **Apple Mail:** a web search this session found no Apple document saying which SRV labels Apple Mail queries. The one anecdotal report (a Dovecot mailing list post about an iOS account using 993 and trying 465/587) is not evidence. **Pending real-client test:** capture authoritative DNS queries during account creation on a clean user.
- **RFC constraints (verified in RFC text):** RFC 6186 §6 says an MUA should ask the user to confirm an SRV target outside the queried domain unless the answer is DNSSEC-protected. RFC 8314 §5.1 says MUAs should ignore non-TLS advertisements. RFC 7817 §4.1 says without SRV-IDs, compliant clients force manual confirmation. Each SRV record would therefore be a per-Domain DNS record and would trigger confirmation or certificate mismatch. That breaks the single-certificate model.

### 2.3 PACC (draft-ietf-mailmaint-pacc-05) (verified in the datatracker)

- Status: Internet-Draft, `Intended status: Standards Track`, revision 05, dated 2 December 2026, `Active Internet-Draft` in mailmaint. Authors Daniel Eggert and Ben Bucksch, with Matt Diephouse; Eggert and Diephouse are listed with Apple Inc.
- Mechanism: a JSON configuration document at a well-known HTTPS URI on the domain, plus DNS TXT records holding its digest. A provider can be delegated.
- It covers **email, calendar and contacts**. The earlier draft's "email-only" wording was wrong.
- Consequence for Haku: PACC needs per-Domain HTTPS and per-Domain TXT records, so it does not fit the shared-endpoint design. Nothing shows PACC is implemented in Apple Mail or Thunderbird. Track it, do not build on it.

### 2.4 Apple `com.apple.mail.managed` profile (verified in Apple's schema)

Verified from `com.apple.mail.managed.yaml`:
- Supported on macOS 10.7+ and iOS 4.0+, with `allowmanualinstall: true` and `userchannel: true`, `devicechannel: false`. `multiple: true`, `supervised: false`.
- `EmailAccountType` (required): `EmailTypeIMAP`. `IncomingMailServerHostName` and `OutgoingMailServerHostName` (required).
- `IncomingMailServerPortNumber` and `OutgoingMailServerPortNumber`. The outgoing port, if omitted, means the system tries **25, 587, then 465**. Haku must set it explicitly; port 25 should never be tried.
- `UseSSL` booleans for each side. The schema gives one boolean for outgoing, so it cannot say STARTTLS (`587`) or implicit TLS (`465`) directly. Apple's `example1.plist` uses `587` with `UseSSL` true.
- `IncomingMailServerAuthentication` and `OutgoingMailServerAuthentication`: `EmailAuthPassword` among others (required).
- `EmailAddress` and the username keys are optional. If absent, the device prompts. The schema describes the username as "usually the same as the email address up to the @ character". Haku needs the full address, so pre-fill it and test.
- `OutgoingPasswordSameAsIncomingPassword` (default `false`): "the system prompts the user only once … supports only interactive profile installations." Non-interactive (for example MDM on iOS) does not support it.
- `IncomingPassword` and `OutgoingPassword` are optional and "only use this in encrypted profiles". Omit both.
- `TopLevel.yaml`: `PayloadScope` is optional, with values `System` and `User`, introduced on macOS 10.8. Set `User`. `TargetDeviceType` exists from iOS 12.2 / macOS 10.15; not needed.

Installation (**Documented in part; pending real-client test**):
- macOS: double-click the profile, then **Install…** in System Settings (Privacy & Security → Profiles on 13–14; General → Device Management on 15+, per Apple UI memory). The local `man profiles` on macOS 27.2.1 shows no general `-I` install; only `profiles install -type bootstraptoken`. So CLI install of a user profile is not a supported route. The version where it was removed is unverified.
- iOS: download in Safari, then Settings → Profile Downloaded, then **Install** with the passcode. Apple's download-window and Stolen Device Protection claims are carried from the draft and not re-verified.

Signing: unsigned profiles show "Unsigned" on install. CMS signing rules (same identity on replacement, Let's Encrypt EKU effects) are not verified against Apple's current pages. **Pending real-client test**, and out of scope for the first cut.

### 2.5 Native guess and manual entry

- Apple Mail: Apple's support page describes manual server entry for non-catalog domains (not re-verified this session). Whether it guesses `mail.<domain>` is unknown (**pending**). The shared certificate would not match a custom Domain in any case.
- Manual fallback always works if the client accepts a trusted certificate for `HAKU_EDGE_HOSTNAME` and the table below is entered.

| Setting | Incoming (IMAP) | Outgoing (SMTP Submission) |
| --- | --- | --- |
| Hostname | `HAKU_EDGE_HOSTNAME` | `HAKU_EDGE_HOSTNAME` |
| Port and TLS | `993` implicit TLS (or `143` STARTTLS) | `465` implicit TLS (or `587` STARTTLS) |
| Authentication | Password (`AUTH=PLAIN`) | Password (`AUTH PLAIN`) |
| Username | Full Mail Account address | Full Mail Account address |

---

## 3. Shared versus per-Domain configuration

| Item | Once per deployment | Per custom Domain |
| --- | --- | --- |
| Edge TLS | One trusted certificate for `HAKU_EDGE_HOSTNAME`, in `HAKU_TLS_DIRECTORY` | None |
| Thunderbird AutoConfig | DNS and a trusted HTTPS certificate for `autoconfig.<edge-base-domain>`, served by the reverse proxy: static `config-v1.1.xml`, `application/xml` | None beyond its existing MX |
| Apple profile | Generator in the control plane or CLI; any download endpoint must send `application/x-apple-aspen-config` and `Cache-Control: no-store` | None |
| DNS SRV / PACC | Not used | Would add per-Domain records; not recommended |

---

## 4. Privacy

- No password appears in the XML or the profile. Assert this in tests.
- Thunderbird `fromISP` sends the full address to whichever host answers at `<custom-domain>`, including over plain HTTP (`sslOnly` defaults to false). Haku cannot stop that; custom Domain owners should not run HTTP catch-alls that log query strings.
- Thunderbird `forMX` sends the full address to the shared endpoint over HTTPS. The endpoint must not vary its response by address.
- Thunderbird ISPDB sees domain names only.
- Thunderbird's Exchange Autodiscover can post the password with Basic auth to `<domain>` on classic setup (per source). Thunderbird 140+ Account Hub collects the password after discovery. Verify on 128 ESR and 140+ (**pending**).
- Profile downloads contain the full address. Generate them inside an authenticated session, not from an unauthenticated `?email=` URL.

---

## 5. Acceptance tests (reproducible; none run yet)

Run only on a deployment with a trusted public certificate, a custom Domain distinct from the Edge base domain, a passing Test Send, and a freshly provisioned `fresh@custom.example`. Never use a shared Apple Mail profile. Use an isolated macOS user or VM (this Mac is macOS 27.2.1, build 26B131, and can host the test user). Record client versions.

**A. Preflight (CLI, can run now against a deployment)**
1. `dig +short MX custom.example` returns exactly one record: `10 mail.haku-host.example.`
2. `openssl s_client -connect mail.haku-host.example:993 -servername mail.haku-host.example -verify_return_error </dev/null`, plus `465` (implicit) and `openssl s_client -starttls smtp -connect …:587 …`. All must show `Verify return code: 0 (ok)`.
3. `curl -fsS "https://autoconfig.haku-host.example/mail/config-v1.1.xml?emailaddress=fresh%40custom.example"` and the same with `emailaddress=nobody%40custom.example`. Both must be `200`, byte-identical, `application/xml`, contain `%EMAILADDRESS%`, and contain no `<password`.
4. `plutil -lint fresh.mobileconfig`; confirm `OutgoingPasswordSameAsIncomingPassword` is `true`, no `IncomingPassword` or `OutgoingPassword` keys, and the outgoing port is set.

**B. Thunderbird (128 ESR and 140+, fresh profile)**
1. `thunderbird -no-remote -profile "$(mktemp -d)"`. Enter only name, `fresh@custom.example`, password. Do not open Manual Config.
2. Check that discovery reaches the shared endpoint (reverse-proxy log) and no password reaches any `custom.example` host (use a test HTTP listener to see what leaks).
3. One inbound message with a unique token arrives in INBOX over IMAP.
4. One outbound message with a unique token is accepted by `465` (or `587`) and appears in Sent via IMAP and at an external mailbox. This is required because setup does not check SMTP.

**C. Apple Mail (isolated macOS user, and an iOS device if targeted)**
1. Baseline, cancel without saving: Mail → Other Mail Account with `fresh@custom.example` and password only. Record whether DNS logs show SRV queries and whether it asks for server fields.
2. Install `fresh.mobileconfig` (macOS path in section 2.4). Verify one password prompt and that the account appears.
3. Repeat with a port `465` profile and a port `587` profile. For each, send inbound and outbound unique-token messages; confirm Edge logs show the expected TLS port and not 25.
4. Remove the profile; confirm the account is gone.

**D. Manual fallback**
Clean Thunderbird and clean macOS user, five values from section 2.5. One inbound and one outbound with unique tokens.

**Pass criteria across all:** no certificate warning; one password prompt; the expected port and TLS mode in logs; no password in discovery responses or profiles; sentinel strings absent from Haku logs (per the sending redaction rules).

---

## 6. Open items and corrections to the earlier draft

Corrected: PACC is email, calendar and contacts, not email-only. Haku's IMAP advertises `AUTH=PLAIN` after TLS, not `LOGIN`. `PayloadScope` and `TargetDeviceType` are optional. Haku's shared Edge does not serve HTTPS for AutoConfig. The Thunderbird ISPDB request also goes out for the Edge base domain in `forMX`.

Removed as unsupported: claims that Apple Mail "does not" do SRV (absence is only "not documented"), that macOS removed CLI install in 11.0 (not verified), and the macOS 15 and iOS UI paths beyond the draft's memory.

Still pending (no client run yet): Apple Mail SRV behavior, Apple Mail port choice (465 vs 587), profile signing behavior, Thunderbird release for the `forMX` path on 125 and 128 ESR, Account Hub password timing on 140+.

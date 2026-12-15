# Cloudflare Workers static assets for the website

> Point-in-time evidence, not a decision. What Haku decided is in the [ADRs](../adr/), the [architecture](../architecture.md) and the [stack](../stack.md); what is still open is in the [issues](https://github.com/hotkeyemail/haku/issues).

Research date: 2026-12-15. Scope: six questions about hosting `apps/www` (prerendered to `dist/client`, see [`apps/www/vite.config.ts`](../../apps/www/vite.config.ts)) on Cloudflare, answered from Cloudflare's own documentation and source only. Tracked by [#233](https://github.com/hotkeyemail/haku/issues/233), under [#173](https://github.com/hotkeyemail/haku/issues/173); the answers feed the deploy ticket [#236](https://github.com/hotkeyemail/haku/issues/236).

1. Workers static assets versus Pages for a prerendered static site, and which Cloudflare recommends for new projects.
2. Attaching a custom domain (a subdomain of a zone already on Cloudflare) through the Wrangler configuration, and what the first deploy does to DNS.
3. Setting `noindex` through response headers for static assets.
4. How preview versions get their own addresses, and whether a preview can be uploaded without promoting it to production.
5. The minimum API token permissions and the account ID a deploy needs.
6. Deploying from GitHub Actions, including the official action, and what changes for pull requests from forks.

Pages were read as the Markdown rendering of `developers.cloudflare.com` on 2026-12-15; the page-modified dates are in each page's own metadata. The docs search endpoint and the `cloudflare/wrangler-action` README on GitHub were used where noted. Nothing outside Cloudflare was used.

## Summary

| Question | Finding |
| --- | --- |
| 1. Workers or Pages | **Workers static assets.** The Pages overview says "For new static sites and full-stack applications, start with Cloudflare Workers" ([Pages overview](https://developers.cloudflare.com/pages/)). Static asset requests are free and unlimited on Workers ([Billing and limitations](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/)). An assets-only Worker needs only `name`, `compatibility_date` and `assets.directory` ([Migrate from Pages](https://developers.cloudflare.com/workers/static-assets/migration-guides/migrate-from-pages/)). |
| 2. Custom domain and DNS | Add a `routes` entry with `custom_domain: true` and run `wrangler deploy`. Cloudflare then creates the DNS record and an Advanced Certificate itself ([Custom Domains](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/)). It fails on a hostname that already has a CNAME. **The docs do not say what record type is created, nor how an existing `A`/`AAAA` record is handled.** |
| 3. `noindex` | Add a `_headers` file to the assets directory (for Vite, `apps/www/public/_headers`) with `X-Robots-Tag: noindex` under a URL pattern ([Headers](https://developers.cloudflare.com/workers/static-assets/headers/)). It applies to assets only, never to Worker-generated responses. `workers.dev` Preview URLs get the header automatically; custom-domain Preview URLs do not ([Previews: custom domains](https://developers.cloudflare.com/workers/previews/custom-domains/#protect-preview-content)). |
| 4. Previews | Two mechanisms. **Previews** (`wrangler preview`, Wrangler 4.135.0 or later) create a per-branch environment with a stable URL and per-deploy URLs and never touch production. **Version URLs** (`wrangler versions upload`) upload a version without deploying it and give it a `workers.dev` URL. Both are public by default ([Previews](https://developers.cloudflare.com/workers/previews/), [Version URLs](https://developers.cloudflare.com/workers/versions-and-deployments/version-urls/)). |
| 5. Token and account ID | Cloudflare's CI page says to use the **Edit Cloudflare Workers** template ([GitHub Actions](https://developers.cloudflare.com/workers/ci-cd/external-cicd/github-actions/)); the account ID goes in `CLOUDFLARE_ACCOUNT_ID`. A narrower token with only **Workers Scripts: Edit** exists as a documented template ([token template URLs](https://developers.cloudflare.com/fundamentals/api/how-to/account-owned-token-template/)). **The docs do not publish the minimum set for `wrangler deploy` with a Custom Domain.** |
| 6. GitHub Actions | Official action `cloudflare/wrangler-action@v4`, or run `npx wrangler` directly. Repository secrets are unavailable to forked pull requests by default; Cloudflare says to check `github.event.pull_request.head.repo.full_name == github.repository` before exposing credentials ([Previews: examples](https://developers.cloudflare.com/workers/previews/examples/#add-repository-secrets)). |

---

## 1. Workers static assets versus Pages

**Recommendation.** Cloudflare's Pages overview says: "For new static sites and full-stack applications, start with [Cloudflare Workers](https://developers.cloudflare.com/workers/static-assets/get-started/)", and lists Workers' static assets, framework guides, automatic configuration and Git-connected builds as the reasons ([Cloudflare Pages](https://developers.cloudflare.com/pages/)). The same page keeps Pages documented for existing projects and points them to the migration guide. The pages I read do not announce a Pages end-of-life date or call Pages deprecated; the guidance is "start with Workers".

**How static assets work.** Assets in a directory are uploaded as part of a Worker version, and Cloudflare caches and serves them. A request that matches a file is served without invoking Worker code; with no Worker script and no match the response is `404 Not Found` ([Static Assets](https://developers.cloudflare.com/workers/static-assets/)). So a site with no server code needs no `main` script.

**Configuration for a prerendered site.** The migration guide's own example maps a Pages output directory of `./dist/client/` to this Workers configuration ([Migrate from Pages](https://developers.cloudflare.com/workers/static-assets/migration-guides/migrate-from-pages/#build-output-directory)), which matches the `dist/client` path of `apps/www`:

```jsonc
{
  "name": "my-worker",
  "compatibility_date": "2026-12-15",
  "assets": { "directory": "./dist/client/" }
}
```

- `name` and `compatibility_date` are the two mandatory fields ([Migrate from Pages](https://developers.cloudflare.com/workers/static-assets/migration-guides/migrate-from-pages/#project-configuration)).
- If the Worker has only assets and no script, omit `assets.binding`; it is only valid together with `main` ([same page](https://developers.cloudflare.com/workers/static-assets/migration-guides/migrate-from-pages/#build-output-directory)).
- Workers makes serving behavior explicit, where Pages guessed it from the presence of `404.html` or `index.html` ([same page](https://developers.cloudflare.com/workers/static-assets/migration-guides/migrate-from-pages/#serving-behavior)). `assets.not_found_handling` defaults to `none`; `404-page` serves the nearest `404.html` with status 404, and `html_handling` defaults to `auto-trailing-slash` ([Wrangler configuration: assets](https://developers.cloudflare.com/workers/wrangler/configuration/#assets), [Static Site Generation](https://developers.cloudflare.com/workers/static-assets/routing/static-site-generation/)). Which of these `apps/www` needs depends on whether the prerender emits a `404.html`; that is not answered by Cloudflare's documentation and is a decision for #236.
- Files to keep out of the upload go in an `.assetsignore` file in the assets directory, in `.gitignore` format ([Migrate from Pages](https://developers.cloudflare.com/workers/static-assets/migration-guides/migrate-from-pages/#ignoring-assets), [Binding](https://developers.cloudflare.com/workers/static-assets/binding/)).

**Cost.** "Requests to static assets are free and unlimited", and there is no extra cost for storing assets ([Billing and limitations](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/#billing)). Limits for asset count and file size are on the Workers [platform limits](https://developers.cloudflare.com/workers/platform/limits/#static-assets) page, which was not read for this file.

**Behavior worth knowing for a static site.**

- Default response headers on assets are `Content-Type`, `Cache-Control: public, max-age=0, must-revalidate` (when the request has no `Authorization` or `Range` header), `ETag` and `CF-Cache-Status` ([Headers](https://developers.cloudflare.com/workers/static-assets/headers/#default-headers)).
- A request with a `Range` header gets `200 OK` with the full file, not `206`, and some clients (Safari playing video) need range support ([Billing and limitations](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/#range-requests)).
- Each Worker version carries its own asset manifest, so during a deploy HTML and its assets can come from different versions ([Static Assets: How it works](https://developers.cloudflare.com/workers/static-assets/), [Version skew](https://developers.cloudflare.com/workers/versions-and-deployments/version-skew/)). The version-skew page itself was not read in full.

**Where Pages is ahead.** The migration guide's compatibility matrix marks only two static-site features as weaker on Workers: Early Hints (workaround available) and branch deploy controls (workaround available) ([compatibility matrix](https://developers.cloudflare.com/workers/static-assets/migration-guides/migrate-from-pages/#compatibility-matrix)). Custom domains, custom headers, redirects and preview URLs are marked supported on both.

---

## 2. Custom domain through the Wrangler configuration

**Configuration.** Add a route with `custom_domain: true`. The pattern is a hostname, with no path ([Custom Domains](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/#set-up-a-custom-domain-in-your-wrangler-configuration-file), [Wrangler configuration: Custom Domains](https://developers.cloudflare.com/workers/wrangler/configuration/#custom-domains)):

```jsonc
{
  "routes": [{ "pattern": "www.example.com", "custom_domain": true }]
}
```

**Preconditions.** An active Cloudflare zone for the parent domain and a Worker to invoke ([Custom Domains: Add a Custom Domain](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/#add-a-custom-domain)). "You cannot create a Custom Domain on a hostname with an existing CNAME DNS record or on a zone you do not own" (same page). The Worker and the zone must be in the same account; the `account_id` setting says to use the ID of the account associated with the zone you provide ([Wrangler configuration: top-level keys](https://developers.cloudflare.com/workers/wrangler/configuration/#top-level-keys)).

**What the first deploy does to DNS.** The documented behavior, from [Custom Domains](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/):

- "After you set up a Custom Domain for your Worker, Cloudflare will create DNS records and issue necessary certificates on your behalf. The created DNS records will point directly to your Worker." No change to your own DNS settings is needed (Background).
- For the Wrangler path, the migration steps say that running `npx wrangler deploy` "create[s] the Custom Domain your Worker will run on" after you delete a conflicting CNAME by hand (Migrate from Routes via Wrangler).
- Creating a Custom Domain also generates an Advanced Certificate on the zone for that hostname, with no separate Advanced Certificate Manager subscription. That includes second-level subdomains such as `realms.app.example.com`, which Universal SSL does not cover (Certificates).
- Deleting a Custom Domain does **not** delete its certificate; it must be removed by hand under SSL/TLS > Edge Certificates (Certificates).
- A Custom Domain matches the exact hostname only. There is no wildcard support, and `example.com` does not receive `www.example.com` traffic (Request matching behaviour, Redirect between www and root domain).
- Wrangler overwrites routes edited in the dashboard on the next deploy; remove `routes` from the file to manage them in the dashboard ([Wrangler configuration](https://developers.cloudflare.com/workers/wrangler/configuration/), note under Routes).
- When the configuration has `route` or `routes`, `workers_dev` defaults to `false`, so the `*.workers.dev` URL is not served unless `workers_dev: true` is set ([Wrangler configuration: `workers.dev`](https://developers.cloudflare.com/workers/wrangler/configuration/#workersdev)).

**What the documentation does not say.**

- The record type, name and proxy status of the DNS record it creates are not stated on the pages read. The docs say only that the records "point directly to your Worker".
- What happens when the hostname already has an `A` or `AAAA` record (only the CNAME case is stated as an error) is not documented.
- Whether a failed Custom Domain attach fails the whole `wrangler deploy`, or only that route, is not documented.

Verify these on a throwaway subdomain before the real deploy. The cheap test is to add a `custom_domain` route for an unused hostname and read the zone's DNS records afterwards.

---

## 3. `noindex` through response headers

For assets, use a `_headers` file: a plain-text file named `_headers`, with no extension, in the assets directory. Workers parses it and applies the rules to static asset responses; it is not itself served ([Headers: Custom headers](https://developers.cloudflare.com/workers/static-assets/headers/#custom-headers)). The docs suggest authoring it in the framework's `public/` or `static/` directory so the build copies it to the output; in `apps/www` that is `public/`, copied to `dist/client`. Whether the TanStack Start prerender build copies `public/` into `dist/client` is not something Cloudflare documents and was not tested here.

```txt
/*
  X-Robots-Tag: noindex
```

Documented behavior and limits ([Headers](https://developers.cloudflare.com/workers/static-assets/headers/)):

- Absolute URL rules must start with `https` and cannot name a port; the request's port and protocol are ignored when matching.
- A request matching several rules inherits the headers of all of them, and a header set twice is joined with a comma. That is fine for `X-Robots-Tag` and wrong for `Cache-Control`; a `!` line detaches a header set by an earlier rule, and the narrower rule must come after the broader one.
- Limits: 100 rules, 2,000 characters per line.
- A redirect that matches takes priority over `_headers`.
- **Custom headers are not applied to responses your Worker code generates**, even when the URL matches a rule. That matters if `run_worker_first` or a `main` script is ever added.
- The docs give the example "Prevent your workers.dev URLs showing in search results": a rule on `https://:version.:subdomain.workers.dev/*` with `X-Robots-Tag: noindex`. A hostname-scoped rule is how to `noindex` a staging hostname but not the production one from one shared file.
- Cloudflare says it may add new default headers to asset responses at any time (Default headers).

For Previews, Cloudflare adds `X-Robots-Tag: noindex` itself to `workers.dev` Preview URLs, but "not to custom domain Preview URLs"; for the latter it recommends Cloudflare Access to block crawlers, or the `_headers` file to keep the preview public but discourage indexing ([Previews: custom domains, Protect Preview content](https://developers.cloudflare.com/workers/previews/custom-domains/#protect-preview-content), [Previews](https://developers.cloudflare.com/workers/previews/#urls)). The pages read do not say whether Version URLs (`wrangler versions upload`) carry the header automatically.

---

## 4. Preview addresses, and uploading without promoting

Cloudflare documents two mechanisms and recommends the first: "Previews are the recommended way to test changes before production" ([Compare workflows](https://developers.cloudflare.com/workers/previews/compare-workflows/)).

### 4.1 Previews (`wrangler preview`)

- `wrangler preview` "creates or updates a Preview for your current branch under the same Worker"; `wrangler deploy` is production. The name defaults to the current Git branch, or is set with `--name` ([Previews](https://developers.cloudflare.com/workers/previews/#how-it-works), [Wrangler `preview`](https://developers.cloudflare.com/workers/wrangler/commands/workers/#preview)).
- Requires Wrangler 4.135.0 or later ([Previews](https://developers.cloudflare.com/workers/previews/)). The `cloudflare/wrangler-action` README says 4.136.3 or newer ([README](https://github.com/cloudflare/wrangler-action#workers-previews)). The two disagree; pin the newer one.
- **No prior production deploy is required.** "You do not need to deploy a Worker to production before creating its first Preview" ([Previews: Get started](https://developers.cloudflare.com/workers/previews/get-started/)).
- Each Preview gets a **Preview URL** (always the latest deployment) and a **Deployment URL** per deploy that never changes:

| Host | Preview URL | Deployment URL |
| --- | --- | --- |
| `workers.dev` | `<preview-name>-<worker-name>.<subdomain>.workers.dev` | `<deployment-id>-<worker-name>.<subdomain>.workers.dev` |
| Custom domain | `<preview-name>.app.example.com` | `<deployment-id>-<preview-name>.app.example.com` |

  ([Previews: URLs](https://developers.cloudflare.com/workers/previews/#urls))
- Custom-domain Previews are opt-in per route with `previews_enabled: true`; `enabled: false` makes the hostname serve previews only. Cloudflare then creates a **wildcard** DNS record and certificate such as `*.app.example.com`, and recommends a dedicated hostname such as `previews.example.com` if the production domain already has subdomains. Deeper hostnames may need Advanced Certificate Manager with Total TLS ([Previews: custom domains](https://developers.cloudflare.com/workers/previews/custom-domains/)).
- `workers.dev` Preview URLs are controlled by `preview_urls` in the Wrangler configuration; if omitted, Wrangler leaves an existing setting alone, and with none its initial value depends on `workers_dev` ([Previews: custom domains](https://developers.cloudflare.com/workers/previews/custom-domains/#enable-workersdev-preview-urls), [Wrangler configuration](https://developers.cloudflare.com/workers/wrangler/configuration/)). If no host is enabled, the Preview has no URL.
- Preview URLs are public by default; Cloudflare Access can require sign-in ([Previews: Access control](https://developers.cloudflare.com/workers/previews/#access-control)).
- Limits: 100 Previews per Worker on Free, 500 on paid plans, 100 deployments per Preview. The oldest is deleted when a limit is hit; `wrangler preview delete --name <name>` deletes one ([Previews: Limits](https://developers.cloudflare.com/workers/previews/#limits)).
- Previews take settings from a `previews` block (it may be empty) and do not inherit production settings ([Previews: Get started](https://developers.cloudflare.com/workers/previews/get-started/)).

### 4.2 Version URLs (`wrangler versions upload`)

This is the "upload without promoting" path, and it is documented as such: `versions upload` uploads "a new version of your Worker that is not deployed immediately" ([Wrangler `versions upload`](https://developers.cloudflare.com/workers/wrangler/commands/workers/#versions-upload)). `wrangler deploy` by contrast creates a version and sets it to 100% of traffic ([Versions and Deployments](https://developers.cloudflare.com/workers/versions-and-deployments/)).

- The URL format is `<version-prefix>-<worker-name>.<subdomain>.workers.dev`, and `versions upload` returns it. An alias is set during upload with `--preview-alias`, giving `<alias>-<worker-name>.<subdomain>.workers.dev` ([Version URLs](https://developers.cloudflare.com/workers/versions-and-deployments/version-urls/)).
- Version URLs are public once enabled, and follow `workers_dev` by default; `preview_urls` in the Wrangler configuration overrides that. They cannot run on a subdomain other than `workers.dev` (same page).
- A Version URL "runs one uploaded version against your production resources" and is deleted with its version: versions are kept 30 days, except the 100 most recent and any currently deployed ([Versions and Deployments: Version retention](https://developers.cloudflare.com/workers/versions-and-deployments/#version-retention)).
- Cloudflare tells you not to use them for branch or pull-request testing: "use Previews instead" ([Compare workflows](https://developers.cloudflare.com/workers/previews/compare-workflows/#version-urls)). It also says to move `--preview-alias` workflows to `wrangler preview --name` ([same page](https://developers.cloudflare.com/workers/previews/compare-workflows/#migrate-from-aliased-version-urls-to-previews)).
- The `cloudflare/wrangler-action` README documents `command: versions upload` as the way to create a version "not deployed immediately", to be deployed later with `wrangler versions deploy` or the dashboard ([README](https://github.com/cloudflare/wrangler-action#upload-a-worker-version)).

### 4.3 What the documentation does not answer

- Whether `wrangler preview` works for an assets-only Worker (no `main`) is not stated outright. The `wrangler preview` page says `SCRIPT` is "only required if your Wrangler configuration file does not include a `main` key", which implies it is not needed, but no assets-only example was found. Test it.
- Whether a brand-new Worker (never deployed) can run `wrangler versions upload` successfully was not found on the pages read. Previews say they can; Version URLs are silent.
- Which route is cheaper for #236's pull-request previews is not a documentation question. Cloudflare steers branch previews to `wrangler preview`.

---

## 5. API token permissions and account ID

**What Cloudflare documents.**

- Wrangler in CI needs "a Cloudflare API token and account ID". Use `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` as repository secrets ([GitHub Actions](https://developers.cloudflare.com/workers/ci-cd/external-cicd/github-actions/#1-authentication)). Find the account ID as described in [Find account and zone IDs](https://developers.cloudflare.com/fundamentals/account/find-account-and-zone-ids/). `account_id` can also be set in the Wrangler configuration or via `CLOUDFLARE_ACCOUNT_ID` ([Wrangler configuration](https://developers.cloudflare.com/workers/wrangler/configuration/#top-level-keys)). The account ID is an identifier, not a secret credential, though Cloudflare's own example stores it as a secret.
- Create the token from **Account API tokens** > Create Token, choose the **Edit Cloudflare Workers** template, and scope it to the one account (and zone) that will deploy ([GitHub Actions](https://developers.cloudflare.com/workers/ci-cd/external-cicd/github-actions/#api-token)).
- That template grants **Workers Routes: Write** (zone), **Workers Scripts: Write**, **Workers KV Storage: Write**, **Workers Tail: Read**, **Workers R2 Storage: Write** and **Account Settings: Read** (account), plus **User Details: Read** and **User Memberships: Read** (user) ([API token templates](https://developers.cloudflare.com/fundamentals/api/reference/template/)).
- Cloudflare also publishes two narrower presets: "Workers scripts only" is **Workers Scripts: Edit** alone, and "Workers full access" adds **Workers KV Storage: Edit** and **Workers Routes: Edit** ([API token template URLs: Workers development](https://developers.cloudflare.com/fundamentals/api/how-to/account-owned-token-template/)).
- For Previews, the docs say only that the token "needs permission to edit Workers Scripts and the resources used by the Preview" ([Previews: examples](https://developers.cloudflare.com/workers/previews/examples/#add-repository-secrets)).
- Cloudflare recommends scoping tokens "as much as possible" ([GitHub Actions](https://developers.cloudflare.com/workers/ci-cd/external-cicd/github-actions/#api-token)).

**What the documentation does not answer.**

- No page read states the **minimum** permission set for a `wrangler deploy` that also attaches a Custom Domain. Cloudflare's guidance is the template; the narrower presets are listed without a statement that they suffice for Custom Domains. Whether attaching a Custom Domain needs a zone permission (for example Workers Routes: Edit, or DNS: Edit on the zone) is **not documented** on the pages read.
- Whether `wrangler preview` on a prior-deployed or never-deployed Worker needs more than Workers Scripts: Edit is not documented.

A practical approach for #236, which is an inference and not a Cloudflare statement: start from "Workers scripts only", scoped to the one account, deploy, and add the single missing permission each failure names. Compare against the **Edit Cloudflare Workers** template, which is what Cloudflare documents as known-good.

---

## 6. Deploying from GitHub Actions

**Official action.** `cloudflare/wrangler-action` is "an official action for deploying Workers" ([GitHub Actions](https://developers.cloudflare.com/workers/ci-cd/external-cicd/github-actions/#github-actions)). Cloudflare's example, pinned to `@v4`:

```yaml
name: Deploy Worker
on:
  push:
    branches:
      - main
jobs:
  deploy:
    runs-on: ubuntu-latest
    timeout-minutes: 60
    steps:
      - uses: actions/checkout@v6
      # Run your project's build step, if required
      - uses: cloudflare/wrangler-action@v4
        with:
          apiToken: ${{ secrets.CLOUDFLARE_API_TOKEN }}
          accountId: ${{ secrets.CLOUDFLARE_ACCOUNT_ID }}
```

Documented inputs from the action's README ([wrangler-action README](https://github.com/cloudflare/wrangler-action)):

- `command` runs another Wrangler command in place of the default deploy, for example `versions upload` or `preview --name pr-<number>`.
- `wranglerVersion` pins Wrangler (an exact version, a major, a range or `latest`). Without it, an installed Wrangler is used, else a default is installed.
- `workingDirectory` runs from a subdirectory (relevant to a monorepo such as `apps/www`).
- `packageManager` overrides the detected one (`npm`, `yarn`, `pnpm`, `bun`).
- Outputs: `deployment-url`, `command-output`, `command-stderr`, and for Previews `preview-url`, `preview-deployment-url`, `preview-name`, `preview-id` and `preview-deployment-id`.

Cloudflare's example runs the project's build step before the action; the action does not build the site ([GitHub Actions](https://developers.cloudflare.com/workers/ci-cd/external-cicd/github-actions/#github-actions)).

**Pull-request previews.** Cloudflare's example calls `npx wrangler preview --name "pr-<number>" --json` on `pull_request` events and reads the URL from `.preview.urls[0]`. It comments the URL with `gh pr comment`, and a `closed` job runs `wrangler preview delete --name pr-<number> --skip-confirmation` ([Previews: examples](https://developers.cloudflare.com/workers/previews/examples/#create-and-comment-on-a-preview)). Using the action instead exposes the Preview outputs and can create a GitHub Deployment ([same page](https://developers.cloudflare.com/workers/previews/examples/#use-wrangler-action-instead)).

**Forks.** The only fork guidance on the pages read is in the Previews examples page: "Repository secrets are unavailable to forked pull requests by default. Before exposing Cloudflare credentials, verify that `github.event.pull_request.head.repo.full_name == github.repository`" ([Previews: examples](https://developers.cloudflare.com/workers/previews/examples/#add-repository-secrets)). What that means for the workflow:

- On a `pull_request` event from a fork, `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` are empty, so the Wrangler step cannot authenticate. A preview job needs either an `if:` guard that skips forks or a deliberate decision about how to run fork code with credentials.
- **Cloudflare does not document a fork-safe preview flow.** It does not discuss `pull_request_target`, a two-workflow pattern, or approval gates, and it does not compare Workers Builds' handling of forks. The GitHub-side behavior (secrets withheld, read-only token) is GitHub's documentation and is outside this file's sources.
- Cloudflare's alternative to Actions, Workers Builds, comments Preview URLs itself for GitHub and GitLab repositories ([Previews: examples](https://developers.cloudflare.com/workers/previews/examples/#workers-builds)). Its fork behavior was not researched here (see section 7).

**Production deploy.** Run on `push` to `main`, as in the example above. `wrangler deploy` is what promotes to production ([Wrangler `deploy`](https://developers.cloudflare.com/workers/wrangler/commands/workers/#deploy)). The Cloudflare example installs no dependencies and builds nothing, so the Haku workflow must run the `apps/www` build first.

---

## 7. What remains unverified

- DNS record type, proxy status and conflict handling (existing `A`/`AAAA`) when a Custom Domain is attached (question 2).
- The minimum token permission set for `wrangler deploy` with a Custom Domain, and for `wrangler preview` (question 5).
- Whether `wrangler preview` and `wrangler versions upload` work for an assets-only Worker that has never been deployed (question 4).
- Whether Version URLs get `X-Robots-Tag: noindex` automatically (question 3).
- Fork-safe previews: no Cloudflare guidance beyond the secrets note. Workers Builds' behavior for pull requests from forks was not researched.
- Whether the `apps/www` prerender build copies `public/_headers` into `dist/client`. This is Vite and TanStack Start behavior, not Cloudflare's, and was not tested.
- Asset count and file size limits ([platform limits](https://developers.cloudflare.com/workers/platform/limits/#static-assets)) and the version-skew guidance were linked but not read in full.
- Everything here reflects the documentation on 2026-12-15 and was not tested against a real account. Wrangler Previews are recent (Wrangler 4.135.0 or later), so commands and minimum versions may change.

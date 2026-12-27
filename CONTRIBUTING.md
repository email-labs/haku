# haku. / contributing

**How a change gets from a branch into `main`.**

---

## Purpose

This document holds the conventions for commits, branches and pull requests in Haku. The rules for the code itself are in the [coding standards](CODING_STANDARDS.md). Each convention below is checked by a local git hook and checked again in CI, so skipping the hook with `--no-verify` only moves the failure to the pull request.

## Setup

Run `bun install` once after cloning. It installs the development tools and, through the `prepare` script, the git hooks defined in [`lefthook.yml`](lefthook.yml).

Install Rust with rustup. In the repository root, run `rustup toolchain install` to install the toolchain, components and WebAssembly target specified in [`rust-toolchain.toml`](rust-toolchain.toml).

## Sign-off

Haku accepts contributions under the [Developer Certificate of Origin](https://developercertificate.org/), not a contributor license agreement ([ADR 0003](docs/adr/0003-agpl-with-apache-sdk.md)). Every commit carries a `Signed-off-by` line with the name and email of its author, which `git commit -s` adds. By signing off, you certify that you have the right to submit the change under the project's license. The sign-off is always made by the human responsible for the change, including when a tool or agent wrote it.

Enforced by: the commit-msg hook and the `conventions` workflow, which check every commit in a pull request.

## Commits

Every commit, including work-in-progress commits inside a pull request, follows [Conventional Commits](https://www.conventionalcommits.org/):

```text
<type>(<scope>): <subject>

<body: why the change is made, wrapped at 72 characters>

Signed-off-by: Name <email>
```

- **Type** is one of `feat`, `fix`, `docs`, `refactor`, `perf`, `test`, `build`, `ci`, `chore` or `revert`.
- **Scope** is optional. When used, it is one of the workspace names (`core`, `protocol`, `storage`, `delivery`, `jobs`, `contract`, `id`, `auth`, `edge`, `compute`, `worker`, `relay`, `api`, `console`, `cli`, `sdk`, `ui`, `www`, `deploy`) or `adr` or `research` for those docs. A change that spans several areas has no scope.
- **Subject** is in the imperative mood ("add", not "added"), starts in lowercase, has no full stop, and keeps the whole first line within 72 characters.
- **Body** explains why the change is made, not what the diff already shows. It can be left out for a trivial change.
- **Breaking changes** add `!` after the type or scope and a `BREAKING CHANGE:` footer saying what breaks and what to do instead. A change is breaking when it breaks the public API, the SDK, the CLI, a protocol behavior clients rely on, or data already stored.

```text
feat(edge): accept STARTTLS on the submission port

Mail clients refuse to send credentials over plain text, so submission
was unusable without it.

Signed-off-by: Name <email>
```

Enforced by: commitlint, configured in [`.commitlintrc.json`](.commitlintrc.json), in the commit-msg hook and the `conventions` workflow.

## Branches

Work happens on a branch named `<type>/<short-kebab-description>`, using the commit types, such as `feat/imap-idle` or `docs/coding-standards`. Nothing is committed to `main` directly.

Enforced by: the pre-commit hook, the `conventions` workflow and the [ruleset](https://github.com/email-labs/haku/rules/30623242) that protects `main` on GitHub. It refuses direct pushes, force pushes and deletion, for administrators too.

## Dependabot

Dependabot cannot follow these conventions, so the `conventions` workflow does not check the branch name, commit format or title of a pull request it opens. Its own commits need no human sign-off. A commit that a person adds to one of its pull requests does, and merge commits are still refused.

## Checks

CI runs on every pull request, and on `main` to fill the caches that pull requests start from. Besides the conventions in this document, it runs these checks as each workspace is added:

- `rustfmt`, Clippy, Cargo tests and native builds of Edge and Compute.
- The `wasm32-unknown-unknown` build of `crates/core`, `crates/protocol`, and `crates/id` without its default `generate` feature.
- oxfmt, oxlint, the TypeScript type check, unit tests and builds of every workspace in the root `package.json`, with [`deploy/ci/check-workspaces.sh`](deploy/ci/check-workspaces.sh). A new workspace needs `format:check`, `lint`, `typecheck` and `test` scripts.
- The management API's tests. Those in [`apps/api/tests/live`](apps/api/tests/live) need a running deployment with Compute: they skip locally without its settings, and fail in CI.
- The Drizzle migrations, with the Rust services' PostgreSQL queries checked against the migrated schema.
- Rust dependency licenses, advisories and bans with `cargo-deny`, including dependency bans specific to the portable crates.
- End-to-end tests against Docker Compose, with [`deploy/docker/test.sh`](deploy/docker/test.sh), [`deploy/docker/test-console.sh`](deploy/docker/test-console.sh) and [`deploy/docker/jmap-test-suite.sh`](deploy/docker/jmap-test-suite.sh).
- The agreement between CI and the repository, with [`deploy/ci/check-ci-invariants.py`](deploy/ci/check-ci-invariants.py): every crate, package, browser spec and Compose scenario is covered, the Dockerfiles copy every workspace they need, and each version and list matches the file that owns it. It runs locally in under a second, and its tests are in [`test_check_ci_invariants.py`](deploy/ci/test_check_ci_invariants.py).
- When a change touches Dockerfiles, manifests, lockfiles or Compose definitions, a build of the production images, checked with [`deploy/docker/smoke-images.sh`](deploy/docker/smoke-images.sh).

The workflows take each tool version from the file that owns it: Rust from [`rust-toolchain.toml`](rust-toolchain.toml), Bun from `packageManager` in the root [`package.json`](package.json), and the JMAP suite from [`jmap-test-suite.commit`](deploy/docker/jmap-test-suite.commit). They share their tool setup and caches through the actions in [`.github/actions`](.github/actions), whose cache keys come from [`deploy/ci/cache-key.sh`](deploy/ci/cache-key.sh). When a build starts to read a new file, add the file there.

A failing check blocks the merge. In the [CI workflow](.github/workflows/ci.yml), the `ci-ok` job passes only when every other job has, so it is the one check of that workflow to require. A new job there is added to the `needs` of `ci-ok`, or the invariant check fails. The rules behind the lints are in the [coding standards](CODING_STANDARDS.md).

The [CI workflow](.github/workflows/ci.yml) contains the commands to run the Rust checks locally, including the pinned `cargo-deny` installation command. [`deny.toml`](deny.toml) holds the workspace policy and [`deny-portable.toml`](deny-portable.toml) holds the portable dependency bans.

## Issues

Bugs, feature requests and specs are GitHub issues on `email-labs/haku`. Each triaged issue carries one category label and one state label, listed with their meanings in [triage labels](docs/agents/triage-labels.md). A pull request that resolves an issue links it with `Closes #<number>`.

## Pull requests

### What a pull request contains

- **One concern.** A pull request that does two unrelated things is two pull requests.
- **Its documentation**, updated as [Documentation](#documentation) describes.
- **A size someone can review in one sitting.** There is no line limit, but a change too large to hold in your head is split into pull requests that each leave `main` working.

Enforced by: review.

### Title and description

The title is a Conventional Commit subject, such as `fix(compute): keep UIDs increasing after expunge`, as the commit subjects are, so the pull request reads the same in the list as in the history. The description follows the [template](.github/pull_request_template.md): a Summary that shows the change in the smallest useful view, Evidence that it works, and its Merge Danger.

Enforced by: the `conventions` workflow for the title, and review for the description.

### Review and merging

- Every change reaches `main` through a pull request whose checks pass.
- While Haku has one maintainer, the maintainer may merge their own pull requests. Once there is a second, every pull request needs an approval from someone other than its author, and a `CODEOWNERS` file assigns reviewers.
- Pull requests are rebase-merged, the only merge method the repository allows, so each commit of the pull request lands on `main` as written and the history stays linear. Because those commits are the history:
  - a branch has no merge commits, so update it with `git rebase origin/main`, never `git merge`,
  - every commit is a Conventional Commit with its `Signed-off-by` line, as the commit checks require,
  - every commit leaves `main` working, so fixups are squashed away with an interactive rebase before the merge,
  - the commit body says why, where the subject does not.

Enforced by: the ruleset that protects `main`, which requires a pull request, rebase merging and passing `ci-ok` and `conventions` checks, and the `conventions` workflow for merge commits and each commit's format and sign-off.

## Documentation

Each document answers one question, and each fact lives in the one document that owns it. Other documents link to that fact instead of restating it.

| Document | Answers |
| --- | --- |
| [README](README.md) | What Haku is, and why |
| [AGENTS.md](AGENTS.md) | What an agent needs beyond this document |
| [CONTRIBUTING.md](CONTRIBUTING.md) | How a change gets into `main` |
| [Coding standards](CODING_STANDARDS.md), with [TypeScript](docs/typescript.md) and [Rust](docs/rust.md) | How code is written |
| [Glossary](GLOSSARY.md) | Which words to use |
| [Architecture](docs/architecture.md) | How Haku is shaped and how it behaves |
| [Stack](docs/stack.md) | Which technologies, and how settled each choice is |
| [Design](docs/design.md) | How Haku's interfaces look and read, and how to use `@haku/ui` |
| [ADRs](docs/adr/) | Why a hard-to-reverse decision was made |
| [Issues](https://github.com/email-labs/haku/issues) and [milestones](https://github.com/email-labs/haku/milestones) | What comes next, and every decision left for later |
| [Research](docs/research/) | Dated evidence behind a decision. The documents above override it |
| [Agent configuration](docs/agents/) | How the agent skills use the issue tracker and its labels |

A pull request updates the document that owns what it changes:

- A change to how Haku behaves, stores data or deploys updates the architecture.
- A hard-to-reverse decision, made or reversed, gets an ADR.
- A dependency added, replaced or changing status updates the stack.
- A new term used in code is added to the glossary.
- Work or a decision left for later gets an issue, in its milestone when it is planned or labelled `deferred` when it waits for a need. A pull request that settles one closes it (`Closes #n`) and records the outcome in the document that owns it.
- A new or renamed label updates the [triage labels](docs/agents/triage-labels.md) and the labels on GitHub together.

`docs/agents/` holds only the configuration the agent skills need: [issue-tracker.md](docs/agents/issue-tracker.md) and [triage-labels.md](docs/agents/triage-labels.md). Both started from the `setup-matt-pocock-skills` skill and are edited by hand since; running that skill again rewrites them and the `## Agent skills` section of AGENTS.md, so review its diff. Anything else about the project goes in the document above that owns it, not in `docs/agents/`.

Enforced by: review.

---

**haku.** · Open source. Isolated by design. On demand.

#!/usr/bin/env python3
"""Checks check-ci-invariants.py against this repository, and against copies of it that are each broken
in one way that would otherwise go unnoticed."""

import re
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from yaml_subset import UnsupportedYaml, parse_yaml

SCRIPT = Path(__file__).with_name("check-ci-invariants.py")
ROOT = SCRIPT.parents[2]
# What the check reads.
INPUTS = [
    ".github",
    "deploy",
    "Cargo.toml",
    "bun.lock",
    "compose.yaml",
    "package.json",
    "rust-toolchain.toml",
    "crates/*/Cargo.toml",
    "infra/*/Cargo.toml",
    "apps/*/package.json",
    "packages/*/package.json",
    "apps/api/drizzle",
    "apps/api/src/migrate.ts",
    "apps/console/e2e",
    "apps/console/playwright.config.ts",
]
CI = ".github/workflows/ci.yml"
IMAGES = ".github/workflows/images.yml"
API_DOCKERFILE = "deploy/docker/api.Dockerfile"
SERVICES_DOCKERFILE = "deploy/docker/services.Dockerfile"
PLAYWRIGHT = "apps/console/playwright.config.ts"
MIGRATIONS = "apps/api/drizzle"


def run(root):
    return subprocess.run([sys.executable, SCRIPT, root], capture_output=True, text=True, check=False)


class BrokenCopy(unittest.TestCase):
    """A copy of the repository for a test to break."""

    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        for source in (path for pattern in INPUTS for path in ROOT.glob(pattern)):
            target = self.root / source.relative_to(ROOT)
            target.parent.mkdir(parents=True, exist_ok=True)
            if source.is_dir():
                shutil.copytree(source, target, ignore=shutil.ignore_patterns("__pycache__"))
            else:
                shutil.copy2(source, target)

    def write(self, name, text):
        path = self.root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")

    def replace(self, name, pattern, replacement, count=1):
        """Replaces the first matches of a pattern, which must be there for the test to mean anything."""
        text, replaced = re.subn(pattern, replacement, (self.root / name).read_text(encoding="utf-8"), count=count)
        self.assertGreater(replaced, 0, f"{name} no longer has {pattern}")
        self.write(name, text)

    def assert_problems(self, *expected):
        """The check fails with one problem for each expected text, and no others."""
        result = run(self.root)
        self.assertEqual(result.returncode, 1, result.stdout + result.stderr)
        *found, total = result.stderr.splitlines()
        self.assertEqual(len(found), len(expected), result.stderr)
        for text in expected:
            self.assertTrue(any(text in problem for problem in found), f"{text!r} is not in:\n{result.stderr}")


class Repository(BrokenCopy):
    def test_this_repository_passes(self):
        result = run(ROOT)
        self.assertEqual((result.returncode, result.stderr), (0, ""))

    def test_an_unbroken_copy_passes(self):
        result = run(self.root)
        self.assertEqual((result.returncode, result.stderr), (0, ""))

    def test_a_file_it_cannot_read_fails(self):
        self.replace("deploy/docker/ci.compose.yaml", r"image: postgres", "image: &postgres postgres")
        self.assert_problems("check_ci_binaries could not finish: deploy/docker/ci.compose.yaml")


class CargoWorkspace(BrokenCopy):
    def test_crate_dropped_from_the_registry_job(self):
        self.replace(CI, r" -p haku-jobs", "")
        self.assert_problems("check-and-crates excludes the crate haku-jobs, but test-registry does not test it")

    def test_exclusion_of_a_crate_that_is_gone(self):
        self.replace(CI, r"--exclude haku-compute", "--exclude haku-gone --exclude haku-compute")
        self.assert_problems("names the crate haku-gone, which is not in the Cargo workspace")

    def test_crate_that_is_not_a_member(self):
        self.write("crates/orphan/Cargo.toml", '[package]\nname = "haku-orphan"\n')
        self.assert_problems("crates/orphan is not a member of the workspace")

    def test_crates_listed_instead_of_the_workspace(self):
        self.replace(CI, r"nextest run --locked --workspace", "nextest run --locked -p haku-core")
        result = run(self.root)
        self.assertIn("no job tests the crate haku-edge", result.stderr)
        self.assertNotIn("haku-core", result.stderr)

    def test_filter_that_leaves_out_tests(self):
        self.replace(CI, r"-p haku-worker\n", "-p haku-worker -E 'not test(slow)'\n")
        self.assert_problems("has arguments that may leave out tests: -E")

    def test_crate_without_doc_tests(self):
        self.replace(CI, r"--all-features --doc", "--all-features --doc --exclude haku-worker")
        self.assert_problems("no job runs the doc tests of the crate haku-worker")


class BunWorkspace(BrokenCopy):
    def test_package_outside_the_workspace(self):
        self.write("packages/orphan/package.json", '{"name": "@haku/orphan"}')
        self.assert_problems("packages/orphan is not in the workspaces of package.json")

    def test_workspace_the_script_does_not_find(self):
        self.replace("deploy/ci/check-workspaces.sh", r"\.workspaces\[\]", ".workspaces[1:][]")
        self.assert_problems("check-workspaces.sh --list lacks apps/api from package.json")

    def test_exception_for_a_package_that_is_gone(self):
        self.replace("deploy/ci/check-workspaces.sh", r'\["@haku/contract test"\]', '["@haku/gone test"]')
        self.assert_problems('"@haku/gone test" is for a package that is not in the workspace')

    def test_exceptions_that_no_longer_apply(self):
        self.replace("apps/api/package.json", r'"seed":', '"test": "bun test", "seed":')
        self.replace("apps/console/package.json", r'"test":', '"unit":')
        self.assert_problems('"@haku/api test" is stale', '"@haku/console test" is stale')

    def test_exception_for_a_job_that_no_longer_runs_the_tests(self):
        self.replace(CI, r"bun run --filter @haku/console test .*", "true")
        self.assert_problems("relies on the job `console-tests`")

    def test_script_that_no_job_runs(self):
        self.replace(CI, r"run: deploy/ci/check-workspaces\.sh", "run: 'true'")
        self.assert_problems("no job of .github/workflows/ci.yml runs deploy/ci/check-workspaces.sh")


class Playwright(BrokenCopy):
    def test_spec_ignored_by_the_console_project(self):
        self.replace(PLAYWRIGHT, r"testIgnore: Object\.values\(setupSpecs\)", "testIgnore: /palette|setup/")
        self.assert_problems('the project "console" can drop specs')

    def test_spec_disguised_as_a_setup_spec(self):
        self.replace(PLAYWRIGHT, r'\{ setup: "setup\.spec\.ts"', '{ palette: "palette.spec.ts", setup: "setup.spec.ts"')
        self.assert_problems("palette.spec.ts is a setup spec, so `console` leaves it out")

    def test_filter_on_every_project(self):
        self.replace(PLAYWRIGHT, r"forbidOnly: true", "forbidOnly: true, grepInvert: /slow/")
        self.assert_problems("grepInvert applies to every project")

    def test_project_that_ci_does_not_run(self):
        self.replace(PLAYWRIGHT, r"projects: \[", 'projects: [{ name: "phone" },')
        self.assert_problems("the projects must be")

    def test_tests_in_a_file_that_playwright_passes_over(self):
        self.write("apps/console/e2e/orphan.ts", 'test("runs", () => {});\n')
        self.assert_problems("apps/console/e2e/orphan.ts has tests, but Playwright only runs")

    def test_setup_spec_that_is_gone(self):
        (self.root / "apps/console/e2e/setup-fast.spec.ts").unlink()
        self.assert_problems("the setup spec setup-fast.spec.ts does not exist")

    def test_missing_shard(self):
        self.replace(CI, r"shard: \[setup, 1/3, 2/3, 3/3\]", "shard: [setup, 1/3, 3/3]")
        self.assert_problems("not `setup` and every shard from 1/N to N/N")

    def test_missing_setup_shard(self):
        self.replace(CI, r"shard: \[setup, ", "shard: [")
        self.assert_problems("not `setup` and every shard from 1/N to N/N")

    def test_setup_that_is_never_fast(self):
        self.replace(CI, r"HAKU_E2E_FAST_SETUP: .*", 'HAKU_E2E_FAST_SETUP: "0"')
        self.assert_problems("must set HAKU_E2E_FAST_SETUP")


class ComposeScenarios(BrokenCopy):
    def test_scenario_missing_from_the_matrix(self):
        self.write("deploy/docker/scenarios/05-new.sh", "#!/usr/bin/env bash\n")
        self.assert_problems("the `compose` matrix has the scenarios")

    def test_scenarios_in_another_order(self):
        self.replace(CI, r"scenario: 02-delivery-lifecycle", "scenario: moved")
        self.replace(CI, r"scenario: 03-outage-retries", "scenario: 02-delivery-lifecycle")
        self.replace(CI, r"scenario: moved", "scenario: 03-outage-retries")
        self.assert_problems("the `compose` matrix has the scenarios")

    def test_file_that_is_not_a_scenario(self):
        self.write("deploy/docker/scenarios/05-new.bash", "")
        self.assert_problems("test.sh --list lacks 05-new.bash")

    def test_unknown_scenario_for_the_release_images(self):
        self.replace(IMAGES, r"test\.sh 02-delivery-lifecycle", "test.sh 02-delivery")
        self.assert_problems("runs the scenario '02-delivery', which")


class Versions(BrokenCopy):
    def test_new_rust_that_the_dockerfile_does_not_have(self):
        self.replace("rust-toolchain.toml", r'channel = ".*"', 'channel = "1.999.0"')
        self.assert_problems(
            "services.Dockerfile:2: Rust",
            "services.Dockerfile:6: Rust",
            "no base image has the Rust 1.999.0",
        )

    def test_rust_version_in_ci(self):
        self.replace(".github/actions/setup-rust/action.yml", r'install "\$channel"', "install 1.90.0")
        self.replace(CI, r"(check-and-crates:\n.*\n    env:\n)", r"\1      RUSTUP_TOOLCHAIN: '1.90'\n")
        self.assert_problems("setup-rust/action.yml:", "RUSTUP_TOOLCHAIN: '1.90` repeats a Rust version")

    def test_new_bun_that_the_dockerfile_does_not_have(self):
        self.replace("package.json", r"bun@[\d.]+", "bun@9.9.9")
        self.assert_problems("api.Dockerfile:1: oven/bun:", "api.Dockerfile:20: oven/bun:")

    def test_bun_version_in_ci(self):
        self.replace(".github/actions/setup-bun/action.yml", r"bun-version-file: package\.json", "bun-version: latest")
        self.replace("deploy/docker/ci-seed.compose.yaml", r"haku-ci-bun", "oven/bun:slim")
        self.replace("deploy/ci/prepare-compose.sh", r"oven/bun:\S+", "oven/bun:1.2.3-slim")
        self.assert_problems("`bun-version: latest`", "`oven/bun:slim`", "`oven/bun:1.2.3-slim`")

    def test_jmap_commit_written_twice(self):
        commit = (self.root / "deploy/docker/jmap-test-suite.commit").read_text(encoding="utf-8").strip()
        self.replace("deploy/docker/jmap-test-suite.sh", r"\$\(<deploy/docker/jmap-test-suite\.commit\)", commit)
        self.replace(CI, r"key: jmap-test-suite-.*", f"key: jmap-test-suite-{commit[:7]}")
        self.assert_problems(
            "jmap-test-suite.sh:",
            "ci.yml:",
            "jmap-test-suite.sh does not read",
            "ci.yml does not read",
        )

    def test_actions_pinned_to_a_commit_are_not_the_jmap_suite(self):
        self.replace(CI, r"actions/checkout@v4", f"actions/checkout@{'a' * 40}", count=0)
        self.assertEqual(run(self.root).stderr, "")

    def test_unrelated_commit_sha_in_other_script_is_allowed(self):
        self.write("deploy/ci/other-helper.sh", f"#!/usr/bin/env bash\nOTHER_REV={'b' * 40}\n")
        self.assertEqual(run(self.root).stderr, "")


class Dockerfiles(BrokenCopy):
    def test_dependency_without_its_manifest(self):
        self.replace(API_DOCKERFILE, r"COPY packages/ui/package\.json .*\n", "")
        self.assert_problems("packages/ui/package.json is not copied for apps/console, before `bun install`")

    def test_dependency_without_its_source(self):
        self.replace(API_DOCKERFILE, r"COPY packages/ui packages/ui\n", "")
        self.assert_problems("packages/ui is not copied for apps/console")

    def test_transitive_dependency(self):
        dependencies = '"dependencies": { "@haku/new": "workspace:*",'
        self.replace("packages/id/package.json", r'"dependencies": \{', dependencies)
        self.replace("package.json", r'"packages/id"', '"packages/id", "packages/new"')
        self.write("packages/new/package.json", '{"name": "@haku/new"}')
        self.assert_problems(
            "packages/new is not copied for apps/api",
            "packages/new is not copied for apps/console",
            "packages/new/package.json is not copied for apps/api, before `bun install`",
            "packages/new/package.json is not copied for apps/console, before `bun install`",
        )

    def test_semver_workspace_dependency_is_detected(self):
        dependencies = '"dependencies": { "@haku/new": "^0.1.0",'
        self.replace("packages/id/package.json", r'"dependencies": \{', dependencies)
        self.replace("package.json", r'"packages/id"', '"packages/id", "packages/new"')
        self.write("packages/new/package.json", '{"name": "@haku/new", "version": "0.1.0"}')
        self.assert_problems(
            "packages/new is not copied for apps/api",
            "packages/new is not copied for apps/console",
            "packages/new/package.json is not copied for apps/api, before `bun install`",
            "packages/new/package.json is not copied for apps/console, before `bun install`",
        )

    def test_development_dependency_is_not_needed_in_production(self):
        dependencies = '"devDependencies": { "@haku/ui": "workspace:*",'
        self.replace("apps/api/package.json", r'"devDependencies": \{', dependencies)
        self.assertEqual(run(self.root).stderr, "")

    def test_manifest_copied_after_the_install(self):
        self.replace(API_DOCKERFILE, r"(COPY packages/id/package\.json .*\n)(RUN .*\n    .*\n)", r"\2\1")
        self.assert_problems("packages/id/package.json is not copied for apps/console, before `bun install`")

    def test_service_that_only_ci_builds(self):
        self.replace("deploy/ci/build-bins.sh", r"set -- haku-compute", "set -- haku-new haku-compute")
        result = run(self.root)
        self.assertIn("services.Dockerfile: `--bin` lacks haku-new", result.stderr)
        self.assertIn("services.Dockerfile has no stage `new`", result.stderr)
        self.assertIn("docker-bake.hcl: the group `runtime` lacks new", result.stderr)
        self.assertIn("ci.compose.yaml lacks haku-new", result.stderr)
        self.assertIn("restore-ci-bins/action.yml lacks haku-new", result.stderr)

    def test_service_missing_from_one_build_command(self):
        self.replace(SERVICES_DOCKERFILE, r" --bin haku-relay", "")
        self.assert_problems("`--bin` lacks haku-relay")

    def test_service_that_starts_another(self):
        self.replace("deploy/docker/docker-bake.hcl", r'target   = "worker"', 'target   = "relay"')
        self.replace("deploy/docker/ci.compose.yaml", r'(entrypoint: \["/usr/local/bin/)haku-edge', r"\1haku-relay")
        self.assert_problems("the target `worker` does not build", "the service `edge` does not start")


class Migrations(BrokenCopy):
    def migration(self, name):
        self.write(f"{MIGRATIONS}/{name}/migration.sql", "SELECT 1;\n")

    def test_directory_without_sql(self):
        self.write(f"{MIGRATIONS}/20300101000000_empty/snapshot.json", "{}")
        self.assert_problems("20300101000000_empty has no migration.sql")

    def test_names_without_a_valid_timestamp(self):
        self.migration("0001_first")
        self.migration("20301301000000_no-such-month")
        self.assert_problems("0001_first does not start", "20301301000000_no-such-month does not start")

    def test_two_migrations_at_once(self):
        self.migration("20300101000000_a")
        self.migration("20300101000000_b")
        self.assert_problems("20300101000000_b has the timestamp of 20300101000000_a")

    def test_sql_outside_a_directory(self):
        self.write(f"{MIGRATIONS}/20300101000000_loose.sql", "SELECT 1;\n")
        self.assert_problems("20300101000000_loose.sql is not a migration directory")

    def test_registry_job_with_its_own_list(self):
        self.replace(CI, r"apps/api/drizzle/\*/migration\.sql", "apps/api/drizzle/2026*/migration.sql")
        self.assert_problems("`test-registry` does not apply")


class MergeGate(BrokenCopy):
    def test_job_missing_from_the_gate(self):
        self.replace(CI, r"\n      - registry-e2e\n", "\n")
        self.assert_problems("the `needs` of ci-ok lacks registry-e2e")

    def test_new_job(self):
        job = "  new:\n    runs-on: ubuntu-24.04\n    steps:\n      - run: 'true'\n\n"
        self.replace(CI, r"\njobs:\n", f"\njobs:\n{job}")
        self.assert_problems("the `needs` of ci-ok lacks new")

    def test_gate_that_can_be_skipped_or_passed(self):
        self.replace(CI, r"    if: always\(\)\n", "")
        self.replace(CI, r"\n  console-tests:\n", "\n  console-tests:\n    continue-on-error: true\n")
        self.assert_problems("ci-ok needs `if: always()`", "`console-tests` has continue-on-error")


class YamlSubset(unittest.TestCase):
    def test_reads_what_workflows_use(self):
        text = """\
# A comment
on:
  push: # another
    branches: [main, "a, b"]
steps:
- uses: a/b@v1
- run: |
    # kept
    echo "a: b" # kept

      indented
  if: github.actor != 'x' # dropped
- name: 'it''s: quoted'
  description: >-
    one
    two
  empty:
- plain#value
"""
        self.assertEqual(
            parse_yaml(text),
            {
                "on": {"push": {"branches": ["main", "a, b"]}},
                "steps": [
                    {"uses": "a/b@v1"},
                    {"run": '# kept\necho "a: b" # kept\n\n  indented\n', "if": "github.actor != 'x'"},
                    {"name": "it's: quoted", "description": "one two", "empty": None},
                    "plain#value",
                ],
            },
        )

    def test_refuses_what_it_would_misread(self):
        texts = (
            "a: *b",
            "a: !reset null",
            "a: {b: c}",
            "a: [b,\n  c]",
            "a: b\n  c",
            'a: "b\n  c"',
            "a: 1\na: 2",
            "a:\n    b: 1\n  c: 2",
        )
        for text in texts:
            with self.subTest(text), self.assertRaises(UnsupportedYaml):
                parse_yaml(text)


if __name__ == "__main__":
    unittest.main()

#!/usr/bin/env python3
"""Checks that CI still covers every crate, package, browser spec and Compose scenario, and that the
workflows, Dockerfiles and scripts agree with the files that own each version and list.

    check-ci-invariants.py [repository]

It only reads files and lists scenarios and workspaces, so it takes well under a second. It needs
Python 3.11, Bash and jq. Each rule below is one `check_*` function that yields what is wrong.
"""

import argparse
import json
import posixpath
import re
import shlex
import subprocess
import sys
import tomllib
from collections.abc import Callable, Iterable, Iterator
from dataclasses import dataclass, field
from datetime import datetime
from functools import cached_property
from pathlib import Path

from yaml_subset import parse_yaml

CI = ".github/workflows/ci.yml"
IMAGES = ".github/workflows/images.yml"
API_DOCKERFILE = "deploy/docker/api.Dockerfile"
SERVICES_DOCKERFILE = "deploy/docker/services.Dockerfile"
BAKE = "deploy/docker/docker-bake.hcl"
CI_COMPOSE = "deploy/docker/ci.compose.yaml"
BUILD_BINS = "deploy/ci/build-bins.sh"
RESTORE_BINS = ".github/actions/restore-ci-bins/action.yml"
CHECK_WORKSPACES = "deploy/ci/check-workspaces.sh"
SCENARIOS = "deploy/docker/test.sh"
PLAYWRIGHT = "apps/console/playwright.config.ts"
JMAP_COMMIT = "deploy/docker/jmap-test-suite.commit"
JMAP_SCRIPT = "deploy/docker/jmap-test-suite.sh"
MIGRATIONS = "apps/api/drizzle"

# Where a tool version could be written a second time, besides the Dockerfiles.
VERSION_USERS = (
    ".github/workflows/*.yml",
    ".github/actions/*/action.yml",
    "deploy/ci/*.sh",
    "deploy/docker/**/*.sh",
    "deploy/docker/*.compose.yaml",
    "compose.yaml",
)


class Unreadable(ValueError):
    """A file no longer has the shape a check relies on, so the check cannot vouch for it."""


# Reading the repository


@dataclass(frozen=True)
class Repository:
    """The files the checks compare."""

    root: Path

    def read(self, name: str) -> str:
        return (self.root / name).read_text(encoding="utf-8")

    def yaml(self, name: str) -> dict:
        try:
            return parse_yaml(self.read(name))
        except ValueError as error:
            raise Unreadable(f"{name}: {error}") from error

    def glob(self, *patterns: str) -> list[str]:
        paths = {path for pattern in patterns for path in self.root.glob(pattern)}
        return sorted(path.relative_to(self.root).as_posix() for path in paths)

    def listed(self, script: str) -> list[str]:
        """What a script prints for `--list`."""
        command = [self.root / script, "--list"]
        result = subprocess.run(command, cwd=self.root, capture_output=True, text=True, check=False)
        if result.returncode != 0:
            raise Unreadable(f"{script} --list failed: {result.stderr.strip()}")
        return result.stdout.splitlines()

    @cached_property
    def jobs(self) -> dict[str, dict]:
        return self.yaml(CI)["jobs"]

    def job(self, name: str) -> dict:
        if name not in self.jobs:
            raise Unreadable(f"{CI} has no `{name}` job")
        return self.jobs[name]

    def matrix(self, name: str, *keys: str) -> dict:
        """The matrix of a job, which must have exactly these keys."""
        matrix = self.job(name).get("strategy", {}).get("matrix", {})
        if set(matrix) != set(keys):
            raise Unreadable(f"{CI}: the matrix of `{name}` must have exactly: {', '.join(keys)}")
        return matrix

    @cached_property
    def packages(self) -> dict[str, dict]:
        """The manifest of every Bun workspace of the root package.json, by directory."""
        patterns = json.loads(self.read("package.json"))["workspaces"]
        manifests = self.glob(*(f"{pattern}/package.json" for pattern in patterns))
        return {posixpath.dirname(name): json.loads(self.read(name)) for name in manifests}


def strip_comments(text: str) -> str:
    """Shell, YAML or Dockerfile text without its comments."""
    return re.sub(r"(?m)(^|\s)#.*$", r"\1", text)


def commands(job: dict) -> list[str]:
    """The command lines of a job's steps, each with its continuation lines joined to it."""
    scripts = [strip_comments(step.get("run") or "") for step in job.get("steps", [])]
    lines = "\n".join(scripts).replace("\\\n", " ").splitlines()
    return [line.strip() for line in lines if line.strip()]


def compare(where: str, found: set[str], expected: set[str], source: str) -> Iterator[str]:
    """What `where` lacks, or has beyond what `source` gives."""
    if missing := expected - found:
        yield f"{where} lacks {', '.join(sorted(missing))} from {source}"
    if extra := found - expected:
        yield f"{where} has {', '.join(sorted(extra))}, which {source} does not"


# Cargo workspace


def crate_names(repository: Repository) -> dict[str, str]:
    """The package name of every member of the Cargo workspace, by directory."""
    members = tomllib.loads(repository.read("Cargo.toml"))["workspace"]["members"]
    if missing := {member for member in members if not repository.glob(f"{member}/Cargo.toml")}:
        raise Unreadable(f"Cargo.toml has members without a manifest: {', '.join(sorted(missing))}")
    manifests = repository.glob(*(f"{member}/Cargo.toml" for member in members))
    return {posixpath.dirname(name): tomllib.loads(repository.read(name))["package"]["name"] for name in manifests}


def sibling_directories(repository: Repository, directories: Iterable[str], manifest: str) -> set[str]:
    """The directories with a manifest that lie next to the given ones."""
    parents = {posixpath.dirname(directory) for directory in directories}
    return {posixpath.dirname(name) for name in repository.glob(*(f"{parent}/*/{manifest}" for parent in parents))}


def cargo_arguments(line: str) -> argparse.Namespace:
    """The arguments of `cargo nextest run` or `cargo test`, refusing any that could leave out tests."""
    parser = argparse.ArgumentParser(allow_abbrev=False, add_help=False, exit_on_error=False)
    for flag in ("--locked", "--all-features", "--workspace", "--doc", "--no-fail-fast"):
        parser.add_argument(flag, action="store_true")
    parser.add_argument("--exclude", action="append", default=[])
    parser.add_argument("-p", "--package", action="append", default=[])
    words = shlex.split(line)
    known, unknown = parser.parse_known_args(words[3 if words[1] == "nextest" else 2 :])
    if unknown:
        raise Unreadable(f"{CI}: `{line}` has arguments that may leave out tests: {' '.join(unknown)}")
    return known


def cargo_runs(repository: Repository, job: str) -> list[argparse.Namespace]:
    lines = commands(repository.job(job))
    return [cargo_arguments(line) for line in lines if re.match(r"cargo (nextest run|test) ", line)]


def crates_run(runs: list[argparse.Namespace], members: set[str]) -> set[str]:
    covered: set[str] = set()
    for run in runs:
        covered |= members - set(run.exclude) if run.workspace else set(run.package)
    return covered


def check_cargo_workspace(repository: Repository) -> Iterator[str]:
    """Every crate's tests run, in `check-and-crates` or else in `test-registry`."""
    crates = crate_names(repository)
    members = set(crates.values())
    for directory in sorted(sibling_directories(repository, crates, "Cargo.toml") - set(crates)):
        yield f"{directory} is not a member of the workspace in Cargo.toml, so CI never builds it"

    default = cargo_runs(repository, "check-and-crates")
    registry = [run for run in cargo_runs(repository, "test-registry") if not run.doc]
    unit = [run for run in default if not run.doc]
    doc = [run for run in default if run.doc]

    excluded = {name for run in default for name in run.exclude}
    selected = {name for run in registry for name in run.package}
    for name in sorted((excluded | selected) - members):
        yield f"{CI} names the crate {name}, which is not in the Cargo workspace"
    for name in sorted((excluded & members) - crates_run(registry, members)):
        yield f"check-and-crates excludes the crate {name}, but test-registry does not test it"
    for name in sorted(members - excluded - crates_run(unit + registry, members)):
        yield f"no job tests the crate {name}"
    for name in sorted(members - crates_run(doc, members)):
        yield f"no job runs the doc tests of the crate {name}"


# Bun workspace


def check_bun_workspace(repository: Repository) -> Iterator[str]:
    """check-workspaces.sh finds every package, and its exceptions are about scripts that exist."""
    packages = repository.packages
    for directory in sorted(sibling_directories(repository, packages, "package.json") - set(packages)):
        yield f"{directory} is not in the workspaces of package.json, so CI never checks it"
    found = set(repository.listed(CHECK_WORKSPACES))
    yield from compare(f"{CHECK_WORKSPACES} --list", found, set(packages), "package.json")
    if not any(CHECK_WORKSPACES in commands(job) for job in repository.jobs.values()):
        yield f"no job of {CI} runs {CHECK_WORKSPACES} for every workspace"
    yield from check_workspace_exceptions(repository)


def check_workspace_exceptions(repository: Repository) -> Iterator[str]:
    scripts = {manifest["name"]: set(manifest.get("scripts", {})) for manifest in repository.packages.values()}
    text = strip_comments(repository.read(CHECK_WORKSPACES))
    may_lack = re.search(r"declare -A MAY_LACK=\((.*?)\n\)", text, re.DOTALL)
    if not may_lack:
        raise Unreadable(f"{CHECK_WORKSPACES} no longer declares MAY_LACK")
    for entry in re.finditer(r'\["(\S+) (\S+)"\]="([^"]*)"', text):
        package, script, reason = entry.groups()
        lacks = may_lack.start() < entry.start() < may_lack.end()
        where = f'{CHECK_WORKSPACES}: the exception "{package} {script}"'
        if package not in scripts:
            yield f"{where} is for a package that is not in the workspace"
        elif lacks and script in scripts[package]:
            yield f"{where} is stale, because the package has that script"
        elif not lacks and script not in scripts[package]:
            yield f"{where} is stale, because the package has no such script"
        # A reason that names a job relies on that job to run what is left out.
        job = re.search(r"the ([\w-]+) job", reason)
        if job and not any(package in line for line in commands(repository.jobs.get(job[1], {"steps": []}))):
            yield f"{where} relies on the job `{job[1]}`, which does not run anything of {package}"


# Playwright specs


def without_typescript_comments(text: str) -> str:
    strings = r'"(?:\\.|[^"\\])*"|\'(?:\\.|[^\'\\])*\'|`[^`]*`'
    return re.sub(rf"({strings})|//[^\n]*|/\*.*?\*/", lambda match: match[1] or "", text, flags=re.DOTALL)


def playwright_literal_elements(source: str) -> list[str]:
    """The comma-separated elements of the array or object literal at the start of `source`."""
    parts, depth, start = [], 0, 1
    for token in re.finditer(r'"(?:\\.|[^"\\])*"|\'(?:\\.|[^\'\\])*\'|`[^`]*`|[\[\](){},]', source):
        if token[0] in ("[", "(", "{"):
            depth += 1
        elif token[0] in ("]", ")", "}"):
            depth -= 1
        if (token[0] == "," and depth == 1) or depth == 0:
            parts.append(source[start : token.start()].strip())
            start = token.end()
        if depth == 0:
            return [part for part in parts if part]
    raise Unreadable(f"{PLAYWRIGHT}: unbalanced brackets")


def playwright_object_fields(source: str) -> dict[str, str]:
    """The keys of the object literal at the start of `source`, with the source of each value."""
    pair = re.compile(r"[\"']?([\w-]+)[\"']?\s*:\s*(.*)", re.DOTALL)
    pairs = [pair.fullmatch(element) for element in playwright_literal_elements(source)]
    if not all(pairs):
        raise Unreadable(f"{PLAYWRIGHT}: expected only `key: value` in {source[:60]!r}")
    return {match[1]: match[2] for match in pairs}


def playwright_after(text: str, start: str) -> str:
    """The text from the bracket that ends `start`."""
    position = text.find(start)
    if position < 0:
        raise Unreadable(f"{PLAYWRIGHT} no longer has `{start}`")
    return text[position + len(start) - 1 :]


def check_playwright_config(repository: Repository) -> Iterator[str]:
    """The `console` project runs every spec but the setup specs, which the setup project runs."""
    text = without_typescript_comments(repository.read(PLAYWRIGHT))
    config = playwright_object_fields(playwright_after(text, "defineConfig({"))
    if config.get("testDir") != '"./e2e"':
        yield f'{PLAYWRIGHT}: testDir must be "./e2e"'
    filters = {"testMatch", "testIgnore", "grep", "grepInvert"}
    for name in sorted(filters & set(config)):
        yield f"{PLAYWRIGHT}: {name} applies to every project, so it can drop specs"

    # The only filter each project may have, by the source of its name.
    allowed = {
        "setup": {"testMatch": "setupSpecs[setup]"},
        '"console"': {"testIgnore": "Object.values(setupSpecs)"},
    }
    projects = [
        playwright_object_fields(project) for project in playwright_literal_elements(config.get("projects", "[]"))
    ]
    names = [project.get("name", "") for project in projects]
    if sorted(names) != sorted(allowed):
        yield f"{PLAYWRIGHT}: the projects must be {' and '.join(allowed)}, the ones {CI} runs"
    for project in projects:
        found = {key: value for key, value in project.items() if key in filters}
        if project.get("name") in allowed and found != allowed[project["name"]]:
            yield f"{PLAYWRIGHT}: the project {project['name']} can drop specs, because its filters are {found}"

    setup_specs = {
        name: json.loads(spec)
        for name, spec in playwright_object_fields(playwright_after(text, "setupSpecs = {")).items()
    }
    choice = re.search(r"const setup = [^;]*\?([^;]*);", text)
    used = set(re.findall(r'"([\w-]+)"', choice[1])) if choice else set()
    for name, spec in setup_specs.items():
        if name not in used:
            yield f"{PLAYWRIGHT}: {spec} is a setup spec, so `console` leaves it out, but no setup project runs it"
        if not (repository.root / "apps/console/e2e" / spec).is_file():
            yield f"{PLAYWRIGHT}: the setup spec {spec} does not exist"


def check_playwright_files(repository: Repository) -> Iterator[str]:
    """Playwright finds a test only in a file named *.spec.ts or *.test.ts."""
    for name in repository.glob("apps/console/e2e/**/*.ts"):
        if not re.search(r"\.(spec|test)\.ts$", name) and re.search(r"(?m)^test(\.describe)?\(", repository.read(name)):
            yield f"{name} has tests, but Playwright only runs files named *.spec.ts"
    script = json.loads(repository.read("apps/console/package.json"))["scripts"].get("test:e2e")
    if script != "playwright test":
        yield f"apps/console/package.json: test:e2e must be `playwright test`, not `{script}`, to run every spec"


def check_playwright_shards(repository: Repository) -> Iterator[str]:
    """The `console` job runs the setup project and every shard of the console project."""
    shards = repository.matrix("console", "shard")["shard"]
    count = len(shards) - 1
    expected = ["setup", *(f"{index}/{count}" for index in range(1, count + 1))]
    if count < 1 or sorted(shards) != sorted(expected):
        yield f"{CI}: the shards of `console` are {shards}, not `setup` and every shard from 1/N to N/N"
    script = "deploy/docker/test-console.sh"
    steps = [step for step in repository.job("console")["steps"] if script in (step.get("run") or "")]
    if len(steps) != 1:
        raise Unreadable(f"{CI}: `console` must run {script} in one step")
    arguments = "matrix.shard == 'setup' && '--project=setup' || format('--project=console --shard={0}', matrix.shard)"
    if arguments not in steps[0]["run"]:
        yield f"{CI}: `console` must pass its shard to test-console.sh as `{arguments}`"
    # setup-fast.spec.ts runs only in the shards, and setup.spec.ts only in the setup job.
    if "matrix.shard == 'setup' && '0' || '1'" not in steps[0].get("env", {}).get("HAKU_E2E_FAST_SETUP", ""):
        yield f"{CI}: `console` must set HAKU_E2E_FAST_SETUP to 0 for `setup` and to 1 for the other shards"


# Compose scenarios


def check_compose_scenarios(repository: Repository) -> Iterator[str]:
    """The `compose` matrix is the scenario list, and images.yml runs one of them."""
    scenarios = repository.listed(SCENARIOS)
    files = {Path(name).name for name in repository.glob("deploy/docker/scenarios/*")}
    yield from compare(f"{SCENARIOS} --list", {f"{name}.sh" for name in scenarios}, files, "deploy/docker/scenarios")

    matrix = [entry.get("scenario") for entry in repository.matrix("compose", "include")["include"]]
    if matrix != scenarios:
        yield f"{CI}: the `compose` matrix has the scenarios {matrix}, but {SCENARIOS} --list has {scenarios}"
    if f"{SCENARIOS} ${{{{ matrix.scenario }}}}" not in commands(repository.job("compose")):
        yield f"{CI}: `compose` does not run {SCENARIOS} with the scenario of its matrix"

    lines = [line for job in repository.yaml(IMAGES)["jobs"].values() for line in commands(job)]
    used = [line.removeprefix(SCENARIOS).strip() for line in lines if line.startswith(SCENARIOS)]
    if not used:
        yield f"{IMAGES} runs no Compose scenario against the release images"
    for scenario in used:
        if scenario not in scenarios:
            yield f"{IMAGES} runs the scenario {scenario!r}, which {SCENARIOS} --list does not have"


# Versions


def lines_with(repository: Repository, names: list[str], pattern: str) -> Iterator[tuple[str, str]]:
    """The place and text of each match of a pattern outside comments."""
    for name in names:
        for number, line in enumerate(strip_comments(repository.read(name)).splitlines(), start=1):
            for match in re.finditer(pattern, line):
                yield f"{name}:{number}", match[0]


def check_rust_version(repository: Repository) -> Iterator[str]:
    """Rust's version comes from rust-toolchain.toml, which services.Dockerfile must repeat."""
    channel = tomllib.loads(repository.read("rust-toolchain.toml"))["toolchain"]["channel"]
    if not re.fullmatch(r"\d+\.\d+\.\d+", channel):
        yield f"rust-toolchain.toml: the channel {channel!r} is not a full version"
    # A version like 1.100.1 or 1.100, on a line about Rust.
    version = r"(?i)(?:rust|toolchain|cargo \+).*?(?<![\w.])1\.\d{2,}(?:\.\d+)?(?![\w.])"
    dockerfiles = repository.glob("deploy/docker/*.Dockerfile")
    for place, text in lines_with(repository, dockerfiles, version):
        found = re.search(r"[\d.]+$", text)[0]
        if found != channel:
            yield f"{place}: Rust {found} is not the {channel} of rust-toolchain.toml"
    bases = [stage.base for stage in dockerfile_stages(repository, SERVICES_DOCKERFILE) if "rust" in stage.base]
    if not any(re.search(rf"(?<![\d.]){re.escape(channel)}(?![\w.])", base) for base in bases):
        yield f"{SERVICES_DOCKERFILE}: no base image has the Rust {channel} of rust-toolchain.toml"
    for place, text in lines_with(repository, repository.glob(*VERSION_USERS), version):
        yield f"{place}: `{text}` repeats a Rust version, which belongs in rust-toolchain.toml"


def check_bun_version(repository: Repository) -> Iterator[str]:
    """Bun's version comes from packageManager, which api.Dockerfile must repeat."""
    manager = json.loads(repository.read("package.json"))["packageManager"]
    match = re.fullmatch(r"bun@(\d+\.\d+\.\d+)", manager)
    if not match:
        yield f"package.json: packageManager {manager!r} is not a full Bun version"
        return
    images = list(lines_with(repository, repository.glob("deploy/docker/*.Dockerfile"), r"oven/bun\S*"))
    if not any(place.startswith(API_DOCKERFILE) for place, _ in images):
        yield f"{API_DOCKERFILE} uses no oven/bun image"
    for place, image in images:
        if not re.fullmatch(rf"oven/bun:{re.escape(match[1])}(-[a-z][\w.-]*)?(@sha256:\w+)?", image):
            yield f"{place}: {image} is not the Bun {match[1]} of package.json"
    # An image, an action input, or a package, with a version or left to the latest one.
    pattern = r"(?i)oven/bun(?!:\$)\S*|bun[-_]version[\"']?\s*[:=].*|(?<!setup-)\bbun(?:@|-v)v?\d\S*"
    for place, text in lines_with(repository, repository.glob(*VERSION_USERS), pattern):
        yield f"{place}: `{text}` names a Bun version, which belongs in the packageManager of package.json"


def check_jmap_version(repository: Repository) -> Iterator[str]:
    """The JMAP suite's commit is written in one file."""
    commit = repository.read(JMAP_COMMIT).strip()
    if not re.fullmatch(r"[0-9a-f]{40}", commit):
        yield f"{JMAP_COMMIT} does not hold a full commit SHA"
        return
    # Reject the JMAP commit itself anywhere, any 40-char SHA on a line mentioning jmap, or any SHA in jmap-test-suite.sh.
    jmap_pattern = rf"(?i)jmap.*?(?<![\w@])[0-9a-f]{{40}}(?!\w)|(?<![\w@]){re.escape(commit[:7])}[0-9a-f]*(?!\w)"
    other_users = [name for name in repository.glob(*VERSION_USERS) if name != JMAP_SCRIPT]
    for place, text in lines_with(repository, other_users, jmap_pattern):
        yield f"{place}: `{text}` repeats the JMAP suite commit, which belongs in {JMAP_COMMIT}"
    script_pattern = rf"(?<![\w@])[0-9a-f]{{40}}(?!\w)|(?<![\w@]){re.escape(commit[:7])}[0-9a-f]*(?!\w)"
    for place, text in lines_with(repository, [JMAP_SCRIPT], script_pattern):
        yield f"{place}: `{text}` is a hardcoded commit in {JMAP_SCRIPT}, which belongs in {JMAP_COMMIT}"
    for name in (JMAP_SCRIPT, CI):
        if JMAP_COMMIT not in strip_comments(repository.read(name)):
            yield f"{name} does not read the JMAP suite's commit from {JMAP_COMMIT}"


# Dockerfiles


@dataclass(frozen=True)
class Stage:
    """One stage of a Dockerfile, with its instructions as keyword and arguments."""

    name: str
    base: str
    instructions: list[tuple[str, str]] = field(default_factory=list)

    @property
    def commands(self) -> list[str]:
        """What the stage runs while it is built."""
        return [arguments for keyword, arguments in self.instructions if keyword == "RUN"]

    def copies(self, repository: Repository, until_run: str | None = None) -> dict[str, str]:
        """Where the stage copies each path of the repository to, up to the RUN with this command."""
        copied, workdir = {}, "/"
        for keyword, arguments in self.instructions:
            if keyword == "RUN" and until_run and until_run in arguments:
                return copied
            if keyword == "WORKDIR":
                workdir = posixpath.join(workdir, arguments)
            if keyword != "COPY" or "--from=" in arguments:
                continue
            *sources, target = [word for word in arguments.split() if not word.startswith("--")]
            for source in map(posixpath.normpath, sources):
                into = target.endswith("/") and not (repository.root / source).is_dir()
                path = posixpath.join(workdir, target, posixpath.basename(source) if into else "")
                copied[source] = posixpath.normpath(path)
        if until_run:
            raise Unreadable(f"the Docker stage {self.name or self.base} never runs `{until_run}`")
        return copied


def dockerfile_stages(repository: Repository, name: str) -> list[Stage]:
    text = re.sub(r"(?m)^\s*#.*\n", "", repository.read(name)).replace("\\\n", " ")
    stages: list[Stage] = []
    for line in filter(None, map(str.strip, text.splitlines())):
        keyword, _, arguments = line.partition(" ")
        if keyword.upper() == "FROM":
            words = [word for word in arguments.split() if not word.startswith("--")]
            stages.append(Stage(name=words[2] if len(words) == 3 else "", base=words[0]))
        elif stages:
            stages[-1].instructions.append((keyword.upper(), arguments.strip()))
    return stages


def workspace_dependencies(repository: Repository, directory: str, production: bool) -> set[str]:
    """The directories of the workspaces that one needs, directly or through another."""
    directories = {manifest["name"]: path for path, manifest in repository.packages.items()}
    kinds = ["dependencies", "optionalDependencies", "peerDependencies"]
    if not production:
        kinds.append("devDependencies")
    found: set[str] = set()
    pending = [directory]
    while pending:
        manifest = repository.packages[pending.pop()]
        versions = {name: version for kind in kinds for name, version in manifest.get(kind, {}).items()}
        needed = {directories[name] for name in versions if name in directories}
        pending += needed - found
        found |= needed
    return found - {directory}


def check_api_dockerfile(repository: Repository) -> Iterator[str]:
    """The stages of the API and the Console copy every workspace that each depends on."""
    stages = dockerfile_stages(repository, API_DOCKERFILE)
    for app in ("apps/api", "apps/console"):
        building = [stage for stage in stages if app in stage.copies(repository)]
        if not building:
            yield f"{API_DOCKERFILE}: no stage copies {app}"
        for stage in building:
            installs = [text for text in stage.commands if "bun install" in text]
            production = any("--production" in text for text in installs)
            packages = {app} | workspace_dependencies(repository, app, production)
            manifests = {"package.json", "bun.lock"} | {f"{package}/package.json" for package in packages}
            installed = stage.copies(repository, until_run="bun install")
            yield from check_copies(installed, manifests, f"{app}, before `bun install`")
            yield from check_copies(stage.copies(repository), packages, app)


def check_copies(copied: dict[str, str], needed: set[str], purpose: str) -> Iterator[str]:
    for path in sorted(needed):
        # A copy of `packages` also holds `packages/id`.
        holders = [source for source in copied if path == source or path.startswith(f"{source}/")]
        if not holders:
            yield f"{API_DOCKERFILE}: {path} is not copied for {purpose}"
        for source in holders:
            if copied[source] != f"/app/{source}":
                yield f"{API_DOCKERFILE}: {source} is copied to {copied[source]}, not /app/{source}, for {purpose}"


# Service binaries


def built_programs(repository: Repository) -> set[str]:
    """What build-bins.sh builds without arguments."""
    programs = re.search(r"(?m)^\s*set -- (.+)$", repository.read(BUILD_BINS))
    if not programs:
        raise Unreadable(f"{BUILD_BINS} no longer has its default programs in a `set --` line")
    return set(programs[1].split())


def services_of(programs: set[str]) -> dict[str, str]:
    """The binary of each service, by the service's name."""
    return {program.removeprefix("haku-"): program for program in programs if program.startswith("haku-")}


def check_services_dockerfile(repository: Repository) -> Iterator[str]:
    """services.Dockerfile builds each service and has a stage that runs it."""
    programs = built_programs(repository)
    services = services_of(programs)
    binaries = set(services.values())
    stages = {stage.name: stage for stage in dockerfile_stages(repository, SERVICES_DOCKERFILE)}
    runs = [text for stage in stages.values() for text in stage.commands if "--bin " in text]
    if not runs:
        yield f"{SERVICES_DOCKERFILE} builds no service"
    for text in runs:
        built = set(re.findall(r"--bin ([\w-]+)", text))
        yield from compare(f"{SERVICES_DOCKERFILE}: `--bin`", built, binaries, BUILD_BINS)
    copied = set(re.findall(r'target/\$CARGO_PROFILE/([\w-]+)"', " ".join(runs)))
    yield from compare(f"{SERVICES_DOCKERFILE}: `cp`", copied, binaries, BUILD_BINS)

    for service, binary in sorted(services.items()):
        if service not in stages:
            yield f"{SERVICES_DOCKERFILE} has no stage `{service}` for {binary}"
            continue
        instructions = stages[service].instructions
        path = f"/usr/local/bin/{binary}"
        if ("COPY", f"--from=artifacts /out/{binary} {path}") not in instructions:
            yield f"{SERVICES_DOCKERFILE}: the stage `{service}` does not copy {binary} to {path}"
        if ("ENTRYPOINT", f'["{path}"]') not in instructions:
            yield f"{SERVICES_DOCKERFILE}: the stage `{service}` does not start {path}"


def bake_blocks(repository: Repository, kind: str) -> dict[str, str]:
    """The body of each `group` or `target` of docker-bake.hcl, by name."""
    return dict(re.findall(rf'(?ms)^{kind} "([\w-]+)" \{{\n(.*?)^\}}', repository.read(BAKE)))


def check_bake(repository: Repository) -> Iterator[str]:
    """docker-bake.hcl builds the image of the API and of each service."""
    services = set(services_of(built_programs(repository)))
    groups = {name: set(re.findall(r'"([\w-]+)"', body)) for name, body in bake_blocks(repository, "group").items()}
    images = {"runtime": services | {"api"}, "ci": services | {"api", "dkim-verifier"}}
    for group, expected in images.items():
        yield from compare(f"{BAKE}: the group `{group}`", groups.get(group, set()), expected, BUILD_BINS)

    targets = bake_blocks(repository, "target")
    stage = re.compile(r'(?m)^\s*target\s*=\s*"([^"]+)"')
    built = {name: match[1] for name, body in targets.items() if (match := stage.search(body))}
    for name in sorted(set().union(*groups.values()) - set(targets)):
        yield f"{BAKE}: a group has the target `{name}`, which does not exist"
    for service in sorted(services & set(targets)):
        if built.get(service) != service:
            yield f"{BAKE}: the target `{service}` does not build the stage `{service}`"
    stages = {stage.name for stage in dockerfile_stages(repository, SERVICES_DOCKERFILE)}
    for name in sorted(built):
        if built[name] not in stages:
            yield f"{BAKE}: the target `{name}` builds the stage `{built[name]}`, which {SERVICES_DOCKERFILE} lacks"


def check_ci_binaries(repository: Repository) -> Iterator[str]:
    """CI packs every program that build-bins.sh builds, and its Compose overlay runs each service."""
    programs = built_programs(repository)
    packed = re.search(r"printf 'target/ci/%s\\n' (.+)", repository.read(RESTORE_BINS))
    yield from compare(RESTORE_BINS, set(packed[1].split()) if packed else set(), programs, BUILD_BINS)

    overlay = repository.yaml(CI_COMPOSE)["services"]
    mounts = {name: set(service.get("volumes") or []) for name, service in overlay.items()}
    mounted = set(re.findall(r"\./target/ci/([\w-]+):", " ".join(set().union(*mounts.values()))))
    # The DKIM verifier runs outside Compose.
    yield from compare(CI_COMPOSE, mounted, programs - {"dkim-verifier"}, BUILD_BINS)
    for service, binary in sorted(services_of(programs).items()):
        path = f"/usr/local/bin/{binary}"
        if f"./target/ci/{binary}:{path}:ro" not in mounts.get(service, set()):
            yield f"{CI_COMPOSE}: the service `{service}` does not mount target/ci/{binary} at {path}"
        if overlay.get(service, {}).get("entrypoint") != [path]:
            yield f"{CI_COMPOSE}: the service `{service}` does not start {path}"


# Migrations


def migration_time(name: str) -> str | None:
    """The timestamp that starts a migration's name, when it is a real time."""
    match = re.fullmatch(r"(\d{14})_[a-z0-9_-]+", name)
    try:
        return datetime.strptime(match[1], "%Y%m%d%H%M%S").strftime("%Y%m%d%H%M%S") if match else None
    except ValueError:
        return None


def check_migrations(repository: Repository) -> Iterator[str]:
    """The migrator and the shell loop of `test-registry` apply the same migrations in the same order.

    Drizzle sorts the directories with `localeCompare` and silently passes over one without
    migration.sql, while the loop uses the shell's order. The two agree on names, whatever their
    locales, when each starts with its own 14-digit timestamp.
    """
    seen: dict[str, str] = {}
    entries = sorted(path for path in (repository.root / MIGRATIONS).iterdir() if not path.name.startswith("."))
    if not entries:
        yield f"{MIGRATIONS} has no migrations"
    for entry in entries:
        name = f"{MIGRATIONS}/{entry.name}"
        if not entry.is_dir():
            yield f"{name} is not a migration directory, so the migrator never applies it"
            continue
        if not (entry / "migration.sql").is_file():
            yield f"{name} has no migration.sql, so the migrator passes over it"
        timestamp = migration_time(entry.name)
        if timestamp is None:
            yield f"{name} does not start with a valid YYYYMMDDHHMMSS timestamp and an underscore"
        elif timestamp in seen:
            yield f"{name} has the timestamp of {seen[timestamp]}, so their order is undefined"
        else:
            seen[timestamp] = entry.name

    if f"for f in {MIGRATIONS}/*/migration.sql; do" not in commands(repository.job("test-registry")):
        yield f"{CI}: `test-registry` does not apply {MIGRATIONS}/*/migration.sql in order"
    if 'new URL("../drizzle/", import.meta.url)' not in repository.read("apps/api/src/migrate.ts"):
        yield f"apps/api/src/migrate.ts does not read its migrations from {MIGRATIONS}"


# Merge gate


def check_merge_gate(repository: Repository) -> Iterator[str]:
    """`ci-ok` waits for every other job, and cannot be skipped."""
    gate = repository.job("ci-ok")
    needs = gate.get("needs") or []
    yield from compare(f"{CI}: the `needs` of ci-ok", set(needs), set(repository.jobs) - {"ci-ok"}, "the list of jobs")
    if gate.get("if") != "always()":
        yield f"{CI}: ci-ok needs `if: always()`, because GitHub counts a skipped check as passed"
    for name, job in repository.jobs.items():
        if "continue-on-error" in job:
            yield f"{CI}: `{name}` has continue-on-error, so ci-ok passes when it fails"


CHECKS: tuple[Callable[[Repository], Iterator[str]], ...] = (
    check_cargo_workspace,
    check_bun_workspace,
    check_playwright_config,
    check_playwright_files,
    check_playwright_shards,
    check_compose_scenarios,
    check_rust_version,
    check_bun_version,
    check_jmap_version,
    check_api_dockerfile,
    check_services_dockerfile,
    check_bake,
    check_ci_binaries,
    check_migrations,
    check_merge_gate,
)


def problems(repository: Repository) -> Iterator[str]:
    for check in CHECKS:
        try:
            yield from check(repository)
        # One unreadable file must not hide what the other checks find.
        except (OSError, ValueError, KeyError) as error:
            reason = error if isinstance(error, Unreadable) else repr(error)
            yield f"{check.__name__} could not finish: {reason}"


def main() -> int:
    root = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).resolve().parents[2]
    found = list(problems(Repository(root.resolve())))
    for problem in found:
        print(problem, file=sys.stderr)
    if found:
        print(f"{len(found)} CI invariants are broken", file=sys.stderr)
        return 1
    print(f"All {len(CHECKS)} CI invariant checks passed")
    return 0


if __name__ == "__main__":
    sys.exit(main())

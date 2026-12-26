#!/usr/bin/env python3
"""Gives unchanged Rust sources the modification times that the restored target/ was built against.

Cargo compiles a crate again when a source is newer than its artifacts, and a CI checkout makes
every source new. This script keeps a manifest of each source's SHA-256 and modification time in
Cargo's home, which is cached together with target/. A source with the recorded hash gets its
recorded time back. Any other gets a time later than every artifact, so Cargo compiles it again.

A manifest says nothing about a target/ that was built after another run of this script, so each run
writes a new ID to both. Unless the two IDs match, every source counts as changed.

It is for CI checkouts only: a build after an edit that this script has not seen breaks the pairing
without changing the IDs.
"""

import hashlib
import json
import os
import subprocess
import sys
import time
import uuid
from pathlib import Path

CARGO_HOME = Path(os.environ.get("CARGO_HOME", Path.home() / ".cargo"))
MANIFEST = CARGO_HOME / "bin" / ".cargo-ci-hashes.json"
# Inputs of the whole workspace, next to its root manifest.
WORKSPACE_FILES = ["Cargo.toml", "Cargo.lock", "clippy.toml", "rust-toolchain.toml", ".cargo/config.toml"]
# rust-cache deletes every other file directly under target/ before it saves the cache. Text after
# the signature is free for comments (https://bford.info/cachedir/).
TAG_NAME = "CACHEDIR.TAG"
TAG_SIGNATURE = "Signature: 8a477f597d28d172789f06886806bc55"
TAG_ID_PREFIX = "# sync-cargo-mtimes: "


def workspace_metadata(directory: Path) -> dict:
    command = ["cargo", "metadata", "--no-deps", "--offline", "--format-version=1"]
    return json.loads(subprocess.run(command, cwd=directory, check=True, stdout=subprocess.PIPE).stdout)


def source_files(metadata: dict) -> list[Path]:
    root = Path(metadata["workspace_root"])
    target = Path(metadata["target_directory"])
    files = {root / name for name in WORKSPACE_FILES if (root / name).is_file()}
    for package in metadata["packages"]:
        for path in Path(package["manifest_path"]).parent.rglob("*"):
            if path.is_file() and target not in path.parents:
                files.add(path)
    return sorted(files)


def paired_sources(target: Path) -> dict:
    """The recorded sources, or none unless the manifest was written together with target/'s ID."""
    try:
        manifest = json.loads(MANIFEST.read_text(encoding="utf-8"))
        tag = (target / TAG_NAME).read_text(encoding="utf-8")
    except FileNotFoundError:
        print("sync-cargo-mtimes: no earlier build to match", flush=True)
        return {}
    except ValueError as error:
        print(f"sync-cargo-mtimes: unreadable manifest, so everything is rebuilt: {error}", flush=True)
        return {}
    if TAG_ID_PREFIX + str(manifest.get("id")) not in tag.splitlines():
        print("sync-cargo-mtimes: the manifest is not from this target/, so everything is rebuilt", flush=True)
        return {}
    return manifest["sources"]


def newest_mtime_ns(target: Path) -> int:
    newest = 0
    for directory, _, names in os.walk(target):
        for name in names:
            newest = max(newest, os.lstat(os.path.join(directory, name)).st_mtime_ns)
    return newest


def time_after_artifacts(target: Path) -> int:
    """The current time, once it is past every artifact: the runner that built them may run ahead."""
    newest = newest_mtime_ns(target)
    while (now := time.time_ns()) <= newest:
        time.sleep((newest - now) / 1e9 + 0.01)
    return now


def write_pair(target: Path, sources: dict) -> None:
    pair_id = uuid.uuid4().hex
    MANIFEST.parent.mkdir(parents=True, exist_ok=True)
    MANIFEST.write_text(json.dumps({"id": pair_id, "sources": sources}), encoding="utf-8")
    target.mkdir(parents=True, exist_ok=True)
    (target / TAG_NAME).write_text(f"{TAG_SIGNATURE}\n{TAG_ID_PREFIX}{pair_id}\n", encoding="utf-8")


def main() -> None:
    metadata = workspace_metadata(Path(sys.argv[1]) if len(sys.argv) > 1 else Path.cwd())
    root = Path(metadata["workspace_root"])
    target = Path(metadata["target_directory"])
    recorded = paired_sources(target)
    changed_at = time_after_artifacts(target)

    sources = {}
    unchanged = 0
    for path in source_files(metadata):
        name = os.path.relpath(path, root)
        digest = hashlib.sha256(path.read_bytes()).hexdigest()
        entry = recorded.get(name)
        if entry and entry["sha256"] == digest:
            unchanged += 1
        else:
            entry = {"sha256": digest, "mtime_ns": changed_at}
        os.utime(path, ns=(entry["mtime_ns"], entry["mtime_ns"]))
        sources[name] = entry

    write_pair(target, sources)
    print(f"sync-cargo-mtimes: {unchanged} unchanged, {len(sources) - unchanged} changed or new", flush=True)


if __name__ == "__main__":
    main()

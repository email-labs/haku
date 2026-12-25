#!/usr/bin/env python3
"""Synchronizes workspace Rust source mtimes against a SHA-256 manifest in target/.

GitHub Actions checkouts assign fresh timestamps to every file, which forces Cargo
to recompile cached workspace crates even when their bytes did not change. Restoring
the previously recorded mtime for byte-identical files yields instant Cargo cache hits,
while any modified or newly added file gets a timestamp strictly newer than every
cached artifact so Cargo always recompiles it and its dependents.
"""

import hashlib
import json
import os
import sys
import time
from pathlib import Path

ROOT = Path(sys.argv[1]) if len(sys.argv) > 1 else Path.cwd()
TARGET = ROOT / "target"
CARGO_HOME = Path(os.environ.get("CARGO_HOME", Path.home() / ".cargo"))
MANIFEST = CARGO_HOME / "bin" / ".cargo-ci-hashes.json"
STATIC_FILES = [
    "Cargo.toml",
    "Cargo.lock",
    "clippy.toml",
    "rust-toolchain.toml",
    "deploy/docker/healthcheck.rs",
]
SOURCE_DIRS = ["crates", "infra"]


def iter_tracked_files():
    for name in STATIC_FILES:
        path = ROOT / name
        if path.is_file():
            yield path
    for dirname in SOURCE_DIRS:
        base = ROOT / dirname
        if not base.is_dir():
            continue
        for path in sorted(base.rglob("*")):
            if path.is_file():
                yield path


def newest_artifact_mtime() -> float:
    newest = 0.0
    if not TARGET.is_dir():
        return newest
    for dirpath, _dirnames, filenames in os.walk(TARGET):
        for filename in filenames:
            if filename == MANIFEST.name:
                continue
            try:
                mtime = os.stat(os.path.join(dirpath, filename)).st_mtime
            except OSError:
                continue
            if mtime > newest:
                newest = mtime
    return newest


def main() -> None:
    prev = json.loads(MANIFEST.read_text(encoding="utf-8")) if MANIFEST.is_file() else {}
    now = time.time()
    newest = newest_artifact_mtime()
    # Guard against minor NTP clock skew between the runner that saved target/ and this one.
    changed_ts = now if now > newest else newest + 0.05
    if changed_ts > time.time():
        time.sleep(changed_ts - time.time() + 0.01)

    updated = {}
    restored = 0
    changed = 0
    for path in iter_tracked_files():
        rel = path.relative_to(ROOT).as_posix()
        digest = hashlib.sha256(path.read_bytes()).hexdigest()
        entry = prev.get(rel)
        if entry and entry.get("sha256") == digest and entry.get("mtime", 0.0) <= newest:
            ts = entry["mtime"]
            os.utime(path, (ts, ts))
            updated[rel] = entry
            restored += 1
        else:
            os.utime(path, (changed_ts, changed_ts))
            updated[rel] = {"sha256": digest, "mtime": changed_ts}
            changed += 1

    MANIFEST.parent.mkdir(parents=True, exist_ok=True)
    MANIFEST.write_text(json.dumps(updated), encoding="utf-8")
    print(f"sync-cargo-mtimes: {restored} unchanged, {changed} changed/new", flush=True)


if __name__ == "__main__":
    main()

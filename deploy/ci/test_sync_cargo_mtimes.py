#!/usr/bin/env python3
"""Checks sync-cargo-mtimes.py with a small workspace that real Cargo builds as CI would."""

import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path

SCRIPT = Path(__file__).with_name("sync-cargo-mtimes.py")
RUNNER_ENVIRONMENT = {name: value for name, value in os.environ.items() if name != "CARGO_TARGET_DIR"}


class SyncCargoMtimes(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.base = Path(directory.name).resolve()
        self.workspace = self.base / "workspace"
        self.cargo_home = self.base / "cargo-home"
        # `leaf` is outside crates/ and infra/, as a member added later may be.
        self.write("Cargo.toml", '[workspace]\nresolver = "3"\nmembers = ["crates/top", "tools/leaf"]\n')
        self.write("crates/top/Cargo.toml", self.package("top") + '[dependencies]\nleaf = { path = "../../tools/leaf" }\n')
        self.write("crates/top/src/main.rs", 'fn main() { print!("{}", leaf::value()); }\n')
        self.write("tools/leaf/Cargo.toml", self.package("leaf"))
        self.write("tools/leaf/src/lib.rs", 'pub fn value() -> &\'static str { include_str!("../value.txt") }\n')
        self.write("tools/leaf/value.txt", "one")
        self.cargo("generate-lockfile", "--offline")

    @staticmethod
    def package(name):
        return f'[package]\nname = "{name}"\nversion = "0.0.0"\nedition = "2024"\n'

    def write(self, name, text):
        path = self.workspace / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")

    def cargo(self, *arguments):
        return subprocess.run(
            ["cargo", *arguments], cwd=self.workspace, env=RUNNER_ENVIRONMENT, check=True, capture_output=True, text=True,
        )

    def sync(self):
        # Only the script gets this Cargo home: rustup's cargo would look for its toolchains there.
        environment = {**RUNNER_ENVIRONMENT, "CARGO_HOME": str(self.cargo_home), "RUSTUP_HOME": self.rustup_home()}
        subprocess.run([sys.executable, SCRIPT, self.workspace], env=environment, check=True, capture_output=True)

    @staticmethod
    def rustup_home():
        return os.environ.get("RUSTUP_HOME", str(Path.home() / ".rustup"))

    def check_out(self):
        """Makes every source new, as a checkout does, without touching target/."""
        time.sleep(0.01)
        for path in self.workspace.rglob("*"):
            if path.is_file() and self.workspace / "target" not in path.parents:
                os.utime(path)

    def build(self):
        """Builds, and returns the crates Cargo compiled and what the program prints."""
        messages = self.cargo("build", "--offline", "--message-format=json").stdout.splitlines()
        artifacts = [json.loads(line) for line in messages]
        compiled = {
            artifact["target"]["name"]
            for artifact in artifacts
            if artifact["reason"] == "compiler-artifact" and not artifact["fresh"]
        }
        output = subprocess.run([self.workspace / "target/debug/top"], check=True, capture_output=True, text=True)
        return compiled, output.stdout

    def sync_and_build(self):
        self.check_out()
        self.sync()
        return self.build()

    def test_compiles_only_what_changed(self):
        self.assertEqual(self.sync_and_build(), ({"top", "leaf"}, "one"))
        self.assertEqual(self.sync_and_build(), (set(), "one"))
        self.write("crates/top/src/main.rs", 'fn main() { print!("top {}", leaf::value()); }\n')
        self.assertEqual(self.sync_and_build(), ({"top"}, "top one"))
        self.write("tools/leaf/value.txt", "two")
        self.assertEqual(self.sync_and_build(), ({"top", "leaf"}, "top two"))

    def test_compiles_everything_when_target_is_from_a_later_run(self):
        self.sync_and_build()
        earlier = self.base / "earlier-cargo-home"
        shutil.copytree(self.cargo_home, earlier)
        self.write("tools/leaf/value.txt", "two")
        self.sync_and_build()

        # The source is back at what the earlier manifest records, but target/ holds "two".
        self.write("tools/leaf/value.txt", "one")
        shutil.rmtree(self.cargo_home)
        earlier.rename(self.cargo_home)
        self.assertEqual(self.sync_and_build(), ({"top", "leaf"}, "one"))

    def test_compiles_everything_without_a_usable_manifest(self):
        manifest = self.cargo_home / "bin/.cargo-ci-hashes.json"
        self.sync_and_build()
        manifest.write_text("{", encoding="utf-8")
        self.assertEqual(self.sync_and_build(), ({"top", "leaf"}, "one"))
        manifest.unlink()
        self.assertEqual(self.sync_and_build(), ({"top", "leaf"}, "one"))

    def test_compiles_a_change_older_than_artifacts_from_a_fast_clock(self):
        self.sync_and_build()
        ahead = time.time() + 1
        for path in (self.workspace / "target").rglob("*"):
            os.utime(path, (ahead, ahead))
        self.write("tools/leaf/value.txt", "two")
        self.assertEqual(self.sync_and_build(), ({"top", "leaf"}, "two"))


if __name__ == "__main__":
    unittest.main()

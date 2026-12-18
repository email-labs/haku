//! Writes the TypeScript ID types of `@haku/id` from the Rust registry.
//!
//! Run `cargo run -p haku-id --bin generate` after changing the registry. The test below fails
//! while the committed file differs from what this writes.

use std::{fmt::Write as _, io::Write as _, path::PathBuf, process::ExitCode};

use haku_id::REGISTRY;

/// The generated file, relative to this crate.
const OUTPUT: &str = "../../packages/id/src/ids.ts";

fn output_path() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join(OUTPUT)
}

/// The TypeScript module for the registry.
fn render() -> String {
    let mut out = String::from(
        "// Generated from crates/id/src/lib.rs by `cargo run -p haku-id --bin generate`. Do not edit.\n\n\
         import { defineId, type IdOf } from \"./typeid\";\n",
    );
    for id in REGISTRY {
        let doc = id.doc.lines().map(str::trim).collect::<Vec<_>>().join(" ");
        let name = id.name;
        let prefix = id.prefix;
        writeln!(out, "\n/** {doc} */").expect("writing to a String cannot fail");
        writeln!(
            out,
            "export const {name} = defineId(\"{prefix}\", \"{name}\");"
        )
        .expect("writing to a String cannot fail");
        writeln!(out, "/** {doc} */").expect("writing to a String cannot fail");
        writeln!(out, "export type {name} = IdOf<typeof {name}>;")
            .expect("writing to a String cannot fail");
    }
    out
}

fn main() -> ExitCode {
    let path = output_path();
    match std::fs::write(&path, render()) {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            // Standard error is the only place to report this; if it is gone, so is the reader.
            writeln!(
                std::io::stderr(),
                "cannot write {}: {error}",
                path.display()
            )
            .unwrap_or(());
            ExitCode::FAILURE
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn committed_typescript_matches_the_registry() {
        let committed =
            std::fs::read_to_string(output_path()).expect("packages/id/src/ids.ts exists");
        assert!(
            committed == render(),
            "packages/id/src/ids.ts is stale: run `cargo run -p haku-id --bin generate`"
        );
    }
}

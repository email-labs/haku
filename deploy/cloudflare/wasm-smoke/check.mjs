import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";

const artifact = new URL(
  "../../../target/wasm32-unknown-unknown/debug/examples/wasm_smoke.wasm",
  import.meta.url,
);
const module = await WebAssembly.compile(await readFile(artifact));
const instance = new WebAssembly.Instance(module);
assert.equal(instance.exports.main(0, 0), 0);

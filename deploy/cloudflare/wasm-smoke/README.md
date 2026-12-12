# Mail engine WebAssembly smoke test

The test exercises JMAP `Email/get` message parsing and subject normalization using the same Rust artifact in a JavaScript WebAssembly runtime and in Cloudflare's local Workers runtime. It uses synthetic mail and needs no service bindings or Cloudflare credentials for local execution. See [#102](https://github.com/hotkeyemail/haku/issues/102) for hosted Workers validation.

From the repository root, using Cargo's default target directory:

```sh
cargo rustc --locked -p haku-protocol --example wasm_smoke --target wasm32-unknown-unknown -- -C link-arg=--export=main
node deploy/cloudflare/wasm-smoke/check.mjs
npx --yes --package=wrangler@4.173.1 wrangler dev --config deploy/cloudflare/wasm-smoke/wrangler.toml
```

In another terminal, run `curl --fail http://localhost:8787/`. It should return `JMAP WebAssembly smoke test passed`.

The same worker and fixture also passed on hosted Cloudflare Workers in a disposable preview. For that run, the Rust example was built with `--release` and `-C strip=symbols`, and the Worker imported that artifact from the temporary deployment directory.

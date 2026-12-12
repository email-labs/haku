import module from "../../../target/wasm32-unknown-unknown/debug/examples/wasm_smoke.wasm";

export default {
  fetch() {
    const instance = new WebAssembly.Instance(module);
    const status = instance.exports.main(0, 0);
    return status === 0
      ? new Response("JMAP WebAssembly smoke test passed")
      : new Response("JMAP WebAssembly smoke test failed", { status: 500 });
  },
};

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { thirdPartyNotices } from "../src/vite/third-party-notices";

const notice = readFileSync(join(import.meta.dirname, "../THIRD_PARTY_NOTICES.md"), "utf8");

// A shipped web build carries the notice, so a copy of it lands in the client output.
describe("third-party notices plugin", () => {
  it("emits the notice file with the exact text of THIRD_PARTY_NOTICES.md into the client build", () => {
    const plugin = thirdPartyNotices();
    const emitFile = vi.fn();
    const applies = plugin.applyToEnvironment?.({ name: "client" } as never);
    expect(applies).toBe(true);

    (plugin.generateBundle as () => void).call({ emitFile } as never);

    expect(emitFile).toHaveBeenCalledWith({
      type: "asset",
      fileName: "THIRD_PARTY_NOTICES.md",
      source: notice,
    });
  });

  it("does not add a copy to the server bundle", () => {
    const plugin = thirdPartyNotices();
    expect(plugin.applyToEnvironment?.({ name: "ssr" } as never)).toBe(false);
  });
});

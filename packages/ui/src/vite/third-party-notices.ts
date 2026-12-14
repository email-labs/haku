import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Plugin } from "vite";

/** The file name the notice is published under in a web app's static build. */
export const thirdPartyNoticesFileName = "THIRD_PARTY_NOTICES.md";

const noticePath = join(import.meta.dirname, "../../THIRD_PARTY_NOTICES.md");

/**
 * Emits `THIRD_PARTY_NOTICES.md` into the root of a web app's client build, so a shipped build
 * carries the licence text of the third-party code it contains. Add it to every app that ships
 * `@haku/ui` code derived from another project. The server bundle does not get a copy.
 */
export function thirdPartyNotices(): Plugin {
  return {
    name: "haku:third-party-notices",
    applyToEnvironment: (environment) => environment.name === "client",
    generateBundle() {
      this.emitFile({
        type: "asset",
        fileName: thirdPartyNoticesFileName,
        source: readFileSync(noticePath, "utf8"),
      });
    },
  };
}

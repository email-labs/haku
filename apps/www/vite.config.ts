import mdx from "@mdx-js/rollup";
import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
// Relative, not `@haku/ui/...`: Vite leaves bare workspace imports to Node, which cannot load .ts.
import { thirdPartyNotices } from "../../packages/ui/src/vite/third-party-notices";

// The site is prerendered to static HTML in dist/client, so it can be hosted anywhere later.
// The client build carries the third-party notices for the dithercn-derived code it ships.
export default defineConfig({
  plugins: [
    mdx(),
    tailwindcss(),
    tanstackStart({
      prerender: { enabled: true, crawlLinks: true, failOnError: true },
    }),
    react(),
    thirdPartyNotices(),
  ],
});

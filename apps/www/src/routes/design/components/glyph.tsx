import { createFileRoute } from "@tanstack/react-router";

import { mdxComponents } from "../../../design/mdx-components";
import GlyphPage from "../../../content/design/components/glyph.mdx";

export const Route = createFileRoute("/design/components/glyph")({
  component: GlyphRoute,
});

function GlyphRoute() {
  return <GlyphPage components={mdxComponents} />;
}

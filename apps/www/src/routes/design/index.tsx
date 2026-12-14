import { createFileRoute } from "@tanstack/react-router";

import { mdxComponents } from "../../design/mdx-components";
import Introduction from "../../content/design/introduction.mdx";

export const Route = createFileRoute("/design/")({
  component: DesignIntroduction,
});

function DesignIntroduction() {
  return <Introduction components={mdxComponents} />;
}

import { createFileRoute } from "@tanstack/react-router";
import { buttonVariants } from "@haku/ui/components/button";
import { Text } from "@haku/ui/components/text";
import { cn } from "@haku/ui/lib/utils";

import { AsciiBackground } from "@haku/ui/lib/ascii/background";
import { SpinningEnvelope } from "@haku/ui/lib/ascii/envelope";

export const Route = createFileRoute("/")({
  component: Home,
});

/** Each part of the page fades and rises into place. The delays that follow stagger them. */
const enter = "animate-in fade-in slide-in-from-bottom-4 fill-mode-both duration-700 ease-out";

/**
 * One callout, centred in the viewport, and the link at the bottom. The link row is as tall as
 * the header above, so the space between them centres on the viewport, not just on `main`.
 * `isolate` keeps the background behind the content and in front of the page. `overflow-clip`
 * stops the parts that start low, as they enter, from raising a scrollbar.
 */
function Home() {
  return (
    <main className="relative isolate flex min-h-under-header flex-col items-center overflow-clip">
      <AsciiBackground />
      <div className="flex flex-1 flex-col items-center justify-center gap-4 px-4 text-center">
        <div className={cn("flex w-full justify-center", enter)}>
          <SpinningEnvelope />
        </div>
        <Text variant="heading" level={1} className={cn("max-w-xl text-balance delay-150", enter)}>
          The serverless email platform.
        </Text>
        <Text
          variant="heading"
          level={2}
          size="sm"
          tone="muted"
          className={cn("text-balance delay-300", enter)}
        >
          Open source. Isolated by design. On demand.
        </Text>
      </div>
      <nav
        aria-label="Haku links"
        className={cn("flex h-14 items-center justify-center delay-500", enter)}
      >
        <a
          className={buttonVariants({ variant: "link" })}
          href="https://github.com/email-labs/haku"
        >
          GitHub
        </a>
      </nav>
    </main>
  );
}

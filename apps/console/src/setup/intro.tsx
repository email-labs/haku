import { Text } from "@haku/ui/components/text";
import { SpinningEnvelope } from "@haku/ui/lib/ascii/envelope";
import { cn } from "cn";
import { useEffect, useState } from "react";

import { Backdrop } from "./backdrop";
import { useShortcuts } from "./shortcuts";

/** How long the welcome stays, and then how long it takes to fade out. */
const stayMs = 2200;
const leaveMs = 400;

/**
 * Welcomes a new Administrator before the first step. A click, Enter or Esc skips it. Do not show
 * it to someone who prefers reduced motion.
 */
export function Intro({ onDone }: { onDone: () => void }) {
  const [leaving, setLeaving] = useState(false);
  useEffect(() => {
    const timer = setTimeout(leaving ? onDone : () => setLeaving(true), leaving ? leaveMs : stayMs);
    return () => clearTimeout(timer);
  }, [leaving, onDone]);
  useShortcuts({ onEnter: onDone, onEscape: onDone });

  return (
    <Backdrop>
      <div
        className={cn(
          "flex w-full flex-col items-center gap-4 text-center",
          leaving && "animate-out fade-out fill-mode-forwards duration-400 ease-in",
        )}
      >
        <div className="flex w-full animate-in justify-center fade-in fill-mode-both duration-600 ease-out">
          <SpinningEnvelope />
        </div>
        <Text
          variant="heading"
          level={1}
          className="animate-in fade-in slide-in-from-bottom-4 fill-mode-both delay-700 duration-700 ease-out"
        >
          Welcome to Haku.
        </Text>
      </div>
      <button
        type="button"
        aria-label="Skip the intro"
        onClick={onDone}
        className="fixed inset-0 cursor-pointer outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring focus-visible:outline-solid"
      />
    </Backdrop>
  );
}

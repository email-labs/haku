import { Glyph, type GlyphName } from "@haku/ui/components/glyph";
import { Text } from "@haku/ui/components/text";
import type { ReactNode, Ref, SubmitEvent } from "react";

import { stepLabels } from "./steps";

/** One step of setup: its heading, its content and its buttons, one of which submits it. */
export function StepForm({
  ref,
  index,
  icon,
  title,
  note,
  progress = `Step ${index + 1} of ${stepLabels.length}: ${stepLabels[index]}`,
  onSubmit,
  buttons,
  children,
}: {
  readonly ref: Ref<HTMLFormElement>;
  readonly index: number;
  readonly icon: GlyphName;
  readonly title: string;
  readonly note: string;
  /** Announced to screen readers when it changes. By default it names the step. */
  readonly progress?: string | undefined;
  readonly onSubmit: () => void;
  readonly buttons: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <form
      ref={ref}
      noValidate
      aria-label={title}
      className="flex min-w-0 flex-col justify-between gap-6 p-4 md:min-h-108 md:p-6"
      onSubmit={(event: SubmitEvent) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      <output className="sr-only">{progress}</output>
      <div
        key={index}
        className="flex flex-col gap-6 motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-2"
      >
        <header className="flex flex-col gap-2">
          <Text
            variant="heading"
            level={1}
            size="sm"
            tabIndex={-1}
            className="flex items-center gap-3 self-start"
          >
            <Glyph name={icon} />
            {title}
          </Text>
          <Text variant="muted" size="xs">
            {note}
          </Text>
        </header>
        {children}
      </div>
      <footer className="flex flex-wrap items-center gap-2">{buttons}</footer>
    </form>
  );
}

import { Logo } from "@haku/ui/components/logo";
import { Step, Steps } from "@haku/ui/components/steps";
import { Text } from "@haku/ui/components/text";

import { stepLabels } from "./steps";

/** Setup's progress beside the current step. `summaries` holds a line for each step that is done. */
export function Rail({
  index,
  summaries,
}: {
  readonly index: number;
  readonly summaries: readonly (string | undefined)[];
}) {
  return (
    <aside
      aria-label="Progress"
      className="flex flex-col gap-4 border-b bg-card p-4 md:gap-6 md:border-r md:border-b-0 md:p-6"
    >
      <div className="flex items-center gap-2">
        <Logo className="size-4" />
        <Text variant="title" size="xs">
          HAKU.
        </Text>
        {/* A phone has no room for the list of steps. The form announces the same. */}
        <Text variant="caption" aria-hidden className="ml-auto md:hidden">
          Step {index + 1} of {stepLabels.length}
        </Text>
      </div>
      <Steps current={index} orientation="vertical" className="max-md:hidden">
        {stepLabels.map((label, position) => (
          <Step
            key={label}
            label={label}
            description={
              position < index && <span className="block break-words">{summaries[position]}</span>
            }
          />
        ))}
      </Steps>
    </aside>
  );
}

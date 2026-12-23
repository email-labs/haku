/** How much storage is used, in words and as a bar. */
import { ProgressBar } from "@haku/ui/components/progress-bar";
import { Text } from "@haku/ui/components/text";

import { gigabytesText, shareOf } from "../gigabytes";

/** How full storage may be before its bar warns. */
const nearlyFull = 0.9;

/** The storage that is used against its limit, both in bytes. Without a limit, it is `null`. */
export function StorageUse({
  usageBytes,
  limitBytes,
}: {
  readonly usageBytes: string;
  readonly limitBytes: string | null;
}) {
  const used = gigabytesText(usageBytes);
  if (limitBytes === null) {
    return (
      <Text variant="caption" numeric>
        {used}, no limit
      </Text>
    );
  }
  const share = shareOf(usageBytes, limitBytes);
  return (
    <div className="flex flex-col gap-1">
      <Text variant="caption" numeric>
        {used} of {gigabytesText(limitBytes)}
      </Text>
      {/* The line above says the same. */}
      <ProgressBar
        aria-hidden
        label="Storage"
        hideLabel
        value={share * 100}
        color={share >= nearlyFull ? "var(--warning)" : "ink"}
      />
    </div>
  );
}

/** What a page shows while it has nothing in it. */
import { Empty, EmptyContent, EmptyDescription, EmptyHeader } from "@haku/ui/components/empty";
import { Text } from "@haku/ui/components/text";
import { AsciiBackground } from "@haku/ui/lib/ascii/background";
import type { ReactNode } from "react";

/** Says over the ASCII field what is missing, with the one action that changes it. */
export function EmptyPage({
  title,
  description,
  action,
}: {
  readonly title: string;
  readonly description: string;
  readonly action: ReactNode;
}) {
  return (
    <Empty className="relative isolate min-h-72 border border-solid">
      <AsciiBackground />
      <EmptyHeader>
        <Text variant="heading" level={2}>
          {title}
        </Text>
        <EmptyDescription>{description}</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>{action}</EmptyContent>
    </Empty>
  );
}

// PROTOTYPE (#273): the empty state of a page about mail. Throwaway; never merge to main.
import { Button } from "@haku/ui/components/button";
import {
  Empty,
  EmptyArt,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@haku/ui/components/empty";
import { Glyph } from "@haku/ui/components/glyph";

export function NoDomains({ reason, onAddDomain }: { reason: string; onAddDomain: () => void }) {
  return (
    <Empty className="border border-dashed border-border p-10">
      <EmptyArt variant="domains" />
      <EmptyHeader>
        <EmptyTitle>No domains yet</EmptyTitle>
        <EmptyDescription>{reason}</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button onClick={onAddDomain}>
          <Glyph name="plus" data-icon="inline-start" />
          Add domain
        </Button>
      </EmptyContent>
    </Empty>
  );
}

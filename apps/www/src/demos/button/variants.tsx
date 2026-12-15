import { Glyph } from "@haku/ui/components/glyph";
import { Button } from "@haku/ui/components/button";

export function ButtonVariants() {
  return (
    <>
      <Button>
        <Glyph name="plus" data-icon="inline-start" />
        Add domain
      </Button>
      <Button variant="outline">Check now</Button>
      <Button variant="destructive">
        <Glyph name="trash" data-icon="inline-start" />
        Remove
      </Button>
      <Button variant="link">Link</Button>
    </>
  );
}

import { Glyph } from "@haku/ui/components/glyph";
import { Button } from "@haku/ui/components/button";

export function ButtonSizes() {
  return (
    <>
      <Button size="sm">Small</Button>
      <Button>Default</Button>
      <Button size="lg">Large</Button>
      <Button variant="outline" size="icon-sm" aria-label="Refresh">
        <Glyph name="refresh" />
      </Button>
      <Button variant="outline" size="icon" aria-label="Copy">
        <Glyph name="copy" />
      </Button>
    </>
  );
}

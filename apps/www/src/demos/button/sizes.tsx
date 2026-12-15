import { Button } from "@haku/ui/components/button";
import { CopySharp } from "pixelarticons/react/CopySharp.js";
import { RefreshSharp } from "pixelarticons/react/RefreshSharp.js";

export function ButtonSizes() {
  return (
    <>
      <Button size="sm">Small</Button>
      <Button>Default</Button>
      <Button size="lg">Large</Button>
      <Button variant="outline" size="icon-sm" aria-label="Refresh">
        <RefreshSharp aria-hidden />
      </Button>
      <Button variant="outline" size="icon" aria-label="Copy">
        <CopySharp aria-hidden />
      </Button>
    </>
  );
}

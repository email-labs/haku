import { Button } from "@haku/ui/components/button";
import { TrashSharp } from "pixelarticons/react/TrashSharp.js";

export function ButtonVariants() {
  return (
    <>
      <Button>
        <span aria-hidden data-icon="inline-start">
          +
        </span>
        Add domain
      </Button>
      <Button variant="outline">Check now</Button>
      <Button variant="destructive">
        <TrashSharp aria-hidden data-icon="inline-start" />
        Remove
      </Button>
      <Button variant="link">Link</Button>
    </>
  );
}

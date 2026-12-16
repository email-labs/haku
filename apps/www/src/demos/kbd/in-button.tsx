import { Button } from "@haku/ui/components/button";
import { Kbd } from "@haku/ui/components/kbd";

export function KbdInButton() {
  return (
    <>
      <Button>
        Continue
        <Kbd>↵</Kbd>
      </Button>
      <Button variant="outline">
        Back
        <Kbd>B</Kbd>
      </Button>
    </>
  );
}

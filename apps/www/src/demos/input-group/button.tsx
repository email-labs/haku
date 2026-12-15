import { Glyph } from "@haku/ui/components/glyph";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@haku/ui/components/input-group";

export function InputGroupWithButton() {
  return (
    <InputGroup className="w-full max-w-md">
      <InputGroupInput aria-label="SMTP host" readOnly defaultValue="smtp.haku.example" />
      <InputGroupAddon align="inline-end">
        <InputGroupButton aria-label="Copy SMTP host">
          <Glyph name="copy" />
        </InputGroupButton>
      </InputGroupAddon>
    </InputGroup>
  );
}

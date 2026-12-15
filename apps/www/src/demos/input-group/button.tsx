import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@haku/ui/components/input-group";
import { CopySharp } from "pixelarticons/react/CopySharp.js";

export function InputGroupWithButton() {
  return (
    <InputGroup className="w-full max-w-md">
      <InputGroupInput aria-label="SMTP host" readOnly defaultValue="smtp.haku.example" />
      <InputGroupAddon align="inline-end">
        <InputGroupButton aria-label="Copy SMTP host">
          <CopySharp aria-hidden />
        </InputGroupButton>
      </InputGroupAddon>
    </InputGroup>
  );
}

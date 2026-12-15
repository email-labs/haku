import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
} from "@haku/ui/components/input-group";
import { Search } from "pixelarticons/react/Search.js";

export function InputGroupAddons() {
  return (
    <InputGroup className="w-full max-w-md">
      <InputGroupAddon>
        <Search aria-hidden />
      </InputGroupAddon>
      <InputGroupInput aria-label="Search domains" placeholder="Search domains" />
      <InputGroupAddon align="inline-end">
        <InputGroupText>3 domains</InputGroupText>
      </InputGroupAddon>
    </InputGroup>
  );
}

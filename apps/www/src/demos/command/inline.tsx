import { Glyph } from "@haku/ui/components/glyph";
import {
  Command,
  CommandEmpty,
  CommandFooter,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
} from "@haku/ui/components/command";
import { Kbd } from "@haku/ui/components/kbd";
import { Text } from "@haku/ui/components/text";

export function CommandInline() {
  return (
    <Command label="Commands" className="w-full max-w-lg border border-input">
      <CommandInput placeholder="Search or run a command" />
      <CommandList>
        <CommandGroup heading="Go to">
          <CommandItem>
            <Glyph name="globe" />
            Domains
            <CommandShortcut>⌘1</CommandShortcut>
          </CommandItem>
          <CommandItem>
            <Glyph name="mail" />
            Mail accounts
          </CommandItem>
        </CommandGroup>
        <CommandGroup heading="Actions">
          <CommandItem>
            <Glyph name="plus" />
            Add domain
          </CommandItem>
        </CommandGroup>
      </CommandList>
      <CommandEmpty>Nothing matches.</CommandEmpty>
      <CommandFooter>
        <span>
          <Kbd>↑ ↓</Kbd>{" "}
          <Text render={<span />} size="xs" tone="muted">
            move
          </Text>
        </span>
        <span>
          <Kbd>enter</Kbd>{" "}
          <Text render={<span />} size="xs" tone="muted">
            run
          </Text>
        </span>
      </CommandFooter>
    </Command>
  );
}

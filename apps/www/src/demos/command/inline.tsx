import {
  Command,
  CommandFooter,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
} from "@haku/ui/components/command";
import { Kbd } from "@haku/ui/components/kbd";
import { Globe } from "pixelarticons/react/Globe.js";
import { MailSharp } from "pixelarticons/react/MailSharp.js";
import { Text } from "@haku/ui/components/text";

export function CommandInline() {
  return (
    <Command className="w-full max-w-lg border border-input">
      <CommandInput placeholder="Search or run a command" />
      <CommandList>
        <CommandGroup heading="Go to">
          <CommandItem>
            <Globe aria-hidden />
            Domains
            <CommandShortcut>⌘1</CommandShortcut>
          </CommandItem>
          <CommandItem>
            <MailSharp aria-hidden />
            Mail accounts
          </CommandItem>
        </CommandGroup>
        <CommandGroup heading="Actions">
          <CommandItem>
            <span aria-hidden>+</span>
            Add domain
          </CommandItem>
        </CommandGroup>
      </CommandList>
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

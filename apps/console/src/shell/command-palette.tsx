/** The command palette, which reaches a page, a domain or a common action by typing its name. */
import type { Instance } from "@haku/sdk/management";
import { Button } from "@haku/ui/components/button";
import {
  CommandDialog,
  CommandEmpty,
  CommandFooter,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@haku/ui/components/command";
import { Glyph } from "@haku/ui/components/glyph";
import { Kbd } from "@haku/ui/components/kbd";
import { useSidebar } from "@haku/ui/components/sidebar";
import { Text } from "@haku/ui/components/text";
import { useNavigate } from "@tanstack/react-router";
import { type RefObject, useEffect, useEffectEvent, useRef } from "react";

import { useAddDomainDialog } from "./add-domain";
import { InstanceName, nameOf } from "./instance-name";
import { isPageCovered } from "./overlays";
import { pageActions, useAskForPageAction } from "./page-actions";
import { pages, useShowInstance } from "./pages";

const isApple = /Mac|iPhone|iPad/.test(navigator.userAgent);

/** Whether a key press asks for the palette. On a Mac, Ctrl K already edits text. */
const isShortcut = (event: KeyboardEvent) =>
  event.key.toLowerCase() === "k" &&
  (event.metaKey || (event.ctrlKey && !isApple)) &&
  !event.shiftKey &&
  !event.altKey &&
  !event.isComposing;

/** The keys that work in the palette, with what each does. */
const hints = [
  ["↑ ↓", "move"],
  ["enter", "open"],
  ["esc", "close"],
] as const;

/** Looks like a search field and opens the palette, which has the real one. */
export function SearchButton({ onOpen }: { readonly onOpen: () => void }) {
  const { setOpenMobile } = useSidebar();
  return (
    <Button
      variant="ghost"
      aria-haspopup="dialog"
      aria-keyshortcuts={isApple ? "Meta+K" : "Control+K"}
      className="ml-auto h-8 w-36 justify-start gap-2 border-input px-2"
      onClick={() => {
        setOpenMobile(false);
        onOpen();
      }}
    >
      <Glyph name="search" />
      Search
      <Kbd aria-hidden className="ml-auto hidden border-0 px-0 md:inline-flex">
        {isApple ? "⌘K" : "Ctrl K"}
      </Kbd>
    </Button>
  );
}

/** Keeps the items whose name, their only keyword, has every word of the search. */
const matchWords = (_value: string, search: string, [name = ""]: string[] = []) =>
  search
    .toLowerCase()
    .split(/\s+/)
    .every((word) => name.toLowerCase().includes(word))
    ? 1
    : 0;

/**
 * Lists the pages of `chosen`, the common actions and `instances`. Without a `chosen` one there is
 * no page to open, only a domain to add. What it opens takes the focus: `main` is where pages show.
 */
export function CommandPalette({
  open,
  onOpenChange,
  instances,
  chosen,
  main,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly instances: readonly Instance[];
  readonly chosen: Instance | undefined;
  readonly main: RefObject<HTMLElement | null>;
}) {
  const input = useRef<HTMLInputElement>(null);
  const picked = useRef<"page" | "dialog">(undefined);
  const { setOpenMobile } = useSidebar();
  const navigate = useNavigate();
  const showInstance = useShowInstance();
  const { start: startPageAction, forget: forgetPageAction } = useAskForPageAction();
  const addDomain = useAddDomainDialog();

  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (!isShortcut(event)) {
      return;
    }
    // Also when the palette stays closed: the browser has a use of its own for these keys.
    event.preventDefault();
    if (event.repeat) {
      return;
    }
    if (open) {
      onOpenChange(false);
    } else if (!isPageCovered()) {
      setOpenMobile(false);
      onOpenChange(true);
    }
  });
  useEffect(() => {
    const listener = (event: KeyboardEvent) => onKeyDown(event);
    addEventListener("keydown", listener);
    return () => removeEventListener("keydown", listener);
  }, []);

  useEffect(() => {
    if (open) {
      picked.current = undefined;
      // What it was still going to open would cover the palette.
      forgetPageAction();
    } else if (picked.current === "page") {
      main.current?.focus();
    }
  }, [open, main, forgetPageAction]);

  /** Closes the palette and opens what was picked. */
  const pick = (kind: "page" | "dialog", show: () => void) => () => {
    picked.current = kind;
    onOpenChange(false);
    show();
  };

  return (
    <CommandDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Command palette"
      description="Opens a page, a domain or an action."
      filter={matchWords}
      showCloseButton
      initialFocus={input}
      // Dismissed, the focus goes back. Otherwise it goes on to what was picked.
      finalFocus={() => picked.current === undefined}
    >
      {/* Clear of the close button. */}
      <CommandInput ref={input} placeholder="Page, domain or action" className="mr-12" />
      <CommandList label="Pages, actions and domains">
        {chosen && (
          <CommandGroup heading="Pages">
            {pages.map(({ title, icon, to }) => (
              <CommandItem
                key={to}
                value={to}
                keywords={[title]}
                icon={icon}
                onSelect={pick("page", () => {
                  // Not awaited: the router itself shows a page that fails to open.
                  void navigate({
                    to,
                    params: { organizationId: chosen.organizationId, instanceId: chosen.id },
                  });
                })}
              >
                {title}
              </CommandItem>
            ))}
          </CommandGroup>
        )}
        <CommandGroup heading="Actions">
          {chosen &&
            pageActions.map((action) => (
              <CommandItem
                key={action.title}
                value={action.title}
                keywords={[action.title]}
                icon="plus"
                onSelect={pick("page", () => startPageAction(action, chosen))}
              >
                {action.title}
              </CommandItem>
            ))}
          <CommandItem
            value="Add a domain"
            keywords={["Add a domain"]}
            icon="plus"
            onSelect={pick("dialog", () => addDomain.open())}
          >
            Add a domain
          </CommandItem>
        </CommandGroup>
        {instances.length > 0 && (
          <CommandGroup heading="Domains">
            {instances.map((instance) => (
              <CommandItem
                // Another item for another name: cmdk only reads the keywords of a new one.
                key={`${instance.id} ${nameOf(instance)}`}
                // Not its name: several can wait for the same Domain to be verified.
                value={instance.id}
                keywords={[nameOf(instance)]}
                data-checked={instance.id === chosen?.id}
                aria-current={instance.id === chosen?.id}
                onSelect={pick("page", () => showInstance(instance))}
              >
                <InstanceName instance={instance} className="min-w-0 wrap-anywhere" />
              </CommandItem>
            ))}
          </CommandGroup>
        )}
      </CommandList>
      <CommandEmpty>Nothing matches.</CommandEmpty>
      <CommandFooter className="hidden sm:flex">
        {hints.map(([keys, use]) => (
          <span key={keys}>
            <Kbd>{keys}</Kbd>
            <Text render={<span />} size="xs" tone="muted">
              {use}
            </Text>
          </span>
        ))}
      </CommandFooter>
    </CommandDialog>
  );
}

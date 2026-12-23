import { Glyph, type GlyphName } from "@haku/ui/components/glyph";
import { textVariants } from "@haku/ui/components/text";
import * as React from "react";
import { Command as CommandPrimitive, defaultFilter, useCommandState } from "cmdk";
import { cn } from "cn";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@haku/ui/components/dialog";
import { InputGroup, InputGroupAddon } from "@haku/ui/components/input-group";

/** `label` names the search field and the menu for assistive technology. */
function Command({ className, ...props }: React.ComponentProps<typeof CommandPrimitive>) {
  return (
    <CommandPrimitive
      data-slot="command"
      className={cn(
        textVariants({ tone: "foreground" }),
        "flex size-full flex-col overflow-hidden bg-popover lit-edge-floating",
        className,
      )}
      {...props}
    />
  );
}

/** A command menu over the page. `title` also names its search field. */
function CommandDialog({
  title = "Command palette",
  description = "Search for a command to run",
  children,
  className,
  showCloseButton = false,
  initialFocus,
  finalFocus,
  filter = defaultFilter,
  ...props
}: Omit<React.ComponentProps<typeof Dialog>, "children"> &
  Pick<React.ComponentProps<typeof DialogContent>, "initialFocus" | "finalFocus"> &
  Pick<React.ComponentProps<typeof Command>, "filter"> & {
    title?: string;
    description?: string;
    className?: string;
    showCloseButton?: boolean;
    children: React.ReactNode;
  }) {
  return (
    <Dialog {...props}>
      <DialogContent
        // Higher up on a phone, whose keyboard covers the lower half.
        className={cn(
          "top-4 flex max-h-2/3 translate-y-0 flex-col overflow-hidden p-0 sm:top-1/3 sm:max-w-lg",
          className,
        )}
        showCloseButton={showCloseButton}
        initialFocus={initialFocus}
        finalFocus={finalFocus}
      >
        <DialogHeader className="sr-only">
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <Command
          label={title}
          filter={filter}
          // Ctrl K, which often opens and closes the dialog, would otherwise move up the list.
          vimBindings={false}
          className="min-h-0"
        >
          {children}
        </Command>
      </DialogContent>
    </Dialog>
  );
}

/**
 * The ID of the selected item. cmdk looks it up before the items have rendered their new selection,
 * so its own answer is the one before, or none.
 */
function useSelectedItemId(input: React.RefObject<HTMLInputElement | null>) {
  const [id, setId] = React.useState<string>();
  // Rendered again whenever either changes.
  useCommandState(({ value }) => value);
  useCommandState(({ search }) => search);
  // After every render: an item that is replaced keeps its value and gets another ID.
  // oxlint-disable-next-line react-hooks/exhaustive-deps -- the same ID renders nothing again
  React.useLayoutEffect(() => {
    const root = input.current?.closest("[cmdk-root]");
    // oxlint-disable-next-line react/set-state-in-effect -- only the rendered items have the ID
    setId(root?.querySelector("[cmdk-item][aria-selected=true]")?.id);
  });
  return id;
}

function CommandInput({
  className,
  ref,
  ...props
}: React.ComponentProps<typeof CommandPrimitive.Input>) {
  const input = React.useRef<HTMLInputElement>(null);
  React.useImperativeHandle<HTMLInputElement | null, HTMLInputElement | null>(
    ref,
    () => input.current,
  );
  const selectedItemId = useSelectedItemId(input);
  return (
    <div data-slot="command-input-wrapper" className="border-b border-border px-2">
      <InputGroup className="h-11 border-none bg-transparent dark:bg-transparent *:data-[slot=input-group-addon]:pl-2!">
        <CommandPrimitive.Input
          ref={input}
          asChild
          data-slot="command-input"
          className={cn(
            textVariants({ size: "sm" }),
            "w-full outline-hidden disabled:cursor-not-allowed disabled:opacity-50",
            className,
          )}
          {...props}
        >
          {/* Its own attributes win over those that cmdk gives it. */}
          <input aria-activedescendant={selectedItemId} />
        </CommandPrimitive.Input>
        <InputGroupAddon>
          <Glyph name="search" className="opacity-50" />
        </InputGroupAddon>
      </InputGroup>
    </div>
  );
}

function CommandList({ className, ...props }: React.ComponentProps<typeof CommandPrimitive.List>) {
  return (
    <CommandPrimitive.List
      data-slot="command-list"
      className={cn(
        "no-scrollbar max-h-80 scroll-py-2 py-2 overflow-x-hidden overflow-y-auto outline-none",
        className,
      )}
      {...props}
    />
  );
}

/**
 * Says that nothing matches. Put it beside `CommandList`, not inside: it is always there and only
 * its text comes and goes, so that a screen reader announces it.
 */
function CommandEmpty({ className, children, ...props }: React.ComponentProps<"output">) {
  const isEmpty = useCommandState(({ filtered }) => filtered.count === 0);
  // cmdk counts no items until they have registered, which a server never sees.
  const [isCounted, setCounted] = React.useState(false);
  // oxlint-disable-next-line react/set-state-in-effect -- items register once they are mounted
  React.useEffect(() => setCounted(true), []);
  return (
    <output data-slot="command-empty" className="block" {...props}>
      {isCounted && isEmpty && (
        <span
          className={cn(textVariants({ size: "xs" }), "block px-4 py-6 text-center", className)}
        >
          {children}
        </span>
      )}
    </output>
  );
}

function CommandGroup({
  className,
  ...props
}: React.ComponentProps<typeof CommandPrimitive.Group>) {
  return (
    <CommandPrimitive.Group
      data-slot="command-group"
      className={cn(
        textVariants({ tone: "foreground" }),
        "overflow-hidden command-group",
        className,
      )}
      {...props}
    />
  );
}

function CommandSeparator({
  className,
  ...props
}: React.ComponentProps<typeof CommandPrimitive.Separator>) {
  return (
    <CommandPrimitive.Separator
      data-slot="command-separator"
      className={cn("-mx-1 h-px bg-border", className)}
      {...props}
    />
  );
}

// cmdk uses textContent as the fallback item value. Generated content keeps these marks out of it.
function renderItemCharacter(character: string) {
  return <span data-command-item-character={character} className="command-item-character" />;
}

function CommandItem({
  className,
  children,
  icon,
  ...props
}: React.ComponentProps<typeof CommandPrimitive.Item> & { icon?: GlyphName }) {
  return (
    <CommandPrimitive.Item
      data-slot="command-item"
      className={cn(
        textVariants({ size: "sm" }),
        "group/command-item relative flex cursor-default items-center gap-3 px-4 py-2 outline-hidden select-none data-[disabled=true]:pointer-events-none data-[disabled=true]:opacity-50 data-selected:bg-muted dark:data-selected:bg-muted/60 data-selected:fg-foreground svg-inert svg-icon data-selected:*:[svg]:fg-foreground",
        className,
      )}
      {...props}
    >
      <Glyph
        name="caret-right"
        renderCharacter={renderItemCharacter}
        className={cn(
          textVariants({ tone: "muted" }),
          "invisible group-data-selected/command-item:visible",
        )}
      />
      {icon && <Glyph name={icon} renderCharacter={renderItemCharacter} />}
      {children}
      <Glyph
        name="check"
        renderCharacter={renderItemCharacter}
        className="ml-auto opacity-0 command-item-with-shortcut:hidden group-data-checked/command-item:opacity-100"
      />
    </CommandPrimitive.Item>
  );
}

function CommandFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="command-footer"
      className={cn(
        textVariants({ size: "xs", tone: "muted" }),
        "flex items-center gap-4 border-t border-border px-4 py-2 [&>span]:flex [&>span]:items-center [&>span]:gap-2",
        className,
      )}
      {...props}
    />
  );
}

function CommandShortcut({ className, ...props }: React.ComponentProps<"span">) {
  return (
    <span
      data-slot="command-shortcut"
      className={cn(
        textVariants({ size: "xs", tone: "muted" }),
        "ml-auto tracking-widest group-data-selected/command-item:fg-foreground",
        className,
      )}
      {...props}
    />
  );
}

export {
  Command,
  CommandDialog,
  CommandInput,
  CommandList,
  CommandEmpty,
  CommandGroup,
  CommandItem,
  CommandShortcut,
  CommandFooter,
  CommandSeparator,
};

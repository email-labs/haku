// PROTOTYPE (#273): the one control behind the domain selector and the account picker. Throwaway; never merge to main.
import { Popover as PopoverPrimitive } from "@base-ui/react/popover";
import { Button } from "@haku/ui/components/button";
import { Glyph } from "@haku/ui/components/glyph";
import { Input } from "@haku/ui/components/input";
import { Popover, PopoverTrigger } from "@haku/ui/components/popover";
import { Text, textVariants } from "@haku/ui/components/text";
import { cn } from "@haku/ui/lib/utils";
import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

import type { CarbonIconType } from "./icons";
import { SmallIcon } from "./page-marks";

export interface PickerOption {
  readonly value: string;
  readonly label: string;
  /** Names that find the option in a search without being shown. */
  readonly aliases?: readonly string[];
  /** A second line that says more about the option. Searching finds it too. */
  readonly detail?: string;
  /** What to say about the option at the end of its row. */
  readonly note?: ReactNode;
}

export interface PickerAction {
  readonly label: string;
  readonly icon: CarbonIconType;
  readonly current?: boolean;
  readonly run: () => void;
}

/** More options than this, besides "All domains", get a search field, as do hidden names. */
const FEW = 3;
/** One row of the panel. Its mark or icon stands in a 16px column, so every label starts on one line. */
const itemClass = "flex w-full items-center gap-2 px-2 py-3 text-left md:py-2";

/** The closed control: a full-width row of the shell, with no box of its own. */
export function pickerRowClass(className?: string) {
  return cn(
    textVariants({ size: "sm", tone: "foreground" }),
    // The text starts where the sidebar's icons start.
    "flex w-full items-center gap-2 py-2 pr-4 pl-6 text-left outline-none hover:bg-sidebar-accent focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-2 focus-visible:outline-ring data-popup-open:bg-sidebar-accent",
    className,
  );
}

export function PickerRow({
  quiet = false,
  trailing,
  children,
}: {
  /** Dims the choice while the open page does not depend on it. */
  quiet?: boolean;
  trailing?: ReactNode;
  children: ReactNode;
}) {
  return (
    <>
      <Text
        render={<span className="flex min-w-0 flex-1 flex-col" />}
        size="sm"
        tone={quiet ? "muted" : "foreground"}
      >
        {children}
      </Text>
      {trailing}
    </>
  );
}

export function PickerChevrons() {
  return (
    <Text render={<span className="inline-flex shrink-0 svg-icon-sm" />} size="xs" tone="muted">
      <Glyph name="chevrons-vertical" />
    </Text>
  );
}

function matches(option: PickerOption, query: string) {
  return [option.label, option.detail ?? "", ...(option.aliases ?? [])].some((name) =>
    name.toLowerCase().includes(query),
  );
}

/**
 * A list to choose one thing from, with the few actions that belong beside it. Arrow keys move
 * through the options and on into the actions. Without a search field, typing a letter jumps to the
 * next option that starts with it.
 */
export function Picker({
  label,
  searchLabel,
  noMatch,
  options,
  value,
  onSelect,
  actions,
  hint,
  side = "bottom",
  triggerClass,
  trigger,
  onDone,
}: {
  /** Names the list for assistive technology. */
  label: string;
  searchLabel: string;
  noMatch: string;
  options: readonly PickerOption[];
  value: string;
  onSelect: (value: string) => void;
  actions: readonly PickerAction[];
  /** One quiet line above the list. */
  hint?: ReactNode;
  side?: "top" | "bottom";
  triggerClass?: string | undefined;
  trigger: ReactNode;
  /** Runs after a choice or an action, as closing the sidebar on a phone does. */
  onDone?: () => void;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [active, setActive] = useState(0);
  const panel = useRef<HTMLDivElement>(null);
  const focus = useRef<HTMLElement | null>(null);

  const query = text.trim().toLowerCase();
  const searchable =
    options.length > FEW + 1 ||
    options.some((option) => option.aliases && option.aliases.length > 0);
  const shown = query ? options.filter((option) => matches(option, query)) : options;
  const optionId = (index: number) => `${id}-${index}`;

  const setOpenAndReset = (next: boolean) => {
    setOpen(next);
    if (next) {
      setText("");
      setActive(
        Math.max(
          0,
          options.findIndex((option) => option.value === value),
        ),
      );
    }
  };
  const finish = (run: () => void) => {
    setOpen(false);
    run();
    onDone?.();
  };
  const move = (index: number) => {
    setActive(index);
    document.getElementById(optionId(index))?.scrollIntoView({ block: "nearest" });
  };
  const actionButtons = () =>
    Array.from(panel.current?.querySelectorAll<HTMLButtonElement>("[data-picker-action]") ?? []);

  const onListKey = (event: KeyboardEvent) => {
    const last = shown.length - 1;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (active >= last) actionButtons()[0]?.focus();
      else move(active + 1);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      move(Math.max(0, active - 1));
    } else if (event.key === "Enter" || (event.key === " " && !searchable)) {
      event.preventDefault();
      const option = shown[active];
      if (option) finish(() => onSelect(option.value));
    } else if (!searchable && (event.key === "Home" || event.key === "End")) {
      event.preventDefault();
      move(event.key === "Home" ? 0 : last);
    } else if (
      !searchable &&
      event.key.length === 1 &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey
    ) {
      const order = shown.map((_, step) => (active + 1 + step) % shown.length);
      const next = order.find((index) =>
        shown[index]?.label.toLowerCase().startsWith(event.key.toLowerCase()),
      );
      if (next !== undefined) move(next);
    }
  };
  const onActionKey = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const buttons = actionButtons();
    const next = buttons.indexOf(event.currentTarget) + (event.key === "ArrowDown" ? 1 : -1);
    if (next < 0) focus.current?.focus();
    else buttons[next]?.focus();
  };

  return (
    <Popover open={open} onOpenChange={setOpenAndReset}>
      <PopoverTrigger className={pickerRowClass(triggerClass)}>{trigger}</PopoverTrigger>
      {/* PopoverContent moves aside when short of room. This panel stays above or below its row, set
          in from the sidebar's edges by the same 8px on both sides, and scrolls inside. */}
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Positioner
          side={side}
          align="center"
          sideOffset={6}
          // A long domain list stops above the account picker rather than half covering it.
          collisionPadding={{ top: 8, left: 0, right: 0, bottom: side === "bottom" ? 80 : 0 }}
          collisionAvoidance={{ side: "none", align: "none" }}
          className="isolate z-50"
        >
          <PopoverPrimitive.Popup
            ref={panel}
            initialFocus={focus}
            aria-label={label}
            style={{ width: "calc(var(--anchor-width) - 1rem)" }}
            className={cn(
              textVariants({ size: "xs", tone: "foreground" }),
              "flex max-h-available lit-edge-floating origin-popup flex-col border border-input bg-popover outline-none transition duration-150 ease-out data-ending-style:scale-95 data-ending-style:opacity-0 data-starting-style:scale-95 data-starting-style:opacity-0 motion-reduce:transition-none",
            )}
          >
            {searchable && (
              <div className="flex shrink-0 items-center border-b border-border pl-3">
                <Text
                  render={<span className="inline-flex shrink-0 svg-icon-sm" />}
                  size="xs"
                  tone="muted"
                >
                  <Glyph name="search" />
                </Text>
                <Input
                  ref={(element) => {
                    focus.current = element;
                  }}
                  value={text}
                  onChange={(event) => {
                    setText(event.target.value);
                    setActive(0);
                  }}
                  onKeyDown={onListKey}
                  role="combobox"
                  aria-label={searchLabel}
                  aria-expanded="true"
                  aria-controls={`${id}-list`}
                  aria-activedescendant={shown.length ? optionId(active) : undefined}
                  aria-autocomplete="list"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder={searchLabel}
                  className="h-10 border-0 pr-3 pl-2 focus-visible:outline-none"
                />
              </div>
            )}
            {hint && (
              <Text
                variant="caption"
                render={<p />}
                className="shrink-0 border-b border-border px-3 py-2"
              >
                {hint}
              </Text>
            )}
            <div
              id={`${id}-list`}
              ref={(element) => {
                if (!searchable) focus.current = element;
              }}
              role="listbox"
              aria-label={label}
              tabIndex={searchable ? -1 : 0}
              aria-activedescendant={!searchable && shown.length ? optionId(active) : undefined}
              onKeyDown={searchable ? undefined : onListKey}
              className="min-h-0 flex-1 overflow-y-auto p-1 outline-none"
            >
              {shown.map((option, index) => {
                const chosen = option.value === value;
                return (
                  // The keyboard reaches options through aria-activedescendant, on the list or its search field.
                  // oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/interactive-supports-focus
                  <div
                    key={option.value}
                    id={optionId(index)}
                    role="option"
                    aria-selected={chosen}
                    data-active={index === active || undefined}
                    onPointerMove={() => setActive(index)}
                    onClick={() => finish(() => onSelect(option.value))}
                    className={cn(itemClass, "cursor-default data-active:bg-accent")}
                  >
                    <span className="inline-flex size-4 shrink-0 items-center justify-center svg-icon-sm">
                      {chosen && <Glyph name="check" />}
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="flex min-w-0 items-center justify-between gap-3">
                        <Text
                          render={<span className="min-w-0 truncate" />}
                          size="xs"
                          tone={chosen || index === active ? "foreground" : "default"}
                        >
                          {option.label}
                        </Text>
                        {option.note}
                      </span>
                      {option.detail && (
                        <Text variant="caption" render={<span className="truncate" />}>
                          {option.detail}
                        </Text>
                      )}
                    </span>
                  </div>
                );
              })}
            </div>
            {shown.length === 0 && (
              <Text variant="caption" render={<p />} aria-live="polite" className="px-3 pb-3">
                {noMatch}
              </Text>
            )}
            <div className="shrink-0 border-t border-border p-1">
              {actions.map((action) => (
                <Button
                  key={action.label}
                  variant="ghost"
                  data-picker-action
                  onKeyDown={onActionKey}
                  aria-current={action.current ? "page" : undefined}
                  onClick={() => finish(action.run)}
                  className="h-9 w-full justify-start gap-2 px-2 focus-visible:-outline-offset-2 md:h-8"
                >
                  <SmallIcon icon={action.icon} />
                  {action.label}
                </Button>
              ))}
            </div>
          </PopoverPrimitive.Popup>
        </PopoverPrimitive.Positioner>
      </PopoverPrimitive.Portal>
    </Popover>
  );
}

// PROTOTYPE (#273): the library's Ledger, starting its text where every card starts its own. Throwaway; never merge to main.
import { Ledger } from "@haku/ui/components/ledger";
import { cn } from "@haku/ui/lib/utils";
import type { ComponentProps, KeyboardEvent } from "react";

/** For a cell that only a wide list has room for. */
export const WIDE_ONLY = "@max-2xl:hidden";
/** For what a narrow list says under the name instead of in those cells. */
export const NARROW_ONLY = "@2xl:hidden";

/**
 * A `Ledger` without the first column, which marks a selected row. No list in the console selects one.
 * In a narrow space it changes to `narrowColumns` and drops its header, so it never scrolls sideways.
 */
export function FlushLedger({
  columns,
  narrowColumns,
  className,
  ...props
}: Omit<ComponentProps<typeof Ledger>, "minWidth"> & { narrowColumns: string }) {
  return (
    <div className="@container">
      <Ledger
        columns={columns}
        minWidth="0px"
        style={{
          ["--ledger-cols" as string]: `0px ${columns}`,
          ["--ledger-narrow" as string]: `0px ${narrowColumns}`,
        }}
        className={cn(
          "*:data-[slot=ledger-header]:pl-0 *:data-[slot=ledger-row]:pl-0",
          "@max-2xl:*:data-[slot=ledger-header]:hidden @max-2xl:*:data-[slot=ledger-row]:[--ledger-cols:var(--ledger-narrow)]",
          className,
        )}
        {...props}
      />
    </div>
  );
}

/** Makes a whole `LedgerRow` open something, by pointer or keyboard. */
export function rowAction(open: () => void) {
  return {
    tabIndex: 0,
    onClick: open,
    onKeyDown: (event: KeyboardEvent) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      open();
    },
    className:
      "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring focus-visible:outline-solid",
  };
}

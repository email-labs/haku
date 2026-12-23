/** Chooses the Instance that the pages show. The console names each one by its Primary Domain. */
import type { Instance } from "@haku/sdk/management";
import { Button } from "@haku/ui/components/button";
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  ComboboxTrigger,
} from "@haku/ui/components/combobox";
import { Glyph } from "@haku/ui/components/glyph";
import { useSidebar } from "@haku/ui/components/sidebar";
import { StatusGlyph } from "@haku/ui/components/status-glyph";
import { Text } from "@haku/ui/components/text";
import { cn } from "@haku/ui/lib/utils";
import { useNavigate } from "@tanstack/react-router";
import { useRef, useState } from "react";

import { useAddDomainDialog } from "./add-domain";
import { pages, useOpenPage } from "./pages";

const nameOf = ({ primaryDomain }: Instance) => primaryDomain.name;

/** What the selector says about an Instance beside its name, if anything needs attention. */
const attentionOf = ({ primaryDomain }: Instance) =>
  primaryDomain.status === "pending" ? "Not verified yet" : undefined;

/**
 * Lists `instances` with `chosen` marked. Another choice opens the same page for that one. It ends
 * with adding a domain.
 */
export function DomainSelector({
  instances,
  chosen,
  className,
}: {
  readonly instances: readonly Instance[];
  readonly chosen: Instance;
  readonly className?: string;
}) {
  const row = useRef<HTMLButtonElement>(null);
  const navigate = useNavigate();
  const { setOpenMobile } = useSidebar();
  const { to } = useOpenPage() ?? pages[0];
  const attention = attentionOf(chosen);
  const [listed, setListed] = useState(false);
  const addDomain = useAddDomainDialog();

  const open = (instance: Instance | null) => {
    if (instance === null) {
      return;
    }
    setOpenMobile(false);
    // Not awaited: the router itself shows a page that fails to open.
    void navigate({
      to,
      params: { organizationId: instance.organizationId, instanceId: instance.id },
    });
  };

  return (
    <Combobox
      open={listed}
      onOpenChange={setListed}
      items={instances}
      value={chosen}
      onValueChange={open}
      itemToStringLabel={nameOf}
      isItemEqualToValue={(one, other) => one.id === other.id}
    >
      <ComboboxTrigger
        ref={row}
        aria-label={["Domain: ", nameOf(chosen), attention && `, ${attention}`].join("")}
        className={cn(
          "flex h-12 w-full min-w-0 justify-start gap-2 pr-4 pl-4 text-left hover:bg-sidebar-accent focus-visible:-outline-offset-2 data-popup-open:bg-sidebar-accent",
          className,
        )}
      >
        <Text size="sm" tone="foreground" render={<span />} className="flex-1 truncate">
          {nameOf(chosen)}
        </Text>
        {attention !== undefined && <StatusGlyph state="warning" />}
        <Glyph name="chevrons-vertical" />
      </ComboboxTrigger>
      <ComboboxContent anchor={row} align="center" aria-label="Domains" className="w-anchor-inset">
        <ComboboxInput
          aria-label="Find a domain"
          placeholder="Find a domain"
          showTrigger={false}
          className="border-0 border-b"
        />
        <ComboboxEmpty>No domain matches.</ComboboxEmpty>
        <ComboboxList>
          {(instance: Instance) => (
            <ComboboxItem key={instance.id} value={instance}>
              <span className="min-w-0 flex-1 truncate">{nameOf(instance)}</span>
              {attentionOf(instance) !== undefined && (
                <>
                  <StatusGlyph state="warning" />
                  <span className="sr-only">{attentionOf(instance)}</span>
                </>
              )}
            </ComboboxItem>
          )}
        </ComboboxList>
        <div className="border-t p-1">
          <Button
            variant="outline"
            className="h-8 w-full"
            onClick={() => {
              setListed(false);
              setOpenMobile(false);
              addDomain.open();
            }}
          >
            Add a domain
          </Button>
        </div>
      </ComboboxContent>
    </Combobox>
  );
}

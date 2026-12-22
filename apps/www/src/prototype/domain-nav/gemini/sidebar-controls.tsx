// PROTOTYPE (#273): domain selector and account/organization picker for the sidebar. Throwaway; never merge to main.
import { useMemo, useState } from "react";
import { Glyph } from "@haku/ui/components/glyph";
import { Input } from "@haku/ui/components/input";
import { Popover, PopoverContent, PopoverTrigger } from "@haku/ui/components/popover";
import { ScrollArea } from "@haku/ui/components/scroll-area";
import { useSidebar } from "@haku/ui/components/sidebar";
import { StatusGlyph } from "@haku/ui/components/status-glyph";
import type { StatusState } from "@haku/ui/components/status-glyph";
import { Text } from "@haku/ui/components/text";
import { cn } from "cn";

export interface DomainSelectorItem {
  readonly id: string;
  readonly primaryDomain: string;
  readonly linkedDomains: readonly string[];
  readonly statusState: StatusState;
  readonly statusLabel: string;
  readonly needsAttention: boolean;
}

export interface OrgSelectorItem {
  readonly id: string;
  readonly name: string;
  readonly ownerEmail: string;
  readonly domainCount: number;
}

/**
 * Quiet, terminal-like domain scope selector for the top of the sidebar.
 *
 * - 0 domains: invites adding the first domain directly.
 * - 1 domain: shows that Primary Domain; no "All domains" choice.
 * - 2+ domains: offers "All domains" plus each Primary Domain, with linked domains
 *   shown as secondary context and searchable.
 */
export function DomainSelector({
  items,
  selectedDomain,
  onSelectDomain,
  onAddDomain,
}: {
  items: readonly DomainSelectorItem[];
  /** Selected Primary Domain name, or null for "All domains". */
  selectedDomain: string | null;
  onSelectDomain: (primaryDomain: string | null) => void;
  onAddDomain: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const { setOpenMobile } = useSidebar();

  const showSearch = items.length > 5;
  const hasMultiple = items.length > 1;

  const activeItem = useMemo(
    () => (selectedDomain ? items.find((item) => item.primaryDomain === selectedDomain) ?? null : null),
    [items, selectedDomain],
  );

  const attentionCount = useMemo(
    () => items.filter((item) => item.needsAttention).length,
    [items],
  );

  const trimmedQuery = query.trim().toLowerCase();
  const filteredItems = useMemo(() => {
    if (!trimmedQuery) return items;
    return items.filter(
      (item) =>
        item.primaryDomain.toLowerCase().includes(trimmedQuery) ||
        item.linkedDomains.some((linked) => linked.toLowerCase().includes(trimmedQuery)),
    );
  }, [items, trimmedQuery]);

  // 0 domains: direct invitation to add the first domain
  if (items.length === 0) {
    return (
      <button
        type="button"
        onClick={() => {
          onAddDomain();
          setOpenMobile(false);
        }}
        className="flex w-full items-center justify-between gap-2 border border-dashed border-sidebar-border px-2.5 py-2 text-left transition-colors hover:border-foreground/50 hover:bg-sidebar-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        <span className="flex min-w-0 items-center gap-2">
          <Text render={<span />} size="xs" tone="muted">
            <Glyph name="plus" />
          </Text>
          <Text render={<span className="truncate" />} size="xs" tone="foreground">
            Add your first domain
          </Text>
        </span>
      </button>
    );
  }

  const handleChoose = (primaryDomain: string | null) => {
    onSelectDomain(primaryDomain);
    setOpen(false);
    setQuery("");
    setOpenMobile(false);
  };

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setQuery("");
      }}
    >
      <PopoverTrigger
        render={
          <button
            type="button"
            aria-label="Select domain scope"
            className={cn(
              "group flex w-full items-center gap-2 border-y border-sidebar-border bg-sidebar-accent/30 px-2.5 py-2 text-left transition-colors hover:bg-sidebar-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
              open && "border-foreground/40 bg-sidebar-accent",
            )}
          />
        }
      >
        <span className="flex shrink-0 items-center">
          {activeItem ? (
            <StatusGlyph state={activeItem.statusState} />
          ) : attentionCount > 0 ? (
            <StatusGlyph state="warning" />
          ) : (
            <Text render={<span />} size="xs" tone="muted" aria-hidden="true">
              *
            </Text>
          )}
        </span>

        <span className="flex min-w-0 flex-1 flex-col">
          <Text render={<span className="truncate" />} size="xs" tone="foreground">
            {activeItem ? activeItem.primaryDomain : "All domains"}
          </Text>
          {activeItem && activeItem.linkedDomains.length > 0 ? (
            <Text variant="caption" render={<span className="truncate" />}>
              +{activeItem.linkedDomains.length} linked
            </Text>
          ) : !activeItem && hasMultiple ? (
            <Text variant="caption" numeric render={<span className="truncate" />}>
              {items.length} domains
              {attentionCount > 0
                ? ` · ${attentionCount} ${attentionCount === 1 ? "alert" : "alerts"}`
                : ""}
            </Text>
          ) : null}
        </span>

        <Text
          render={<span className="inline-flex shrink-0" />}
          size="xs"
          tone="muted"
          aria-hidden="true"
        >
          <Glyph name="chevrons-vertical" />
        </Text>
      </PopoverTrigger>

      <PopoverContent
        side="bottom"
        align="start"
        sideOffset={4}
        className="w-68 gap-0 p-0"
      >
        {showSearch && (
          <div className="flex items-center gap-2 border-b border-border px-2.5 py-2">
            <Text render={<span className="inline-flex shrink-0" />} size="xs" tone="muted">
              <Glyph name="search" />
            </Text>
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter domains or linked..."
              aria-label="Filter domains"
              className="h-6 border-0 bg-transparent px-0 shadow-none focus-visible:ring-0"
            />
            {query && (
              <button
                type="button"
                aria-label="Clear filter"
                onClick={() => setQuery("")}
                className="inline-flex shrink-0 px-1 text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
              >
                <Glyph name="close" />
              </button>
            )}
          </div>
        )}

        <ScrollArea className={cn(items.length > 6 && "max-h-72")}>
          <div className="flex flex-col py-1" role="listbox" aria-label="Domains">
            {hasMultiple && !trimmedQuery && (
              <>
                <button
                  type="button"
                  role="option"
                  aria-selected={selectedDomain === null}
                  onClick={() => handleChoose(null)}
                  className={cn(
                    "flex w-full items-center justify-between gap-2 px-3 py-2 text-left transition-colors hover:bg-accent focus-visible:bg-accent focus-visible:outline-none",
                    selectedDomain === null && "bg-accent/60",
                  )}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <Text render={<span className="w-3 text-center" />} size="xs" tone="muted">
                      *
                    </Text>
                    <Text render={<span className="truncate" />} size="xs" tone="foreground">
                      All domains
                    </Text>
                  </span>
                  <span className="flex shrink-0 items-center gap-2">
                    <Text variant="caption" numeric>
                      {items.length}
                    </Text>
                    {selectedDomain === null && <Glyph name="check" />}
                  </span>
                </button>
                <div className="my-1 border-t border-border" />
              </>
            )}

            {filteredItems.length === 0 ? (
              <div className="px-3 py-4">
                <Text variant="caption">No domain matches &ldquo;{query.trim()}&rdquo;.</Text>
              </div>
            ) : (
              filteredItems.map((item) => {
                const isSelected = activeItem?.primaryDomain === item.primaryDomain;
                const matchingLinked = trimmedQuery
                  ? item.linkedDomains.filter((d) => d.toLowerCase().includes(trimmedQuery))
                  : item.linkedDomains;

                return (
                  <button
                    key={item.id}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onClick={() => handleChoose(item.primaryDomain)}
                    className={cn(
                      "flex w-full items-start justify-between gap-2 px-3 py-2 text-left transition-colors hover:bg-accent focus-visible:bg-accent focus-visible:outline-none",
                      isSelected && "bg-accent/60",
                    )}
                  >
                    <span className="flex min-w-0 flex-1 items-start gap-2">
                      <span className="mt-0.5 shrink-0">
                        <StatusGlyph state={item.statusState} />
                      </span>
                      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <Text render={<span className="truncate" />} size="xs" tone="foreground">
                          {item.primaryDomain}
                        </Text>
                        {matchingLinked.length > 0 && (
                          <Text variant="caption" render={<span className="truncate" />}>
                            ↳ {matchingLinked.join(", ")}
                          </Text>
                        )}
                      </span>
                    </span>
                    <span className="flex shrink-0 items-center gap-1.5 pt-0.5">
                      {item.needsAttention && (
                        <Text
                          variant="caption"
                          tone={item.statusState === "error" ? "destructive" : "warning"}
                        >
                          {item.statusLabel}
                        </Text>
                      )}
                      {isSelected && <Glyph name="check" />}
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </ScrollArea>

        <div className="border-t border-border p-1">
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              setQuery("");
              setOpenMobile(false);
              onAddDomain();
            }}
            className="flex w-full items-center gap-2 px-2 py-1.5 text-left transition-colors hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"
          >
            <Text render={<span />} size="xs" tone="muted">
              <Glyph name="plus" />
            </Text>
            <Text render={<span />} size="xs" tone="foreground">
              Add domain
            </Text>
          </button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

/**
 * Account & Organization picker at the bottom of the sidebar.
 * Matches the quiet, square, terminal-like style of DomainSelector.
 * Shows the current Organization prominently on the closed trigger.
 */
export function AccountOrgMenu({
  orgs,
  currentOrg,
  userEmail,
  isDeploymentSettings,
  onSelectOrg,
  onCreateOrg,
  onOpenDeploymentSettings,
  onSignOut,
}: {
  orgs: readonly OrgSelectorItem[];
  currentOrg: OrgSelectorItem;
  userEmail: string;
  isDeploymentSettings: boolean;
  onSelectOrg: (orgId: string) => void;
  onCreateOrg: () => void;
  onOpenDeploymentSettings: () => void;
  onSignOut: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const { setOpenMobile } = useSidebar();

  const trimmed = query.trim().toLowerCase();
  const filteredOrgs = useMemo(() => {
    if (!trimmed) return orgs;
    return orgs.filter(
      (o) =>
        o.name.toLowerCase().includes(trimmed) ||
        o.id.toLowerCase().includes(trimmed) ||
        o.ownerEmail.toLowerCase().includes(trimmed),
    );
  }, [orgs, trimmed]);

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setQuery("");
      }}
    >
      <PopoverTrigger
        render={
          <button
            type="button"
            aria-label="Organization and account menu"
            className={cn(
              "flex w-full items-center justify-between gap-2 border-t border-sidebar-border px-2.5 py-2.5 text-left transition-colors hover:bg-sidebar-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
              (open || isDeploymentSettings) && "bg-sidebar-accent",
            )}
          />
        }
      >
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <Text render={<span className="truncate" />} size="xs" tone="foreground">
            {currentOrg.name}
          </Text>
          <Text variant="caption" render={<span className="truncate" />}>
            {userEmail}
          </Text>
        </span>
        <Text
          render={<span className="inline-flex shrink-0" />}
          size="xs"
          tone="muted"
          aria-hidden="true"
        >
          <Glyph name="chevrons-vertical" />
        </Text>
      </PopoverTrigger>

      <PopoverContent side="top" align="start" sideOffset={4} className="w-68 gap-0 p-0">
        <div className="flex items-center justify-between border-b border-border px-3 py-2">
          <Text variant="caption">Organization</Text>
          <Text variant="caption" numeric>
            {orgs.length}
          </Text>
        </div>

        {orgs.length > 3 && (
          <div className="flex items-center gap-2 border-b border-border px-2.5 py-1.5">
            <Text render={<span className="inline-flex shrink-0" />} size="xs" tone="muted">
              <Glyph name="search" />
            </Text>
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Find organization..."
              aria-label="Find organization"
              className="h-6 border-0 bg-transparent px-0 shadow-none focus-visible:ring-0"
            />
          </div>
        )}

        <div className="flex flex-col py-1" role="listbox" aria-label="Organizations">
          {filteredOrgs.length === 0 ? (
            <div className="px-3 py-3">
              <Text variant="caption">No organization matches.</Text>
            </div>
          ) : (
            filteredOrgs.map((org) => {
              const isCurrent = org.id === currentOrg.id;
              return (
                <button
                  key={org.id}
                  type="button"
                  role="option"
                  aria-selected={isCurrent}
                  onClick={() => {
                    onSelectOrg(org.id);
                    setOpen(false);
                    setQuery("");
                    setOpenMobile(false);
                  }}
                  className={cn(
                    "flex w-full items-center justify-between gap-2 px-3 py-2 text-left transition-colors hover:bg-accent focus-visible:bg-accent focus-visible:outline-none",
                    isCurrent && "bg-accent/60",
                  )}
                >
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <Text render={<span className="truncate" />} size="xs" tone="foreground">
                      {org.name}
                    </Text>
                    <Text variant="caption" render={<span className="truncate" />}>
                      {org.ownerEmail} · {org.domainCount}{" "}
                      {org.domainCount === 1 ? "domain" : "domains"}
                    </Text>
                  </span>
                  {isCurrent && <Glyph name="check" />}
                </button>
              );
            })
          )}
        </div>

        <div className="border-t border-border p-1">
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              setQuery("");
              setOpenMobile(false);
              onCreateOrg();
            }}
            className="flex w-full items-center gap-2 px-2 py-1.5 text-left transition-colors hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"
          >
            <Text render={<span />} size="xs" tone="muted">
              <Glyph name="plus" />
            </Text>
            <Text render={<span />} size="xs" tone="foreground">
              Create organization
            </Text>
          </button>
        </div>

        <div className="border-t border-border p-1">
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              setOpenMobile(false);
              onOpenDeploymentSettings();
            }}
            className={cn(
              "flex w-full items-center justify-between gap-2 px-2 py-1.5 text-left transition-colors hover:bg-accent focus-visible:bg-accent focus-visible:outline-none",
              isDeploymentSettings && "bg-accent/60",
            )}
          >
            <span className="flex items-center gap-2">
              <Text render={<span />} size="xs" tone="muted">
                <Glyph name="settings" />
              </Text>
              <Text render={<span />} size="xs" tone="foreground">
                Deployment settings
              </Text>
            </span>
            {isDeploymentSettings && <Glyph name="check" />}
          </button>

          <button
            type="button"
            onClick={() => {
              setOpen(false);
              setOpenMobile(false);
              onSignOut();
            }}
            className="flex w-full items-center gap-2 px-2 py-1.5 text-left transition-colors hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"
          >
            <Text render={<span className="w-4 text-center" />} size="xs" tone="muted">
              ←
            </Text>
            <Text render={<span />} size="xs" tone="muted">
              Sign out
            </Text>
          </button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

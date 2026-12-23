/** The table of an Instance's Mail Accounts, which the API pages and searches. */
import type { InstanceId, MailAccountId } from "@haku/id";
import type { MailAccount } from "@haku/sdk/management";
import { Button } from "@haku/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@haku/ui/components/dropdown-menu";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader } from "@haku/ui/components/empty";
import { Glyph } from "@haku/ui/components/glyph";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@haku/ui/components/input-group";
import { Ledger, LedgerCell, LedgerHeader, LedgerRow } from "@haku/ui/components/ledger";
import {
  Pagination,
  PaginationContent,
  PaginationItem,
  PaginationNext,
  PaginationPrevious,
} from "@haku/ui/components/pagination";
import { ProgressBar } from "@haku/ui/components/progress-bar";
import { StatusMark } from "@haku/ui/components/status-mark";
import { Text } from "@haku/ui/components/text";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, type RefObject, useEffect, useRef, useState } from "react";

import { gigabytesText, shareOf } from "../gigabytes";
import { createdMailAccountsQuery, mailAccountsQuery, retireCreated } from "../mail-accounts";
import { after } from "../timers";
import { QueryState } from "./query-state";

/** What can be done to a Mail Account from its row. */
export type RowAction = "reset" | "delete";

/** How long typing pauses before Haku searches, in milliseconds. */
const searchDelay = 250;

/** What the table shows: a search, and the cursors that led to its page from the first one. */
type View = { readonly prefix: string | undefined; readonly cursors: readonly string[] };

/** The state of the table: its search, its page, and a Mail Account that was just created. */
export function useMailAccountTable(instanceId: InstanceId) {
  const [typed, setTyped] = useState("");
  const [view, setView] = useState<View>({ prefix: undefined, cursors: [] });
  // Created since the User last moved to another page or search.
  const [justCreated, setJustCreated] = useState<readonly MailAccountId[]>([]);
  const queryClient = useQueryClient();
  const { prefix, cursors } = view;
  // Each page has a query of its own, so a late answer cannot replace what is asked for now.
  const page = useQuery({
    ...mailAccountsQuery(instanceId, { prefix, cursor: cursors.at(-1) }),
    placeholderData: keepPreviousData,
  });
  const { data: created = [] } = useQuery(createdMailAccountsQuery(instanceId));

  const wanted = typed.trim() || undefined;
  const show = (next: View) => {
    setView(next);
    setJustCreated([]);
  };
  useEffect(
    () =>
      wanted === prefix
        ? undefined
        : after(searchDelay, () => {
            setView({ prefix: wanted, cursors: [] });
            setJustCreated([]);
          }),
    [wanted, prefix],
  );

  const waiting = page.isPlaceholderData || wanted !== prefix;
  const mailAccounts = page.data?.mailAccounts ?? [];
  const nextCursor = page.data?.nextCursor ?? null;
  const isEmpty = page.data !== undefined && mailAccounts.length === 0 && nextCursor === null;
  if (isEmpty && !page.isPlaceholderData && cursors.length > 0) {
    // The last Mail Account of the last page is gone.
    setView({ prefix, cursors: cursors.slice(0, -1) });
  }
  const openNext = (cursor: string) => {
    const { queryKey } = mailAccountsQuery(instanceId, { prefix, cursor });
    // It was empty once and can have a Mail Account by now, so only a new read counts.
    if (queryClient.getQueryData(queryKey)?.mailAccounts.length === 0) {
      queryClient.removeQueries({ queryKey, exact: true });
    }
    show({ prefix, cursors: [...cursors, cursor] });
  };
  // By address, which one Mail Account at a time can have, even when it was created again elsewhere.
  const isPlaced = ({ address }: MailAccount) =>
    mailAccounts.some((mailAccount) => mailAccount.address === address);
  const hasPlaced = created.some(isPlaced);
  useEffect(() => {
    if (hasPlaced && page.data !== undefined) {
      retireCreated(queryClient, instanceId, page.data);
    }
  }, [hasPlaced, page.data, queryClient, instanceId]);
  // A page read after one was created shows it, or that it belongs elsewhere. The User still sees
  // what they just created until they move on.
  const apart = created.filter(
    (mailAccount) =>
      !isPlaced(mailAccount) &&
      (justCreated.includes(mailAccount.id) ||
        !page.data?.readAfterCreating.includes(mailAccount.id)),
  );
  const isFirstOfAll = typed === "" && prefix === undefined && cursors.length === 0;
  return {
    page,
    typed,
    search: setTyped,
    clearSearch: () => {
      setTyped("");
      show({ prefix: undefined, cursors: [] });
    },
    prefix,
    waiting,
    mailAccounts,
    /** Created here, and not known to be on a page that the User can turn to. */
    apart,
    keepInSight: ({ id }: MailAccount) => setJustCreated((ids) => [...ids, id]),
    pageNumber: cursors.length + 1,
    previous:
      cursors.length > 0 ? () => show({ prefix, cursors: cursors.slice(0, -1) }) : undefined,
    next: nextCursor !== null && !waiting ? () => openNext(nextCursor) : undefined,
    /** Whether a search found nothing. */
    foundNothing: isEmpty && !waiting && prefix !== undefined,
    /** Without any Mail Account there is nothing to search, page through or list. */
    isShown: !isFirstOfAll || apart.length > 0 || (page.data !== undefined && !isEmpty),
  };
}

type RowActionHandler = (action: RowAction, mailAccount: MailAccount, menu: HTMLElement) => void;

/** The search, the rows it finds and the way to its other pages. */
export function MailAccountTable({
  table,
  onAction,
}: {
  readonly table: ReturnType<typeof useMailAccountTable>;
  readonly onAction: RowActionHandler;
}) {
  const { page, mailAccounts, apart, previous, next } = table;
  const searchField = useRef<HTMLInputElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const clear = () => {
    table.clearSearch();
    // The button that was pressed goes with the search.
    searchField.current?.focus();
  };
  const row = (mailAccount: MailAccount, note?: string) => (
    <MailAccountRow
      key={mailAccount.id}
      mailAccount={mailAccount}
      note={note}
      menuContainer={frame}
      onAction={onAction}
    />
  );
  return (
    <div ref={frame} className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <InputGroup className="sm:max-w-xs">
          <InputGroupAddon>
            <Glyph name="search" />
          </InputGroupAddon>
          <InputGroupInput
            ref={searchField}
            type="search"
            aria-label="Search by address"
            placeholder="Start of an address"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            maxLength={254}
            value={table.typed}
            onChange={(event) => table.search(event.target.value)}
          />
        </InputGroup>
        <output className="empty:hidden">
          {table.waiting && page.data !== undefined && (
            <StatusMark state="loading">
              {page.fetchStatus === "paused" ? "Waiting for your connection" : "Loading"}
            </StatusMark>
          )}
        </output>
      </div>
      {apart.length + mailAccounts.length > 0 && (
        <MailAccountList>
          {apart.map((mailAccount) => row(mailAccount, "Just created"))}
          {mailAccounts.map((mailAccount) => row(mailAccount))}
        </MailAccountList>
      )}
      {page.data === undefined && <QueryState query={page} />}
      {table.foundNothing && (
        <Empty className="border">
          <EmptyHeader>
            <Text variant="title" className="wrap-anywhere">
              No address starts with “{table.prefix}”
            </Text>
            <EmptyDescription>
              A search compares the start of each address, and tells capitals apart before the @.
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button variant="outline" onClick={clear}>
              Clear search
            </Button>
          </EmptyContent>
        </Empty>
      )}
      {(previous !== undefined || page.data?.nextCursor) && (
        <Pagination>
          <Text variant="caption" numeric render={<p aria-live="polite" />}>
            Page {table.pageNumber}
          </Text>
          <PaginationContent>
            <PaginationItem>
              <PaginationPrevious
                focusableWhenDisabled
                disabled={previous === undefined}
                className="aria-disabled:opacity-50"
                onClick={previous}
              />
            </PaginationItem>
            <PaginationItem>
              <PaginationNext
                focusableWhenDisabled
                disabled={next === undefined}
                className="aria-disabled:opacity-50"
                onClick={next}
              />
            </PaginationItem>
          </PaginationContent>
        </Pagination>
      )}
    </div>
  );
}

function MailAccountList({ children }: { readonly children: ReactNode }) {
  return (
    <Ledger aria-label="Mail accounts" columns="1fr 14rem 3rem" narrowColumns="1fr 3rem">
      <LedgerHeader>
        <span>Address</span>
        <span>Storage</span>
        <span />
      </LedgerHeader>
      {children}
    </Ledger>
  );
}

function MailAccountRow({
  mailAccount,
  note,
  menuContainer,
  onAction,
}: {
  readonly mailAccount: MailAccount;
  /** Why the row is out of its place, if it is. */
  readonly note: string | undefined;
  /** Where the open menu goes: in a row, the edge of the table would cut it off. */
  readonly menuContainer: RefObject<HTMLElement | null>;
  readonly onAction: RowActionHandler;
}) {
  const { address, storageQuota } = mailAccount;
  return (
    <LedgerRow>
      <LedgerCell className="whitespace-normal">
        <Text tone="foreground" size="sm" className="wrap-anywhere">
          {address}
        </Text>
        {note !== undefined && <Text variant="caption">{note}</Text>}
        <div className="ledger-narrow-only">
          <div className="pt-1">
            <StorageUse storageQuota={storageQuota} />
          </div>
        </div>
      </LedgerCell>
      <LedgerCell className="ledger-wide-only">
        <StorageUse storageQuota={storageQuota} />
      </LedgerCell>
      <LedgerCell className="overflow-visible">
        <RowMenu mailAccount={mailAccount} container={menuContainer} onAction={onAction} />
      </LedgerCell>
    </LedgerRow>
  );
}

function RowMenu({
  mailAccount,
  container,
  onAction,
}: {
  readonly mailAccount: MailAccount;
  readonly container: RefObject<HTMLElement | null>;
  readonly onAction: RowActionHandler;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const choose = (action: RowAction) => () => {
    if (trigger.current !== null) {
      onAction(action, mailAccount, trigger.current);
    }
  };
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        ref={trigger}
        render={
          <Button variant="outline" size="icon" aria-label={`Actions: ${mailAccount.address}`} />
        }
      >
        <Glyph name="more-vertical" />
      </DropdownMenuTrigger>
      <DropdownMenuContent container={container} align="end" className="w-auto">
        <DropdownMenuItem onClick={choose("reset")}>
          <Glyph name="refresh" /> Reset password
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onClick={choose("delete")}>
          <Glyph name="trash" /> Delete mail account
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** How full a Mail Account may be before its bar warns. */
const nearlyFull = 0.9;

/** The storage that a Mail Account uses against its limit. */
function StorageUse({ storageQuota }: Pick<MailAccount, "storageQuota">) {
  const { usageBytes, effectiveLimitBytes: limit } = storageQuota;
  const used = gigabytesText(usageBytes);
  if (limit === null) {
    return (
      <Text variant="caption" numeric>
        {used}, no limit
      </Text>
    );
  }
  const share = shareOf(usageBytes, limit);
  return (
    <div className="flex flex-col gap-1">
      <Text variant="caption" numeric>
        {used} of {gigabytesText(limit)}
      </Text>
      {/* The line above says the same. */}
      <ProgressBar
        aria-hidden
        label="Storage"
        hideLabel
        value={share * 100}
        color={share >= nearlyFull ? "var(--warning)" : "ink"}
      />
    </div>
  );
}

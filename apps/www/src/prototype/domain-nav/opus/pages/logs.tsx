// PROTOTYPE (#273): shared mock page. Throwaway; never merge to main.
import { Button } from "@haku/ui/components/button";
import { Text } from "@haku/ui/components/text";
import { cn } from "@haku/ui/lib/utils";
import { useState } from "react";
import { seededInt } from "./mock-utils";
import type { DomainPageProps } from "./types";
import { NoDomains } from "./no-domains";
import { OptionSelect } from "./option-select";
import { FlushLedger, NARROW_ONLY, rowAction, WIDE_ONLY } from "../flush-ledger";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@haku/ui/components/empty";
import { LedgerCell, LedgerHeader, LedgerRow } from "@haku/ui/components/ledger";
import { Input } from "@haku/ui/components/input";
import { StatusMark } from "@haku/ui/components/status-mark";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@haku/ui/components/dialog";
import { seededPick } from "./mock-utils";
const responses = {
  Received: "250 2.0.0 Stored",
  Sent: "250 2.0.0 Accepted for delivery",
  Deferred: "451 4.7.1 Try again later",
  Refused: "550 5.1.1 Unknown recipient",
  "Sign-in failed": "535 5.7.8 Invalid credentials",
};
const outcomes = ["Received", "Sent", "Deferred", "Refused", "Sign-in failed"] as const;
function activity({ domains }: Pick<DomainPageProps, "domains">) {
  return domains
    .flatMap(({ primaryDomain: name, accounts }) =>
      accounts.length
        ? Array.from({ length: 60 }, (_, i) => {
            const seed = name + i;
            const age = Math.floor(i * i * 2.7) + seededInt(seed, 1, 6);
            const time = new Date(
              Date.UTC(2026, 5, 30, 23, 59 - age, seededInt(seed, 0, 59)),
            ).toISOString();
            const outcome =
              outcomes[(i + seededInt(name, 0, 4)) % 9] ?? (i % 2 ? "Received" : "Sent");
            const local = seededPick(seed, accounts);
            const remote = seededPick(seed + "r", [
              "jo@cedar.co",
              "billing@ink.io",
              "li@pine.dev",
              "ops@signal.org",
              "lena@bay.co",
              "alerts@code.dev",
            ]);
            const login = outcome === "Sign-in failed";
            return {
              name,
              age,
              time,
              outcome,
              from: login ? "192.0.2." + (i + 1) : outcome === "Received" ? remote : local,
              to: outcome === "Received" || login ? local : remote,
              size: login ? "—" : seededInt(seed, 3, 480) + " KB",
              login,
              id: seed,
            };
          })
        : [],
    )
    .sort((a, b) => b.time.localeCompare(a.time));
}
type Activity = ReturnType<typeof activity>[number];

export function LogsPage({ domains, onAddDomain }: DomainPageProps) {
  return domains.length ? (
    <Logs domains={domains} />
  ) : (
    <NoDomains reason="Add a domain to see its activity." onAddDomain={onAddDomain} />
  );
}
function outcomeState({ outcome }: Activity) {
  if (outcome === "Deferred") return "warning";
  return outcome === "Refused" || outcome === "Sign-in failed" ? "error" : "success";
}

/** When something happened, to the second. */
const stampOf = ({ time }: Activity) => `Jun ${time.slice(8, 10)} ${time.slice(11, 19)}`;

function Logs({ domains }: Pick<DomainPageProps, "domains">) {
  const [opened, setOpened] = useState<Activity | null>(null);
  const [query, setQuery] = useState("");
  const [result, setResult] = useState("All outcomes");
  const [range, setRange] = useState("Last 24h");
  const [limit, setLimit] = useState(30);
  const multiple = domains.length > 1;
  const rows = activity({ domains }).filter(
    (r) =>
      (result === "All outcomes" || r.outcome === result) &&
      r.age < (range === "Last 24h" ? 1440 : range === "Last hour" ? 60 : 10080) &&
      [r.from, r.to].some((a) => a.toLowerCase().includes(query.trim().toLowerCase())),
  );
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap gap-2">
        <Input
          type="search"
          className="min-w-40 flex-1"
          aria-label="Search addresses"
          placeholder="Search addresses"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <OptionSelect
          label="Outcome"
          options={["All outcomes", ...outcomes]}
          value={result}
          change={setResult}
        />
        <OptionSelect
          label="Time"
          options={["Last hour", "Last 24h", "Last 7d"]}
          value={range}
          change={setRange}
        />
      </div>
      {rows.length === 0 ? (
        <Empty className="border border-dashed border-border p-8">
          <EmptyHeader>
            <EmptyTitle>No activity matches</EmptyTitle>
            <EmptyDescription>
              Nothing in this time matches the search and outcome.
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button
              variant="outline"
              onClick={() => {
                setQuery("");
                setResult("All outcomes");
                setRange("Last 7d");
              }}
            >
              Clear filters
            </Button>
          </EmptyContent>
        </Empty>
      ) : (
        <FlushLedger
          columns={multiple ? "8rem 1fr 1fr 1fr 9rem" : "8rem 1fr 1fr 9rem"}
          narrowColumns="1fr auto"
        >
          <LedgerHeader>
            {["Time (UTC)", ...(multiple ? ["Domain"] : []), "From", "To", "Outcome"].map(
              (heading) => (
                <Text key={heading} render={<span />} size="xs" tone="muted">
                  {heading}
                </Text>
              ),
            )}
          </LedgerHeader>
          {rows.slice(0, limit).map((r) => (
            <LedgerRow key={r.id} {...rowAction(() => setOpened(r))}>
              <Text render={<LedgerCell className={WIDE_ONLY} />} size="xs" numeric tone="muted">
                {stampOf(r)}
              </Text>
              {multiple && (
                <Text render={<LedgerCell className={WIDE_ONLY} />} size="xs">
                  {r.name}
                </Text>
              )}
              <LedgerCell>
                <Text render={<div />} size="xs" className="truncate">
                  {r.from}
                </Text>
                <Text variant="caption" render={<div />} className={cn("truncate", NARROW_ONLY)}>
                  to {r.to}
                </Text>
                <Text variant="caption" numeric render={<div />} className={NARROW_ONLY}>
                  {stampOf(r)}
                </Text>
              </LedgerCell>
              <Text render={<LedgerCell className={WIDE_ONLY} />} size="xs">
                {r.to}
              </Text>
              <LedgerCell>
                <StatusMark state={outcomeState(r)}>{r.outcome}</StatusMark>
              </LedgerCell>
            </LedgerRow>
          ))}
        </FlushLedger>
      )}
      <ActivityDialog activity={opened} onClose={() => setOpened(null)} />
      {rows.length > limit && (
        <Button className="self-center" variant="outline" onClick={() => setLimit(limit + 30)}>
          Show more
        </Button>
      )}
    </div>
  );
}

function ActivityDialog({
  activity: r,
  onClose,
}: {
  activity: Activity | null;
  onClose: () => void;
}) {
  return (
    <Dialog open={r !== null} onOpenChange={(open) => !open && onClose()}>
      {r && (
        <DialogContent className="wrap-anywhere">
          <DialogTitle>{r.outcome}</DialogTitle>
          <DialogDescription>
            {stampOf(r)} UTC · {r.name}
          </DialogDescription>
          <Text size="sm">
            From · {r.from}
            <br />
            To · {r.to}
            <br />
            Size · {r.size}
          </Text>
          <Text variant="title">{r.login ? "Sign-in" : "Delivery"} timeline</Text>
          <ol>
            {[
              r.login
                ? "Authentication attempted"
                : r.outcome === "Received"
                  ? "Incoming connection"
                  : "Submission accepted",
              r.outcome,
            ].map((step, i) => (
              <li key={step}>
                <Text size="sm">
                  {new Date(Date.parse(r.time) - (1 - i) * 1000).toISOString().slice(11, 19)} ·{" "}
                  {step}
                </Text>
              </li>
            ))}
          </ol>
          <Text variant="caption">
            {r.login || r.outcome === "Received" ? "SMTP response" : "Remote SMTP response"}
          </Text>
          <Text size="sm">{responses[r.outcome]}</Text>
        </DialogContent>
      )}
    </Dialog>
  );
}

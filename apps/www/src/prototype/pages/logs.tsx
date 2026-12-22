// PROTOTYPE (#273): shared mock page. Throwaway; never merge to main.
import { Button } from "@haku/ui/components/button";
import { Empty, EmptyArt, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "@haku/ui/components/empty";
import { Glyph } from "@haku/ui/components/glyph";
import { Input } from "@haku/ui/components/input";
import { SegmentedControl } from "@haku/ui/components/segmented-control";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@haku/ui/components/select";
import { type StatusState } from "@haku/ui/components/status-glyph";
import { StatusMark } from "@haku/ui/components/status-mark";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@haku/ui/components/table";
import { Text } from "@haku/ui/components/text";
import { Fragment, useMemo, useState } from "react";
import { domainsScopeKey, seededHex, seededInt, seededPick } from "./mock-utils";
import type { DomainPageProps, PageDomain } from "./types";

type LogOutcome = "received" | "sent" | "deferred" | "refused" | "sign-in failed";
type TimeWindow = "1h" | "24h" | "7d";

interface TimelineStep {
  at: string;
  label: string;
  state: StatusState;
}

interface LogEntry {
  id: string;
  requestId: string;
  minutesAgo: number;
  timeLabel: string;
  primaryDomain: string;
  direction: "Inbound" | "Outbound" | "Auth";
  from: string;
  to: string;
  outcome: LogOutcome;
  smtpResponse: string;
  sizeLabel: string;
  timeline: readonly TimelineStep[];
}

const TIME_OPTIONS = [
  { value: "1h", label: "1h" },
  { value: "24h", label: "24h" },
  { value: "7d", label: "7d" },
];

const MAX_MINUTES: Record<TimeWindow, number> = {
  "1h": 60,
  "24h": 60 * 24,
  "7d": 60 * 24 * 7,
};

const OUTCOME_STATE: Record<LogOutcome, StatusState> = {
  received: "success",
  sent: "success",
  deferred: "warning",
  refused: "error",
  "sign-in failed": "error",
};

const OUTCOME_LABEL: Record<LogOutcome, string> = {
  received: "Received",
  sent: "Sent",
  deferred: "Deferred",
  refused: "Refused",
  "sign-in failed": "Sign-in failed",
};

const EXTERNAL_PEERS = [
  "billing@stripe.com",
  "notifications@github.com",
  "alex@northwind.io",
  "ops@fastmail.example",
  "receipts@linear.app",
  "support@partner.org",
  "noreply@cloudflare.com",
  "marta@studio.design",
] as const;

const MINUTES_SLOTS = [
  4, 11, 23, 38, 52, 85, 140, 215, 340, 510, 780, 1120, 1890, 3120, 5400, 8200,
] as const;

function formatMinutesAgo(minutesAgo: number): string {
  if (minutesAgo < 60) return `${minutesAgo}m ago`;
  if (minutesAgo < 60 * 24) return `${Math.floor(minutesAgo / 60)}h ago`;
  return `${Math.floor(minutesAgo / (60 * 24))}d ago`;
}

function buildLogs(domains: readonly PageDomain[]): LogEntry[] {
  const outcomes: readonly LogOutcome[] = [
    "received",
    "sent",
    "received",
    "sent",
    "deferred",
    "received",
    "refused",
    "sent",
    "sign-in failed",
    "received",
    "sent",
    "deferred",
  ];

  const entries: LogEntry[] = [];
  for (const domain of domains) {
    const localAccounts =
      domain.accounts.length > 0 ? domain.accounts : [`postmaster@${domain.primaryDomain}`];
    const perDomainCount = domains.length > 1 ? 8 : 14;

    for (let i = 0; i < perDomainCount; i += 1) {
      const seed = `${domain.primaryDomain}:log:${i}`;
      const outcome = outcomes[seededInt(`${seed}:out`, 0, outcomes.length - 1)]!;
      const local = seededPick(`${seed}:local`, localAccounts);
      const external = seededPick(`${seed}:ext`, EXTERNAL_PEERS);
      const baseMinutes = MINUTES_SLOTS[i % MINUTES_SLOTS.length]!;
      const minutesAgo = baseMinutes + seededInt(`${seed}:jitter`, 0, 9);
      const requestId = `req_${seededHex(`${seed}:req`, 10)}`;
      const sizeKb = (seededInt(`${seed}:size`, 18, 480) / 10).toFixed(1);

      if (outcome === "received") {
        entries.push({
          id: `${domain.primaryDomain}-${i}`,
          requestId,
          minutesAgo,
          timeLabel: formatMinutesAgo(minutesAgo),
          primaryDomain: domain.primaryDomain,
          direction: "Inbound",
          from: external,
          to: local,
          outcome,
          smtpResponse: `250 2.0.0 Ok: stored as ${seededHex(`${seed}:msg`, 8)}`,
          sizeLabel: `${sizeKb} KB`,
          timeline: [
            { at: "+0 ms", label: "Accepted by Edge (TLS 1.3)", state: "success" },
            { at: "+18 ms", label: "SPF and DKIM checked", state: "success" },
            { at: "+42 ms", label: "Stored in INBOX", state: "success" },
          ],
        });
      } else if (outcome === "sent") {
        entries.push({
          id: `${domain.primaryDomain}-${i}`,
          requestId,
          minutesAgo,
          timeLabel: formatMinutesAgo(minutesAgo),
          primaryDomain: domain.primaryDomain,
          direction: "Outbound",
          from: local,
          to: external,
          outcome,
          smtpResponse: `250 2.0.0 Ok: queued as ${seededHex(`${seed}:q`, 8).toUpperCase()}`,
          sizeLabel: `${sizeKb} KB`,
          timeline: [
            { at: "+0 ms", label: "Submission accepted", state: "success" },
            { at: "+35 ms", label: "DKIM signed and queued", state: "success" },
            { at: "+310 ms", label: "Accepted by remote MX", state: "success" },
          ],
        });
      } else if (outcome === "deferred") {
        entries.push({
          id: `${domain.primaryDomain}-${i}`,
          requestId,
          minutesAgo,
          timeLabel: formatMinutesAgo(minutesAgo),
          primaryDomain: domain.primaryDomain,
          direction: "Outbound",
          from: local,
          to: external,
          outcome,
          smtpResponse: "451 4.7.1 Greylisted, try again later",
          sizeLabel: `${sizeKb} KB`,
          timeline: [
            { at: "+0 ms", label: "Submission accepted", state: "success" },
            { at: "+40 ms", label: "DKIM signed and queued", state: "success" },
            { at: "+620 ms", label: "Deferred by remote MX; retry scheduled in 15m", state: "warning" },
          ],
        });
      } else if (outcome === "refused") {
        entries.push({
          id: `${domain.primaryDomain}-${i}`,
          requestId,
          minutesAgo,
          timeLabel: formatMinutesAgo(minutesAgo),
          primaryDomain: domain.primaryDomain,
          direction: "Outbound",
          from: local,
          to: `unknown@${external.split("@")[1] ?? "example.com"}`,
          outcome,
          smtpResponse: "550 5.1.1 Recipient address rejected: user unknown",
          sizeLabel: `${sizeKb} KB`,
          timeline: [
            { at: "+0 ms", label: "Submission accepted", state: "success" },
            { at: "+28 ms", label: "DKIM signed and queued", state: "success" },
            { at: "+410 ms", label: "Refused at RCPT TO; Failure notice stored", state: "error" },
          ],
        });
      } else {
        entries.push({
          id: `${domain.primaryDomain}-${i}`,
          requestId,
          minutesAgo,
          timeLabel: formatMinutesAgo(minutesAgo),
          primaryDomain: domain.primaryDomain,
          direction: "Auth",
          from: local,
          to: "IMAP / SMTP",
          outcome,
          smtpResponse: "535 5.7.8 Authentication credentials invalid",
          sizeLabel: "—",
          timeline: [
            { at: "+0 ms", label: "Connection opened (TLS 1.3)", state: "neutral" },
            { at: "+14 ms", label: "Password rejected for mail account", state: "error" },
          ],
        });
      }
    }
  }

  return entries.sort((a, b) => a.minutesAgo - b.minutesAgo);
}

function LogsBody({ domains }: DomainPageProps) {
  const [query, setQuery] = useState("");
  const [outcomeFilter, setOutcomeFilter] = useState("all");
  const [timeWindow, setTimeWindow] = useState<TimeWindow>("24h");
  const [domainFilter, setDomainFilter] = useState("all");
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const multiDomain = domains.length > 1;
  const allEntries = useMemo(() => buildLogs(domains), [domains]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const maxMin = MAX_MINUTES[timeWindow];
    return allEntries.filter((entry) => {
      if (entry.minutesAgo > maxMin) return false;
      if (outcomeFilter !== "all" && entry.outcome !== outcomeFilter) return false;
      if (multiDomain && domainFilter !== "all" && entry.primaryDomain !== domainFilter) {
        return false;
      }
      if (q) {
        const hay = `${entry.from} ${entry.to} ${entry.smtpResponse} ${entry.requestId}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [allEntries, query, outcomeFilter, timeWindow, multiDomain, domainFilter]);

  const hasFilters =
    query.trim() !== "" ||
    outcomeFilter !== "all" ||
    timeWindow !== "24h" ||
    (multiDomain && domainFilter !== "all");

  if (domains.length === 0) {
    return (
      <Empty className="border border-dashed border-border p-10">
        <EmptyArt variant="mail" />
        <EmptyHeader>
          <EmptyTitle>No domains yet</EmptyTitle>
          <EmptyDescription>
            Add a domain to inspect delivery outcomes and sign-in attempts.
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  const colSpan = multiDomain ? 6 : 5;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-48 flex-1">
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search address, SMTP code or Request ID"
            aria-label="Search logs"
          />
        </div>
        <Select value={outcomeFilter} onValueChange={(v) => setOutcomeFilter(v ?? "all")}>
          <SelectTrigger className="w-40" aria-label="Filter by outcome">
            <SelectValue>
              {outcomeFilter === "all" ? "All outcomes" : OUTCOME_LABEL[outcomeFilter as LogOutcome]}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All outcomes</SelectItem>
            <SelectItem value="received">Received</SelectItem>
            <SelectItem value="sent">Sent</SelectItem>
            <SelectItem value="deferred">Deferred</SelectItem>
            <SelectItem value="refused">Refused</SelectItem>
            <SelectItem value="sign-in failed">Sign-in failed</SelectItem>
          </SelectContent>
        </Select>
        {multiDomain && (
          <Select value={domainFilter} onValueChange={(v) => setDomainFilter(v ?? "all")}>
            <SelectTrigger className="w-44" aria-label="Filter by domain">
              <SelectValue>{domainFilter === "all" ? "All domains" : domainFilter}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All domains</SelectItem>
              {domains.map((d) => (
                <SelectItem key={d.primaryDomain} value={d.primaryDomain}>
                  {d.primaryDomain}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        <SegmentedControl
          aria-label="Time window"
          options={TIME_OPTIONS}
          value={timeWindow}
          onValueChange={(value) => {
            if (value === "1h" || value === "24h" || value === "7d") {
              setTimeWindow(value);
            }
          }}
        />
      </div>

      {filtered.length === 0 ? (
        <Empty className="border border-border p-8">
          <EmptyHeader>
            <EmptyTitle>No matching activity</EmptyTitle>
            <EmptyDescription>
              Try a wider time window or clear the active filters.
            </EmptyDescription>
          </EmptyHeader>
          {hasFilters && (
            <EmptyContent>
              <Button
                variant="outline"
                onClick={() => {
                  setQuery("");
                  setOutcomeFilter("all");
                  setTimeWindow("24h");
                  setDomainFilter("all");
                }}
              >
                Clear filters
              </Button>
            </EmptyContent>
          )}
        </Empty>
      ) : (
        <div className="border border-border bg-card lit-edge">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-8" aria-label="Details" />
                <TableHead>Time</TableHead>
                {multiDomain && <TableHead>Domain</TableHead>}
                <TableHead>From</TableHead>
                <TableHead>To</TableHead>
                <TableHead>Outcome</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.map((entry) => {
                const isExpanded = expandedId === entry.id;
                return (
                  <Fragment key={entry.id}>
                    <TableRow
                      data-state={isExpanded ? "selected" : undefined}
                      className="cursor-pointer"
                      onClick={() => setExpandedId(isExpanded ? null : entry.id)}
                    >
                      <TableCell className="w-8 pr-0">
                        <Button
                          variant="outline"
                          size="icon-xs"
                          aria-expanded={isExpanded}
                          aria-label={isExpanded ? "Collapse log details" : "Expand log details"}
                          onClick={(e) => {
                            e.stopPropagation();
                            setExpandedId(isExpanded ? null : entry.id);
                          }}
                        >
                          <Glyph name={isExpanded ? "chevron-down" : "caret-right"} />
                        </Button>
                      </TableCell>
                      <TableCell>
                        <Text variant="caption" numeric>
                          {entry.timeLabel}
                        </Text>
                      </TableCell>
                      {multiDomain && (
                        <TableCell>
                          <Text variant="caption">{entry.primaryDomain}</Text>
                        </TableCell>
                      )}
                      <TableCell className="max-w-48 truncate">
                        <Text size="xs" tone="foreground">
                          {entry.from}
                        </Text>
                      </TableCell>
                      <TableCell className="max-w-48 truncate">
                        <Text size="xs" tone="muted">
                          {entry.to}
                        </Text>
                      </TableCell>
                      <TableCell>
                        <StatusMark state={OUTCOME_STATE[entry.outcome]}>
                          {OUTCOME_LABEL[entry.outcome]}
                        </StatusMark>
                      </TableCell>
                    </TableRow>
                    {isExpanded && (
                      <TableRow className="bg-muted/30 hover:bg-muted/30">
                        <TableCell colSpan={colSpan} className="whitespace-normal p-4">
                          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                            <div className="flex flex-col gap-2">
                              <Text variant="label">Delivery timeline</Text>
                              <ol className="flex flex-col gap-2">
                                {entry.timeline.map((step, index) => (
                                  <li key={index} className="flex items-center gap-3">
                                    <Text variant="caption" numeric className="w-16 shrink-0">
                                      {step.at}
                                    </Text>
                                    <StatusMark state={step.state}>{step.label}</StatusMark>
                                  </li>
                                ))}
                              </ol>
                            </div>
                            <div className="flex flex-col gap-3">
                              <div className="flex flex-col gap-1">
                                <Text variant="label">Remote SMTP response</Text>
                                <Text variant="code" className="break-all">
                                  {entry.smtpResponse}
                                </Text>
                              </div>
                              <div className="flex flex-wrap gap-6">
                                <div className="flex flex-col gap-0.5">
                                  <Text variant="label">Size</Text>
                                  <Text size="xs" numeric>
                                    {entry.sizeLabel}
                                  </Text>
                                </div>
                                <div className="flex flex-col gap-0.5">
                                  <Text variant="label">Direction</Text>
                                  <Text size="xs">{entry.direction}</Text>
                                </div>
                                <div className="flex flex-col gap-0.5">
                                  <Text variant="label">Request ID</Text>
                                  <Text variant="code">{entry.requestId}</Text>
                                </div>
                              </div>
                            </div>
                          </div>
                        </TableCell>
                      </TableRow>
                    )}
                  </Fragment>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}

/** Page body only: the navigation shell draws the page title. */
export function LogsPage({ domains }: DomainPageProps) {
  return <LogsBody key={domainsScopeKey(domains, "logs")} domains={domains} />;
}

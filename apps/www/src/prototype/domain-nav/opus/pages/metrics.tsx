// PROTOTYPE (#273): shared mock page. Throwaway; never merge to main.
import { SegmentedControl } from "@haku/ui/components/segmented-control";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@haku/ui/components/table";
import { Text } from "@haku/ui/components/text";
import { cn } from "@haku/ui/lib/utils";
import { useState } from "react";
import { seededInt } from "./mock-utils";
import { NoDomains } from "./no-domains";
import type { DomainPageProps } from "./types";
import { BarChart } from "@haku/ui/components/bar-chart";
import { formatCount, formatStored } from "./mock-utils";

export function MetricsPage({ domains, onAddDomain }: DomainPageProps) {
  return domains.length ? (
    <Metrics domains={domains} />
  ) : (
    <NoDomains reason="Add a domain to see its mail." onAddDomain={onAddDomain} />
  );
}
type Counts = { received: number; sent: number; refused: number; storage: number };
function sum(rows: Counts[]) {
  return rows.reduce(
    (a, b) => ({
      received: a.received + b.received,
      sent: a.sent + b.sent,
      refused: a.refused + b.refused,
      storage: a.storage + b.storage,
    }),
    { received: 0, sent: 0, refused: 0, storage: 0 },
  );
}
/** The columns after the name. The last two fold under the name on a phone. */
const FIGURES = [
  { key: "received", label: "Received", format: formatCount },
  { key: "sent", label: "Sent", format: formatCount },
  { key: "refused", label: "Refused", format: formatCount },
  { key: "storage", label: "Storage", format: formatStored },
] as const;

function Breakdown({ title, rows }: { title: string; rows: (Counts & { name: string })[] }) {
  const folded = (index: number) => (index > 1 ? "hidden sm:table-cell" : "");
  return (
    <Table className="table-fixed">
      <TableHeader>
        <TableRow>
          <TableHead className="w-1/2 pl-0 sm:w-2/5">{title}</TableHead>
          {FIGURES.map(({ key, label }, index) => (
            <TableHead key={key} className={cn("text-right last:pr-0", folded(index))}>
              {label}
            </TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row) => (
          <TableRow key={row.name}>
            <TableCell className="pl-0">
              <Text size="xs" tone="foreground" render={<div />} className="truncate">
                {row.name}
              </Text>
              <Text variant="caption" render={<div />} className="sm:hidden">
                {row.refused} refused · {formatStored(row.storage)}
              </Text>
            </TableCell>
            {FIGURES.map(({ key, format }, index) => (
              <TableCell key={key} className={cn("text-right last:pr-0", folded(index))}>
                <Text numeric size="xs" render={<span />}>
                  {format(row[key])}
                </Text>
              </TableCell>
            ))}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
const PERIODS = [
  { value: "24h", label: "24h" },
  { value: "7d", label: "7d" },
  { value: "30d", label: "30d" },
];
function Metrics({ domains }: Pick<DomainPageProps, "domains">) {
  const [period, setPeriod] = useState("7d");
  const hours = period === "24h";
  const labels = Array.from({ length: parseInt(period) }, (_, i) =>
    hours ? String(i).padStart(2, "0") + ":00" : "Jun " + (31 - parseInt(period) + i),
  );
  const groups = domains.map((d) => {
    const accounts = d.accounts.map((name) => {
      const scale = seededInt(name, 2, 12);
      const points = labels.map((label) => {
        const seed = name + label;
        const volume = hours ? scale : scale * 20;
        return {
          received: seededInt(seed, 1, volume),
          sent: seededInt(seed + "s", 0, Math.floor(volume * 0.6)),
          refused: seededInt(seed + "r", 0, hours ? 1 : 6),
          storage: 0,
        };
      });
      return { name, points, ...sum(points), storage: d.storedMb[name] ?? 0 };
    });
    return { name: d.primaryDomain, accounts, ...sum(accounts) };
  });
  const accounts = groups.flatMap((g) => g.accounts);
  const total = sum(groups);
  return (
    <div className="flex min-w-0 flex-col gap-6">
      {/* The control fades its colours, and the choice must simply change. */}
      <SegmentedControl
        aria-label="Period"
        className="-ml-2 **:transition-none"
        options={PERIODS}
        value={period}
        onValueChange={(next) => {
          if (typeof next === "string") setPeriod(next);
        }}
      />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {Object.entries({
          Received: total.received,
          Sent: total.sent,
          Refused: total.refused,
          "Storage used": total.storage,
        }).map(([label, n]) => (
          <div className="flex flex-col gap-1" key={label}>
            <Text variant="caption">{label}</Text>
            <Text variant="stat" numeric>
              {label === "Storage used" ? formatStored(n) : formatCount(n)}
            </Text>
          </div>
        ))}
      </div>
      <BarChart
        label={"Messages · " + period}
        animate={false}
        labelEvery={Math.ceil(labels.length / 5)}
        data={labels.map((label, i) => ({
          label,
          values: sum(accounts.flatMap((a) => a.points.slice(i, i + 1))),
        }))}
        series={[
          { key: "received", label: "Received", color: "var(--chart-1)" },
          { key: "sent", label: "Sent", color: "var(--chart-3)" },
        ]}
      />
      {groups.length > 1 && <Breakdown title="Domain" rows={groups} />}
      {accounts.length ? (
        <Breakdown
          title="Top mail accounts"
          rows={accounts.sort((a, b) => b.received + b.sent - a.received - a.sent).slice(0, 5)}
        />
      ) : (
        <Text variant="muted">No mail accounts</Text>
      )}
    </div>
  );
}

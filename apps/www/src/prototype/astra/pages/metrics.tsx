// PROTOTYPE (#273): shared mock page. Throwaway; never merge to main.
import { Button } from "@haku/ui/components/button";
import { Text } from "@haku/ui/components/text";
import { useState } from "react";
import { useDomainChoice } from "./domain-choice";
import { domainsScopeKey, seededInt } from "./mock-utils";
import type { DomainPageProps } from "./types";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectItem,
  SelectContent,
} from "@haku/ui/components/select";
import { BarChart } from "@haku/ui/components/bar-chart";
import { formatCount } from "./mock-utils";

export function Filter({
  label,
  value,
  options,
  change,
}: {
  label: string;
  value: string;
  options: readonly string[];
  change: (v: string) => void;
}) {
  return (
    <Select
      value={value}
      onValueChange={(v) => {
        if (v) change(v);
      }}
    >
      <SelectTrigger aria-label={label}>
        <SelectValue>{value}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        {options.map((o) => (
          <SelectItem key={o} value={o}>
            {o}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
export function DomainFilter({
  domains,
  value,
  change,
}: DomainPageProps & { value: string; change: (v: string) => void }) {
  return domains.length > 1 ? (
    <Filter
      label="Domain"
      options={["All domains", ...domains.map((d) => d.primaryDomain)]}
      value={value}
      change={change}
    />
  ) : null;
}
export function MetricsPage({ domains }: DomainPageProps) {
  return domains.length ? (
    <Metrics key={domainsScopeKey(domains)} domains={domains} />
  ) : (
    <Text variant="muted">Add a domain to see metrics.</Text>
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
function breakdown(title: string, rows: (Counts & { name: string })[]) {
  return (
    <table className="w-full text-right">
      <thead>
        <tr>
          {[title, "Received", "Sent", "Refused", "Storage"].map((label, i) => (
            <th key={label} className={i === 0 ? "text-left" : i > 2 ? "hidden sm:table-cell" : ""}>
              <Text variant="caption">{label}</Text>
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.name} className="border-t">
            <th scope="row" className="py-2 text-left">
              <Text size="xs" className="wrap-anywhere">
                {row.name}
              </Text>
              <Text variant="caption" className="block sm:hidden">
                {row.refused} refused · {row.storage} MB
              </Text>
            </th>
            {[row.received, row.sent, row.refused, row.storage].map((n, i) => (
              <td key={i} className={i > 1 ? "hidden sm:table-cell" : "pl-2"}>
                <Text numeric size="xs">
                  {formatCount(n)}
                  {i === 3 ? " MB" : ""}
                </Text>
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
function Metrics({ domains }: DomainPageProps) {
  const [domain, setDomain] = useDomainChoice();
  const [period, setPeriod] = useState("7d");
  const hours = period === "24h";
  const labels = Array.from({ length: parseInt(period) }, (_, i) =>
    hours ? String(i).padStart(2, "0") + ":00" : "Jun " + (31 - parseInt(period) + i),
  );
  const groups = domains
    .filter((d) => domain === "All domains" || d.primaryDomain === domain)
    .map((d) => {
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
        return { name, points, ...sum(points), storage: seededInt(name, 50, 960) };
      });
      return { name: d.primaryDomain, accounts, ...sum(accounts) };
    });
  const accounts = groups.flatMap((g) => g.accounts);
  const total = sum(groups);
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-2">
          {["24h", "7d", "30d"].map((p) => (
            <Button
              key={p}
              aria-pressed={period === p}
              variant={period === p ? "default" : "outline"}
              onClick={() => setPeriod(p)}
            >
              {p}
            </Button>
          ))}
        </div>
        <DomainFilter domains={domains} value={domain} change={setDomain} />
      </div>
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
              {formatCount(n)}
              {label === "Storage used" ? " MB" : ""}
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
      {groups.length > 1 && breakdown("Domain", groups)}
      {accounts.length ? (
        breakdown(
          "Top mail accounts",
          accounts.sort((a, b) => b.received + b.sent - a.received - a.sent).slice(0, 5),
        )
      ) : (
        <Text variant="muted">No mail accounts</Text>
      )}
    </div>
  );
}

// PROTOTYPE (#273): shared mock page. Throwaway; never merge to main.
import { BarChart, type BarChartDatum } from "@haku/ui/components/bar-chart";
import { Empty, EmptyArt, EmptyDescription, EmptyHeader, EmptyTitle } from "@haku/ui/components/empty";
import { SegmentedControl } from "@haku/ui/components/segmented-control";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@haku/ui/components/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@haku/ui/components/table";
import { Text } from "@haku/ui/components/text";
import { useMemo, useState } from "react";
import {
  domainsScopeKey,
  formatCount,
  formatStorageGb,
  formatStorageMb,
  seededInt,
} from "./mock-utils";
import type { DomainPageProps, PageDomain } from "./types";

type TimeRange = "24h" | "7d" | "30d";

const RANGE_OPTIONS = [
  { value: "24h", label: "24h" },
  { value: "7d", label: "7d" },
  { value: "30d", label: "30d" },
];

const BUCKET_LABELS: Record<TimeRange, readonly string[]> = {
  "24h": ["00:00", "02:00", "04:00", "06:00", "08:00", "10:00", "12:00", "14:00", "16:00", "18:00", "20:00", "22:00"],
  "7d": ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"],
  "30d": [
    "Nov 19",
    "Nov 21",
    "Nov 23",
    "Nov 25",
    "Nov 27",
    "Nov 29",
    "Dec 01",
    "Dec 03",
    "Dec 05",
    "Dec 07",
    "Dec 09",
    "Dec 11",
    "Dec 13",
    "Dec 15",
    "Dec 17",
  ],
};

interface DomainMetricsRow {
  domain: PageDomain;
  received: number;
  sent: number;
  refused: number;
  usedGb: number;
  quotaGb: number;
}

interface AccountMetricsRow {
  address: string;
  primaryDomain: string;
  received: number;
  sent: number;
  usedMb: number;
}

/** Everything sums from the same per-account buckets, so the charts, totals and tables agree. */
function buildMetrics(activeDomains: readonly PageDomain[], range: TimeRange) {
  const labels = BUCKET_LABELS[range];
  const factor = range === "24h" ? 0.15 : range === "7d" ? 1 : 2;
  const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);
  const bucket = (key: string, min: number, max: number) =>
    labels.map((_, idx) => Math.round(seededInt(`${key}:${range}:${idx}`, min, max) * factor));

  const perDomain = activeDomains.map((domain) => {
    const accounts = domain.accounts.map((address) => ({
      address,
      received: bucket(`${address}:rec`, 6, 38),
      sent: bucket(`${address}:sent`, 3, 22),
      usedMb: seededInt(`${address}:usedMb`, 45, 2400),
    }));
    const refused = bucket(`${domain.primaryDomain}:ref`, 0, 7);
    const usedGb = Number((sum(accounts.map((a) => a.usedMb)) / 1024).toFixed(1));
    const quotaGb = Math.max(10, Math.ceil((usedGb * 1.6) / 5) * 5);
    return { domain, accounts, refused, usedGb, quotaGb };
  });
  const allAccounts = perDomain.flatMap((d) => d.accounts);

  const volumeSeries: BarChartDatum[] = labels.map((label, idx) => ({
    label,
    values: {
      received: sum(allAccounts.map((a) => a.received[idx] ?? 0)),
      sent: sum(allAccounts.map((a) => a.sent[idx] ?? 0)),
    },
  }));
  const refusedSeries: BarChartDatum[] = labels.map((label, idx) => ({
    label,
    values: { refused: sum(perDomain.map((d) => d.refused[idx] ?? 0)) },
  }));

  const domainRows: DomainMetricsRow[] = perDomain.map((d) => ({
    domain: d.domain,
    received: sum(d.accounts.flatMap((a) => a.received)),
    sent: sum(d.accounts.flatMap((a) => a.sent)),
    refused: sum(d.refused),
    usedGb: d.usedGb,
    quotaGb: d.quotaGb,
  }));
  const accountRows: AccountMetricsRow[] = perDomain
    .flatMap((d) =>
      d.accounts.map((a) => ({
        address: a.address,
        primaryDomain: d.domain.primaryDomain,
        received: sum(a.received),
        sent: sum(a.sent),
        usedMb: a.usedMb,
      })),
    )
    .sort((a, b) => b.received + b.sent - (a.received + a.sent))
    .slice(0, 8);

  return {
    volumeSeries,
    refusedSeries,
    domainRows,
    accountRows,
    totalReceived: sum(domainRows.map((row) => row.received)),
    totalSent: sum(domainRows.map((row) => row.sent)),
    totalRefused: sum(domainRows.map((row) => row.refused)),
    totalUsedGb: Number(sum(domainRows.map((row) => row.usedGb)).toFixed(1)),
    totalQuotaGb: sum(domainRows.map((row) => row.quotaGb)),
  };
}

function MetricsBody({ domains }: DomainPageProps) {
  const [range, setRange] = useState<TimeRange>("7d");
  const [domainFilter, setDomainFilter] = useState("all");

  const multiDomain = domains.length > 1;
  const activeDomains = useMemo(() => {
    if (!multiDomain || domainFilter === "all") return domains;
    const match = domains.find((d) => d.primaryDomain === domainFilter);
    return match ? [match] : domains;
  }, [domains, multiDomain, domainFilter]);

  const metrics = useMemo(() => buildMetrics(activeDomains, range), [activeDomains, range]);
  const showDomainColumn = multiDomain && domainFilter === "all";

  if (domains.length === 0) {
    return (
      <Empty className="border border-dashed border-border p-10">
        <EmptyArt variant="mail" />
        <EmptyHeader>
          <EmptyTitle>No domains yet</EmptyTitle>
          <EmptyDescription>
            Add a domain to see message volume, refusals and storage usage.
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SegmentedControl
          aria-label="Time range"
          options={RANGE_OPTIONS}
          value={range}
          onValueChange={(value) => {
            if (value === "24h" || value === "7d" || value === "30d") {
              setRange(value);
            }
          }}
        />
        {multiDomain && (
          <Select value={domainFilter} onValueChange={(value) => setDomainFilter(value ?? "all")}>
            <SelectTrigger className="w-48" aria-label="Filter by domain">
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
      </div>

      <div className="grid grid-cols-2 divide-y border border-border bg-card lit-edge sm:grid-cols-4 sm:divide-x sm:divide-y-0">
        <div className="flex flex-col gap-1 p-4">
          <Text variant="label">Messages received</Text>
          <Text variant="stat" size="lg" numeric>
            {formatCount(metrics.totalReceived)}
          </Text>
        </div>
        <div className="flex flex-col gap-1 p-4">
          <Text variant="label">Messages sent</Text>
          <Text variant="stat" size="lg" numeric>
            {formatCount(metrics.totalSent)}
          </Text>
        </div>
        <div className="flex flex-col gap-1 p-4">
          <Text variant="label">Messages refused</Text>
          <Text
            variant="stat"
            size="lg"
            numeric
            tone={metrics.totalRefused > 0 ? "warning" : "foreground"}
          >
            {formatCount(metrics.totalRefused)}
          </Text>
        </div>
        <div className="flex flex-col gap-1 p-4">
          <Text variant="label">Storage used</Text>
          <Text variant="stat" size="lg" numeric>
            {formatStorageGb(metrics.totalUsedGb)}
          </Text>
          <Text variant="caption" numeric>
            of {formatStorageGb(metrics.totalQuotaGb)} Storage Quota
          </Text>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <section className="flex flex-col gap-3 border border-border bg-card p-4 lit-edge lg:col-span-2">
          <Text variant="heading" level={2}>
            Messages received and sent
          </Text>
          <BarChart
            label={`Messages received and sent, last ${range}`}
            data={metrics.volumeSeries}
            series={[
              { key: "received", label: "Received", color: "ink" },
              { key: "sent", label: "Sent", color: "grey" },
            ]}
            height={180}
          />
        </section>

        <section className="flex flex-col gap-3 border border-border bg-card p-4 lit-edge">
          <Text variant="heading" level={2}>
            Messages refused
          </Text>
          <BarChart
            label={`Messages refused, last ${range}`}
            data={metrics.refusedSeries}
            series={[{ key: "refused", label: "Refused", color: "var(--destructive)" }]}
            height={180}
            legend={false}
          />
        </section>
      </div>

      {showDomainColumn && (
        <section className="flex flex-col gap-3">
          <Text variant="heading" level={2}>
            By domain
          </Text>
          <div className="border border-border bg-card lit-edge">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Domain</TableHead>
                  <TableHead className="text-right">Received</TableHead>
                  <TableHead className="text-right">Sent</TableHead>
                  <TableHead className="text-right">Refused</TableHead>
                  <TableHead className="text-right">Storage used</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {metrics.domainRows.map((row) => (
                  <TableRow key={row.domain.primaryDomain}>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        <Text size="xs" tone="foreground">
                          {row.domain.primaryDomain}
                        </Text>
                        {row.domain.linkedDomains.length > 0 && (
                          <Text variant="caption">
                            +{row.domain.linkedDomains.length} linked
                          </Text>
                        )}
                      </div>
                    </TableCell>
                    <TableCell className="text-right">
                      <Text size="xs" numeric>
                        {formatCount(row.received)}
                      </Text>
                    </TableCell>
                    <TableCell className="text-right">
                      <Text size="xs" numeric>
                        {formatCount(row.sent)}
                      </Text>
                    </TableCell>
                    <TableCell className="text-right">
                      <Text size="xs" numeric tone={row.refused > 0 ? "warning" : "muted"}>
                        {formatCount(row.refused)}
                      </Text>
                    </TableCell>
                    <TableCell className="text-right">
                      <Text size="xs" numeric>
                        {formatStorageGb(row.usedGb)} / {formatStorageGb(row.quotaGb)}
                      </Text>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </section>
      )}

      <section className="flex flex-col gap-3">
        <Text variant="heading" level={2}>
          Top mail accounts
        </Text>
        {metrics.accountRows.length === 0 ? (
          <Empty className="border border-border p-8">
            <EmptyHeader>
              <EmptyTitle>No mail accounts</EmptyTitle>
              <EmptyDescription>
                Mail account volume appears once a mail account exists.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <div className="border border-border bg-card lit-edge">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Mail account</TableHead>
                  {showDomainColumn && <TableHead>Domain</TableHead>}
                  <TableHead className="text-right">Received</TableHead>
                  <TableHead className="text-right">Sent</TableHead>
                  <TableHead className="text-right">Storage used</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {metrics.accountRows.map((row) => (
                  <TableRow key={row.address}>
                    <TableCell>
                      <Text size="xs" tone="foreground">
                        {row.address}
                      </Text>
                    </TableCell>
                    {showDomainColumn && (
                      <TableCell>
                        <Text variant="caption">{row.primaryDomain}</Text>
                      </TableCell>
                    )}
                    <TableCell className="text-right">
                      <Text size="xs" numeric>
                        {formatCount(row.received)}
                      </Text>
                    </TableCell>
                    <TableCell className="text-right">
                      <Text size="xs" numeric>
                        {formatCount(row.sent)}
                      </Text>
                    </TableCell>
                    <TableCell className="text-right">
                      <Text size="xs" numeric>
                        {formatStorageMb(row.usedMb)}
                      </Text>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </section>
    </div>
  );
}

/** Page body only: the navigation shell draws the page title. */
export function MetricsPage({ domains }: DomainPageProps) {
  return <MetricsBody key={domainsScopeKey(domains, "metrics")} domains={domains} />;
}

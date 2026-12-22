// PROTOTYPE (#273): shared mock page. Throwaway; never merge to main.
import { Button } from "@haku/ui/components/button";
import { Text } from "@haku/ui/components/text";
import { useState } from "react";
import { useDomainChoice } from "./domain-choice";
import { domainsScopeKey, seededInt } from "./mock-utils";
import type { DomainPageProps } from "./types";
import { DomainFilter, Filter } from "./metrics";
import { Input } from "@haku/ui/components/input";
import { StatusMark } from "@haku/ui/components/status-mark";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogTrigger,
  DialogDescription,
} from "@haku/ui/components/dialog";
import { seededPick } from "./mock-utils";
const responses = {
  Received: "250 2.0.0 Stored",
  Sent: "250 2.0.0 Accepted for delivery",
  Deferred: "451 4.7.1 Try again later",
  Refused: "550 5.1.1 Unknown recipient",
  "Sign-in failed": "535 5.7.8 Invalid credentials",
};
const outcomes = ["Received", "Sent", "Deferred", "Refused", "Sign-in failed"] as const;
function activity({ domains }: DomainPageProps) {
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
export function LogsPage({ domains }: DomainPageProps) {
  return domains.length ? (
    <Logs key={domainsScopeKey(domains)} domains={domains} />
  ) : (
    <Text variant="muted">Add a domain to see activity.</Text>
  );
}
function Logs({ domains }: DomainPageProps) {
  const [domain, setDomain] = useDomainChoice();
  const [query, setQuery] = useState("");
  const [result, setResult] = useState("All outcomes");
  const [range, setRange] = useState("Last 24h");
  const [limit, setLimit] = useState(30);
  const multiple = domains.length > 1 && domain === "All domains";
  const rows = activity({ domains }).filter(
    (r) =>
      (domain === "All domains" || r.name === domain) &&
      (result === "All outcomes" || r.outcome === result) &&
      r.age < (range === "Last 24h" ? 1440 : range === "Last hour" ? 60 : 10080) &&
      [r.from, r.to].some((a) => a.toLowerCase().includes(query.trim().toLowerCase())),
  );
  const grid =
    "grid grid-cols-2 items-center gap-x-3 gap-y-1 py-2 " +
    (multiple ? "lg:grid-cols-[9rem_1fr_1fr_1fr_10rem]" : "lg:grid-cols-[9rem_1fr_1fr_10rem]");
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
        <Filter
          label="Outcome"
          options={["All outcomes", ...outcomes]}
          value={result}
          change={setResult}
        />
        <Filter
          label="Time"
          options={["Last hour", "Last 24h", "Last 7d"]}
          value={range}
          change={setRange}
        />
        <DomainFilter domains={domains} value={domain} change={setDomain} />
      </div>
      <div className="divide-y border-b">
        <div className={grid + " hidden lg:grid"}>
          {["Time (UTC)", ...(multiple ? ["Domain"] : []), "From", "To", "Outcome"].map((h) => (
            <Text variant="caption" key={h}>
              {h}
            </Text>
          ))}
        </div>
        {rows.slice(0, limit).map((r) => {
          const stamp = "Jun " + r.time.slice(8, 10) + " " + r.time.slice(11, 19);
          return (
            <Dialog key={r.id}>
              <DialogTrigger
                className={
                  grid +
                  " w-full cursor-pointer text-left hover:bg-muted focus-visible:outline-ring"
                }
              >
                <Text render={<span />} size="xs" numeric tone="muted">
                  {stamp}
                </Text>
                {multiple && (
                  <Text render={<span />} size="xs" className="col-span-2 truncate lg:col-span-1">
                    {r.name}
                  </Text>
                )}
                {[r.from, r.to].map((a) => (
                  <Text
                    render={<span />}
                    key={a}
                    size="xs"
                    className="col-span-2 truncate lg:col-span-1"
                  >
                    <span className="lg:hidden">{a === r.from ? "From " : "To "}</span>
                    {a}
                  </Text>
                ))}
                <StatusMark
                  className="col-start-2 row-start-1 justify-self-end lg:col-auto lg:row-auto lg:justify-self-start"
                  state={
                    r.outcome === "Deferred"
                      ? "warning"
                      : r.login || r.outcome === "Refused"
                        ? "error"
                        : "success"
                  }
                >
                  {r.outcome}
                </StatusMark>
              </DialogTrigger>
              <DialogContent className="wrap-anywhere">
                <DialogTitle>{r.outcome}</DialogTitle>
                <DialogDescription>
                  {stamp} UTC · {r.name}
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
                        {new Date(Date.parse(r.time) - (1 - i) * 1000).toISOString().slice(11, 19)}{" "}
                        · {step}
                      </Text>
                    </li>
                  ))}
                </ol>
                <Text variant="caption">
                  {r.login || r.outcome === "Received" ? "SMTP response" : "Remote SMTP response"}
                </Text>
                <Text size="sm">{responses[r.outcome]}</Text>
              </DialogContent>
            </Dialog>
          );
        })}
        {!rows.length && (
          <Text className="py-6" variant="muted">
            No matching activity
          </Text>
        )}
      </div>
      {rows.length > limit && (
        <Button className="self-center" variant="outline" onClick={() => setLimit(limit + 30)}>
          Show more
        </Button>
      )}
    </div>
  );
}

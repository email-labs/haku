// PROTOTYPE (#273): shared mock page. Throwaway; never merge to main.
import { Button } from "@haku/ui/components/button";
import { Text } from "@haku/ui/components/text";
import { useState } from "react";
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
import { useDomainChoice } from "./domain-choice";
import type { PageDomain } from "./types";
export function SendingPage({ domains }: DomainPageProps) {
  return domains.length ? (
    <Sending key={domainsScopeKey(domains)} domains={domains} />
  ) : (
    <Text variant="muted">Add a domain to configure sending.</Text>
  );
}
function Sending({ domains }: DomainPageProps) {
  const [domain, setDomain] = useDomainChoice();
  return (
    <div className="flex flex-col items-start gap-4">
      <DomainFilter domains={domains} value={domain} change={setDomain} />
      <div className="w-full divide-y border-y">
        {domains
          .filter((d) => domain === "All domains" || domain === d.primaryDomain)
          .map((d) => (
            <Connection key={d.primaryDomain} data={d} multiple={domains.length > 1} />
          ))}
      </div>
    </div>
  );
}
function Connection({ data, multiple }: { data: PageDomain; multiple: boolean }) {
  const name = data.primaryDomain;
  const pending = seededInt(name, 0, 6) === 0;
  const connection = seededInt(name, 0, 2) ? "smtp-eu" : "relay-us";
  const accounts = data.accounts.filter((a) => a.endsWith("@" + name));
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [done, setDone] = useState(false);
  return (
    <section className="flex flex-wrap items-center justify-between gap-4 py-4">
      <div className="flex flex-col gap-2">
        {multiple && <Text variant="title">{name}</Text>}
        <Text size="sm">Sending connection · {connection}</Text>
        <div className="flex flex-wrap gap-3">
          <StatusMark state={pending ? "warning" : "success"}>
            {pending ? "Not ready · awaiting DNS" : "Ready"}
          </StatusMark>
          <Text variant="caption">DKIM selector haku1 · {pending ? "Pending" : "Active"}</Text>
        </div>
      </div>
      {accounts.length ? (
        <Dialog
          onOpenChange={() => {
            setFrom(accounts[0] ?? "");
            setDone(false);
            setTo("");
          }}
        >
          <DialogTrigger render={<Button variant="outline" />}>Send a test</DialogTrigger>
          <DialogContent>
            <DialogTitle>Send a test</DialogTitle>
            <DialogDescription>
              {name} · {connection}
            </DialogDescription>
            {done ? (
              <div className="grid gap-3 wrap-anywhere">
                <StatusMark state={pending ? "warning" : "success"}>
                  {pending ? "Test failed" : "Test accepted"}
                </StatusMark>
                <Text size="sm">
                  {pending
                    ? "Publish the haku1 DKIM selector and try again."
                    : "250 2.0.0 · Accepted for " + to}
                </Text>
              </div>
            ) : (
              <form
                className="grid gap-4"
                onSubmit={(e) => {
                  e.preventDefault();
                  setDone(true);
                }}
              >
                <div className="grid gap-1">
                  <Text variant="caption">From</Text>
                  <Filter label="From" value={from} options={accounts} change={setFrom} />
                </div>
                <label className="grid gap-1">
                  <Text variant="caption">To</Text>
                  <Input
                    required
                    type="email"
                    placeholder="you@example.com"
                    value={to}
                    onChange={(e) => setTo(e.target.value)}
                  />
                </label>
                <Button type="submit" className="justify-self-end">
                  Send test
                </Button>
              </form>
            )}
          </DialogContent>
        </Dialog>
      ) : (
        <Text variant="caption">Add a mail account to send a test.</Text>
      )}
    </section>
  );
}

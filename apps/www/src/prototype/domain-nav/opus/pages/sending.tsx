// PROTOTYPE (#273): shared mock page. Throwaway; never merge to main.
import { LedgerCell, LedgerHeader, LedgerRow } from "@haku/ui/components/ledger";
import { Button } from "@haku/ui/components/button";
import { Text } from "@haku/ui/components/text";
import { useState } from "react";
import { seededInt } from "./mock-utils";
import type { DomainPageProps, SendingDomain } from "./types";
import { NoDomains } from "./no-domains";
import { OptionSelect } from "./option-select";
import { Field, FieldGroup, FieldLabel } from "@haku/ui/components/field";
import { Input } from "@haku/ui/components/input";
import { StatusMark } from "@haku/ui/components/status-mark";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@haku/ui/components/dialog";
import { cn } from "@haku/ui/lib/utils";
import { FlushLedger, NARROW_ONLY, WIDE_ONLY } from "../flush-ledger";

const STATUS = {
  ready: { mark: "success", label: "Ready" },
  pending: { mark: "warning", label: "Pending" },
  missing: { mark: "error", label: "DKIM missing" },
  unknown: { mark: "neutral", label: "Check unknown" },
} as const;

export function SendingPage({
  domains,
  onAddDomain,
  onViewRecords,
}: DomainPageProps & { onViewRecords: (primaryDomain: string, linkedDomain?: string) => void }) {
  if (domains.length === 0) {
    return <NoDomains reason="Add a domain to send mail from it." onAddDomain={onAddDomain} />;
  }
  return (
    <FlushLedger columns="1fr 9rem 6rem 6rem 8rem" narrowColumns="1fr auto">
      <LedgerHeader>
        {["Domain", "Status", "Connection", "DKIM"].map((heading) => (
          <Text key={heading} render={<span />} size="xs" tone="muted">
            {heading}
          </Text>
        ))}
        <span />
      </LedgerHeader>
      {domains.flatMap((group) =>
        group.sending.map((domain) => {
          const { mark, label } = STATUS[domain.state];
          const linked = domain.name !== group.primaryDomain;
          const connection = seededInt(group.primaryDomain, 0, 2) ? "smtp-eu" : "relay-us";
          const accounts = group.accounts.filter((a) => a.endsWith("@" + domain.name));
          return (
            <LedgerRow key={domain.name} className={linked ? "bg-muted/15" : undefined}>
              <LedgerCell>
                <div className={linked ? "flex items-center gap-2 pl-4" : "flex items-center"}>
                  {linked && (
                    <Text variant="caption" render={<span aria-hidden />}>
                      └
                    </Text>
                  )}
                  <Text
                    tone="foreground"
                    size="sm"
                    render={
                      <span className="truncate @max-2xl:wrap-anywhere @max-2xl:whitespace-normal" />
                    }
                  >
                    {domain.name}
                  </Text>
                </div>
                <div className={linked ? "pl-10" : undefined}>
                  <div className={cn("flex flex-col gap-0.5 pt-1", NARROW_ONLY)}>
                    <StatusMark state={mark}>{label}</StatusMark>
                    <Text variant="caption">
                      {connection}
                      {domain.selector && ` · ${domain.selector}`}
                    </Text>
                  </div>
                </div>
              </LedgerCell>
              <LedgerCell className={WIDE_ONLY}>
                <StatusMark state={mark}>{label}</StatusMark>
              </LedgerCell>
              <Text render={<LedgerCell className={WIDE_ONLY} />} size="xs" tone="muted">
                {connection}
              </Text>
              <Text render={<LedgerCell className={WIDE_ONLY} />} size="xs" tone="muted">
                {domain.selector ?? "None"}
              </Text>
              <LedgerCell className="flex justify-end">
                {domain.state !== "ready" ? (
                  <Button
                    variant="outline"
                    size="sm"
                    aria-label={`View records for ${domain.name}`}
                    onClick={() =>
                      onViewRecords(group.primaryDomain, linked ? domain.name : undefined)
                    }
                  >
                    <span className={WIDE_ONLY}>View records</span>
                    <span className={NARROW_ONLY}>Records</span>
                  </Button>
                ) : accounts.length ? (
                  <SendTest domain={domain} connection={connection} accounts={accounts} />
                ) : (
                  <Text variant="caption">No mail accounts</Text>
                )}
              </LedgerCell>
            </LedgerRow>
          );
        }),
      )}
    </FlushLedger>
  );
}

function SendTest({
  domain,
  connection,
  accounts,
}: {
  domain: SendingDomain;
  connection: string;
  accounts: readonly string[];
}) {
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [done, setDone] = useState(false);
  return (
    <Dialog
      onOpenChange={() => {
        setFrom(accounts[0] ?? "");
        setDone(false);
        setTo("");
      }}
    >
      <DialogTrigger
        render={
          <Button variant="outline" size="sm" aria-label={`Send a test from ${domain.name}`} />
        }
      >
        <span className={WIDE_ONLY}>Send a test</span>
        <span className={NARROW_ONLY}>Test</span>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Send a test</DialogTitle>
          <DialogDescription>
            {domain.name} · {connection}
          </DialogDescription>
        </DialogHeader>
        {done ? (
          <div className="grid gap-3 wrap-anywhere">
            <StatusMark state="success">Test accepted</StatusMark>
            <Text size="sm">250 2.0.0 · Accepted for {to}</Text>
          </div>
        ) : (
          <form
            className="grid gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              setDone(true);
            }}
          >
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="test-from">From</FieldLabel>
                <OptionSelect
                  id="test-from"
                  label="From"
                  value={from}
                  options={accounts}
                  change={setFrom}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="test-to">To</FieldLabel>
                <Input
                  id="test-to"
                  required
                  type="email"
                  placeholder="you@example.com"
                  value={to}
                  onChange={(e) => setTo(e.target.value)}
                />
              </Field>
            </FieldGroup>
            <DialogFooter>
              <Button type="submit">Send test</Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

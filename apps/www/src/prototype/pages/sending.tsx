// PROTOTYPE (#273): shared mock page. Throwaway; never merge to main.
import { Alert, AlertDescription, AlertTitle } from "@haku/ui/components/alert";
import { Button } from "@haku/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@haku/ui/components/dialog";
import { Empty, EmptyArt, EmptyDescription, EmptyHeader, EmptyTitle } from "@haku/ui/components/empty";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@haku/ui/components/field";
import { Input } from "@haku/ui/components/input";
import { ProgressBar } from "@haku/ui/components/progress-bar";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@haku/ui/components/select";
import { type StatusState } from "@haku/ui/components/status-glyph";
import { StatusMark } from "@haku/ui/components/status-mark";
import { Text } from "@haku/ui/components/text";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { domainsScopeKey, seededHex, seededInt } from "./mock-utils";
import type { DomainPageProps, PageDomain } from "./types";

type ReadinessKind = "ready" | "pending_test" | "not_ready";

interface DomainSendingState {
  primaryDomain: string;
  linkedCount: number;
  accounts: readonly string[];
  connectionName: string;
  connectionKind: "external_smtp" | "haku_relay";
  connectionDetail: string;
  readiness: ReadinessKind;
  readinessNote: string;
  verifiedAt: string;
  dkimMode: "Haku-managed DKIM" | "Provider-managed DKIM";
  dkimSelector: string | null;
  dkimState: "active" | "pending" | "provider";
  dkimRecordCheck: "passes" | "missing" | "not_required";
  retiringSelector: string | null;
}

interface TestSendResult {
  passed: boolean;
  testId: string;
  stage: string;
  smtpReply: string;
  summary: string;
}

function buildInitialSending(domains: readonly PageDomain[]): DomainSendingState[] {
  return domains.map((domain, index) => {
    const useRelay = seededInt(`${domain.primaryDomain}:relay`, 0, 2) === 0;
    const isPendingTest = domains.length > 1 && index === domains.length - 1;
    const selector = `haku-20261114-${seededHex(domain.primaryDomain, 4)}`;

    if (useRelay) {
      return {
        primaryDomain: domain.primaryDomain,
        linkedCount: domain.linkedDomains.length,
        accounts: domain.accounts,
        connectionName: "haku-relay",
        connectionKind: "haku_relay",
        connectionDetail: "Direct-to-MX via Relay",
        readiness: isPendingTest ? "pending_test" : "ready",
        readinessNote: isPendingTest
          ? "Pending Test Send for assigned Sending Connection"
          : "Verified 6m ago",
        verifiedAt: isPendingTest ? "Not yet verified" : "6m ago",
        dkimMode: "Haku-managed DKIM",
        dkimSelector: selector,
        dkimState: "active",
        dkimRecordCheck: "passes",
        retiringSelector:
          seededInt(`${domain.primaryDomain}:retiring`, 0, 2) === 0
            ? `haku-20260901-${seededHex(`${domain.primaryDomain}:old`, 4)}`
            : null,
      };
    }

    return {
      primaryDomain: domain.primaryDomain,
      linkedCount: domain.linkedDomains.length,
      accounts: domain.accounts,
      connectionName: "postmark-eu",
      connectionKind: "external_smtp",
      connectionDetail: "smtp.postmarkapp.com:587 · STARTTLS",
      readiness: isPendingTest ? "pending_test" : "ready",
      readinessNote: isPendingTest
        ? "Pending Test Send for assigned Sending Connection"
        : "Verified 12m ago",
      verifiedAt: isPendingTest ? "Not yet verified" : "12m ago",
      dkimMode: "Provider-managed DKIM",
      dkimSelector: null,
      dkimState: "provider",
      dkimRecordCheck: "not_required",
      retiringSelector: null,
    };
  });
}

function readinessStatus(kind: ReadinessKind): { state: StatusState; label: string } {
  switch (kind) {
    case "ready":
      return { state: "success", label: "Ready" };
    case "pending_test":
      return { state: "warning", label: "Pending test" };
    case "not_ready":
      return { state: "error", label: "Not ready" };
  }
}

function SendingBody({ domains }: DomainPageProps) {
  const [items, setItems] = useState<DomainSendingState[]>(() => buildInitialSending(domains));
  const [domainFilter, setDomainFilter] = useState("all");
  const [testTarget, setTestTarget] = useState<DomainSendingState | null>(null);
  const [senderAddress, setSenderAddress] = useState("");
  const [recipientAddress, setRecipientAddress] = useState("verify@example.com");
  const [runningTest, setRunningTest] = useState(false);
  const [testResult, setTestResult] = useState<TestSendResult | null>(null);
  const [testCounter, setTestCounter] = useState(1);

  const multiDomain = domains.length > 1;
  const visible = useMemo(() => {
    if (!multiDomain || domainFilter === "all") return items;
    return items.filter((item) => item.primaryDomain === domainFilter);
  }, [items, multiDomain, domainFilter]);

  function openTestDialog(item: DomainSendingState) {
    setTestTarget(item);
    setSenderAddress(item.accounts[0] ?? `postmaster@${item.primaryDomain}`);
    setRecipientAddress("verify@example.com");
    setRunningTest(false);
    setTestResult(null);
  }

  function handleRunTest(event: React.FormEvent) {
    event.preventDefault();
    if (!testTarget || !recipientAddress.trim()) return;
    setRunningTest(true);
    setTestResult(null);

    const recipient = recipientAddress.trim();
    const targetDomain = testTarget.primaryDomain;
    const connectionName = testTarget.connectionName;
    const nextCount = testCounter;
    setTestCounter((c) => c + 1);

    window.setTimeout(() => {
      const shouldFail = recipient.toLowerCase().includes("fail");
      const testId = `tst_${seededHex(`${targetDomain}:${nextCount}`, 8)}`;

      if (shouldFail) {
        setTestResult({
          passed: false,
          testId,
          stage: "RCPT",
          smtpReply: "550 5.1.1 Recipient address rejected",
          summary: `${connectionName} rejected the test recipient. Sending Activation was not changed.`,
        });
      } else {
        setTestResult({
          passed: true,
          testId,
          stage: "DATA",
          smtpReply: `250 2.0.0 Ok: queued as ${seededHex(`${testId}:ok`, 8).toUpperCase()}`,
          summary: `${connectionName} accepted the Test Send. Sending readiness is now ready.`,
        });
        setItems((prev) =>
          prev.map((item) =>
            item.primaryDomain === targetDomain
              ? {
                  ...item,
                  readiness: "ready",
                  readinessNote: "Verified just now",
                  verifiedAt: "Just now",
                }
              : item,
          ),
        );
        toast.success(`Test Send passed for ${targetDomain}`);
      }
      setRunningTest(false);
    }, 350);
  }

  if (domains.length === 0) {
    return (
      <Empty className="border border-dashed border-border p-10">
        <EmptyArt variant="domains" />
        <EmptyHeader>
          <EmptyTitle>No domains yet</EmptyTitle>
          <EmptyDescription>
            Add a domain to view its Sending Connection, readiness and DKIM selector state.
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Text variant="muted" size="xs">
          Sending Connections are declared in deployment configuration.
        </Text>
        {multiDomain && (
          <Select value={domainFilter} onValueChange={(v) => setDomainFilter(v ?? "all")}>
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

      <div className="flex flex-col gap-4">
        {visible.map((item) => {
          const badge = readinessStatus(item.readiness);
          return (
            <section
              key={item.primaryDomain}
              className="flex flex-col gap-4 border border-border bg-card p-4 lit-edge"
            >
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3">
                <div className="flex flex-wrap items-center gap-3">
                  <Text variant="heading" level={2}>
                    {item.primaryDomain}
                  </Text>
                  {item.linkedCount > 0 && (
                    <Text variant="caption">+{item.linkedCount} linked</Text>
                  )}
                </div>
                <Button variant="outline" onClick={() => openTestDialog(item)}>
                  Send a test
                </Button>
              </div>

              <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                <div className="flex flex-col gap-1">
                  <Text variant="label">Sending Connection</Text>
                  <Text size="xs" tone="foreground">
                    {item.connectionName}
                  </Text>
                  <Text variant="caption">{item.connectionDetail}</Text>
                </div>

                <div className="flex flex-col gap-1">
                  <Text variant="label">Sending readiness</Text>
                  <StatusMark state={badge.state}>{badge.label}</StatusMark>
                  <Text variant="caption">{item.readinessNote}</Text>
                </div>

                <div className="flex flex-col gap-1">
                  <Text variant="label">DKIM selector</Text>
                  {item.dkimSelector ? (
                    <>
                      <div className="flex flex-wrap items-center gap-2">
                        <Text variant="code">{item.dkimSelector}</Text>
                        <StatusMark
                          state={item.dkimRecordCheck === "passes" ? "success" : "warning"}
                        >
                          {item.dkimState === "active" ? "Active" : "Pending"}
                        </StatusMark>
                      </div>
                      <Text variant="caption">
                        {item.dkimMode} · Record Check passes
                      </Text>
                      {item.retiringSelector && (
                        <Text variant="caption">
                          Retiring {item.retiringSelector} (keep published until Dec 28)
                        </Text>
                      )}
                    </>
                  ) : (
                    <>
                      <Text size="xs" tone="foreground">
                        {item.dkimMode}
                      </Text>
                      <Text variant="caption">
                        Signed by external SMTP provider; no Haku selector required.
                      </Text>
                    </>
                  )}
                </div>
              </div>
            </section>
          );
        })}
      </div>

      <Dialog open={testTarget !== null} onOpenChange={(open) => !open && setTestTarget(null)}>
        <DialogContent>
          {testTarget && (
            <form onSubmit={handleRunTest} className="flex flex-col gap-4">
              <DialogHeader>
                <DialogTitle>Test Send for {testTarget.primaryDomain}</DialogTitle>
                <DialogDescription>
                  Sends one test message through {testTarget.connectionName} without using Storage
                  Quota or saving a Sent copy.
                </DialogDescription>
              </DialogHeader>

              <FieldGroup>
                <Field>
                  <FieldLabel htmlFor="test-send-from">From mail account</FieldLabel>
                  {testTarget.accounts.length > 0 ? (
                    <Select
                      value={senderAddress}
                      onValueChange={(v) => v && setSenderAddress(v)}
                    >
                      <SelectTrigger id="test-send-from" className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {testTarget.accounts.map((addr) => (
                          <SelectItem key={addr} value={addr}>
                            {addr}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  ) : (
                    <Input
                      id="test-send-from"
                      value={senderAddress}
                      onChange={(e) => setSenderAddress(e.target.value)}
                    />
                  )}
                </Field>

                <Field>
                  <FieldLabel htmlFor="test-send-to">Recipient address</FieldLabel>
                  <Input
                    id="test-send-to"
                    type="email"
                    required
                    value={recipientAddress}
                    onChange={(e) => setRecipientAddress(e.target.value)}
                    placeholder="verify@example.com"
                  />
                  <FieldDescription>
                    Include "fail" in the address to preview a failed Test Send.
                  </FieldDescription>
                </Field>
              </FieldGroup>

              {runningTest && (
                <div className="flex flex-col gap-2 border border-border bg-muted/30 p-3">
                  <StatusMark state="loading">
                    Running Test Send via {testTarget.connectionName}
                  </StatusMark>
                  <ProgressBar label="Test Send in progress" hideLabel />
                </div>
              )}

              {testResult && (
                <Alert variant={testResult.passed ? "success" : "destructive"}>
                  <AlertTitle>
                    {testResult.passed ? "Test Send passed" : `Test Send failed at ${testResult.stage}`}
                  </AlertTitle>
                  <AlertDescription className="flex flex-col gap-2">
                    <Text size="xs">{testResult.summary}</Text>
                    <Text variant="code" className="break-all">
                      {testResult.smtpReply}
                    </Text>
                    <Text variant="caption">Test ID: {testResult.testId}</Text>
                  </AlertDescription>
                </Alert>
              )}

              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setTestTarget(null)}
                  disabled={runningTest}
                >
                  Close
                </Button>
                <Button type="submit" disabled={runningTest || !recipientAddress.trim()}>
                  Send test message
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** Page body only: the navigation shell draws the page title. */
export function SendingPage({ domains }: DomainPageProps) {
  return <SendingBody key={domainsScopeKey(domains, "sending")} domains={domains} />;
}

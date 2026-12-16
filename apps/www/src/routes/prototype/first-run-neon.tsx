/**
 * PROTOTYPE, throwaway. Answers #52: how first-run setup and sign-in look on a fresh install.
 * Round 3, exploring three polished takes on the terminal-transcript direction with mail hostname
 * setup, Cloudflare DNS detection/integration, manual records, live propagation checks and sign-in.
 * Switched with ?variant=A|B|C, the bottom bar, or ← →. Everything is simulated in memory.
 */
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Alert, AlertDescription, AlertTitle } from "@haku/ui/components/alert";
import { Button } from "@haku/ui/components/button";
import { Checkbox } from "@haku/ui/components/checkbox";
import { CodeBlock } from "@haku/ui/components/code-block";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@haku/ui/components/collapsible";
import { CopyField } from "@haku/ui/components/copy-field";
import { Divider } from "@haku/ui/components/divider";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
  FieldSeparator,
} from "@haku/ui/components/field";
import { Glyph } from "@haku/ui/components/glyph";
import { Input } from "@haku/ui/components/input";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@haku/ui/components/input-group";
import { Kbd } from "@haku/ui/components/kbd";
import {
  Ledger,
  LedgerActions,
  LedgerCell,
  LedgerHeader,
  LedgerRow,
} from "@haku/ui/components/ledger";
import { Logo } from "@haku/ui/components/logo";
import { ProgressBar } from "@haku/ui/components/progress-bar";
import { SegmentedControl } from "@haku/ui/components/segmented-control";
import { Status } from "@haku/ui/components/status";
import { StatusGlyph, type StatusState } from "@haku/ui/components/status-glyph";
import { StatusMark } from "@haku/ui/components/status-mark";
import { Step, Steps } from "@haku/ui/components/steps";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@haku/ui/components/tabs";
import { Text } from "@haku/ui/components/text";

import { AsciiBackground } from "../../site/ascii-background";

const variants = {
  A: "Transcript frame",
  B: "Rail + transcript",
  C: "Command ledger",
} as const;
type VariantKey = keyof typeof variants;
const keys = Object.keys(variants) as VariantKey[];

export const Route = createFileRoute("/prototype/first-run-neon")({
  validateSearch: (search): { variant: VariantKey } => ({
    variant: keys.includes(search.variant as VariantKey) ? (search.variant as VariantKey) : "A",
  }),
  component: Prototype,
});

interface Deployment {
  setupDone: boolean;
  smtp: boolean;
  github: boolean;
  cloudflare: boolean;
  dnsPasses: boolean;
}

interface VariantProps {
  d: Deployment;
  finishSetup: () => void;
}

type SetupStep = "email" | "hostname" | "dns" | "verify" | "done";
type DnsMode = "cloudflare" | "manual";
type CheckStatus = "checking" | "passed" | "failed";
type DnsOutcome = "verified" | "skipped";

const DEFAULT_EMAIL = "ada@example.org";
const DEFAULT_HOST = "mail.example.org";
const SERVER_IPV4 = "203.0.113.42";
const SERVER_IPV6 = "2001:db8::42";

function rootDomainOf(hostname: string): string {
  const parts = hostname.trim().toLowerCase().split(".").filter(Boolean);
  if (parts.length <= 2) return parts.join(".") || "example.org";
  return parts.slice(-2).join(".");
}

function zoneSnippetFor(hostname: string): string {
  const root = rootDomainOf(hostname);
  return [
    `${hostname}.   IN A     ${SERVER_IPV4}`,
    `${hostname}.   IN AAAA  ${SERVER_IPV6}`,
    `; Example for later Domains:`,
    `${root}.       IN MX    10 ${hostname}.`,
  ].join("\n");
}

function stepNumber(step: SetupStep): number {
  const order: SetupStep[] = ["email", "hostname", "dns", "verify", "done"];
  return order.indexOf(step);
}

/* ----------------------------------------------------------- shared setup flow */

function useSetupFlow(d: Deployment) {
  const [step, setStep] = useState<SetupStep>("email");
  const [email, setEmail] = useState("");
  const [emailDraft, setEmailDraft] = useState("");
  const [emailError, setEmailError] = useState<string | null>(null);

  const [hostname, setHostname] = useState("");
  const [hostDraft, setHostDraft] = useState("");
  const [hostError, setHostError] = useState<string | null>(null);
  const [probingNs, setProbingNs] = useState(false);

  const [dnsModeChoice, setDnsModeChoice] = useState<DnsMode>("cloudflare");
  const [cfToken, setCfToken] = useState("");
  const [creatingRecords, setCreatingRecords] = useState(false);
  const [dnsMethod, setDnsMethod] = useState<DnsMode | null>(null);

  const [checkRun, setCheckRun] = useState(0);
  const [checkStatus, setCheckStatus] = useState<CheckStatus>("checking");
  const [recordStates, setRecordStates] = useState<{ a: StatusState; aaaa: StatusState }>({
    a: "loading",
    aaaa: "loading",
  });
  const [slowCheck, setSlowCheck] = useState(false);
  const [dnsOutcome, setDnsOutcome] = useState<DnsOutcome | null>(null);
  const [enteredConsole, setEnteredConsole] = useState(false);

  const dnsPassesRef = useRef(d.dnsPasses);
  useEffect(() => {
    dnsPassesRef.current = d.dnsPasses;
  }, [d.dnsPasses]);

  const timerRef = useRef<number[]>([]);
  const clearTimers = () => {
    for (const id of timerRef.current) window.clearTimeout(id);
    timerRef.current = [];
  };

  useEffect(() => () => clearTimers(), []);

  useEffect(() => {
    if (step !== "verify") return;

    const t1 = window.setTimeout(() => {
      setSlowCheck(true);
    }, 900);

    const t2 = window.setTimeout(() => {
      setRecordStates((prev) => ({ ...prev, a: "success" }));
    }, 1550);

    const t3 = window.setTimeout(() => {
      setSlowCheck(false);
      if (dnsPassesRef.current) {
        setRecordStates({ a: "success", aaaa: "success" });
        setCheckStatus("passed");
      } else {
        setRecordStates({ a: "success", aaaa: "error" });
        setCheckStatus("failed");
      }
    }, 2800);

    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.clearTimeout(t3);
    };
  }, [step, checkRun]);

  const startVerifyCheck = () => {
    setCheckStatus("checking");
    setRecordStates({ a: "loading", aaaa: "loading" });
    setSlowCheck(false);
    setCheckRun((n) => n + 1);
    setStep("verify");
  };

  const effectiveDnsMode: DnsMode = d.cloudflare ? dnsModeChoice : "manual";
  const resolvedHost = hostname || DEFAULT_HOST;
  const rootDomain = rootDomainOf(resolvedHost);

  const submitEmail = () => {
    const value = (emailDraft.trim() || DEFAULT_EMAIL).toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
      setEmailError("Enter a valid email address, such as ada@example.org.");
      return;
    }
    setEmailError(null);
    setEmail(value);
    setEmailDraft(value);
    setStep("hostname");
  };

  const submitHostname = () => {
    if (probingNs) return;
    const raw = (hostDraft.trim() || DEFAULT_HOST)
      .toLowerCase()
      .replace(/^https?:\/\//, "")
      .replace(/\/.*$/, "");
    if (!/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/.test(raw)) {
      setHostError("Enter a public hostname with a domain, such as mail.example.org.");
      return;
    }
    setHostError(null);
    setHostname(raw);
    setHostDraft(raw);
    setProbingNs(true);
    clearTimers();
    timerRef.current.push(
      window.setTimeout(() => {
        setProbingNs(false);
        setStep("dns");
      }, 650),
    );
  };

  const submitCloudflare = () => {
    if (creatingRecords) return;
    setCreatingRecords(true);
    clearTimers();
    timerRef.current.push(
      window.setTimeout(() => {
        setCreatingRecords(false);
        setDnsMethod("cloudflare");
        startVerifyCheck();
      }, 950),
    );
  };

  const submitManualDns = () => {
    setDnsMethod("manual");
    startVerifyCheck();
  };

  const retryCheck = () => {
    startVerifyCheck();
  };

  const skipCheck = () => {
    setDnsOutcome("skipped");
    setStep("done");
  };

  const finishFromVerify = () => {
    setDnsOutcome("verified");
    setStep("done");
  };

  const editStep = (target: "email" | "hostname" | "dns") => {
    clearTimers();
    setProbingNs(false);
    setCreatingRecords(false);
    setEnteredConsole(false);
    if (target === "email") {
      setEmailDraft(email);
      setStep("email");
    } else if (target === "hostname") {
      setHostDraft(hostname);
      setStep("hostname");
    } else {
      setStep("dns");
    }
  };

  const dnsSummary =
    dnsOutcome === "verified"
      ? dnsMethod === "cloudflare"
        ? "Cloudflare · verified"
        : "Manual · verified"
      : dnsOutcome === "skipped"
        ? "Skipped · check later"
        : dnsMethod === "cloudflare"
          ? "Cloudflare API"
          : dnsMethod === "manual"
            ? "Manual records"
            : null;

  const canEnterAdvance =
    !d.setupDone &&
    ((step === "dns" && effectiveDnsMode === "manual") ||
      (step === "verify" && (checkStatus === "passed" || checkStatus === "failed")));

  useEnterAdvance(canEnterAdvance, () => {
    if (step === "dns" && effectiveDnsMode === "manual") submitManualDns();
    else if (step === "verify" && checkStatus === "passed") finishFromVerify();
    else if (step === "verify" && checkStatus === "failed") retryCheck();
  });

  return {
    step,
    stepIndex: stepNumber(step),
    email,
    emailDraft,
    setEmailDraft,
    emailError,
    hostname: resolvedHost,
    hasHostname: Boolean(hostname),
    hostDraft,
    setHostDraft,
    hostError,
    probingNs,
    rootDomain,
    dnsMode: effectiveDnsMode,
    setDnsMode: setDnsModeChoice,
    cfToken,
    setCfToken,
    creatingRecords,
    dnsMethod,
    checkStatus,
    recordStates,
    slowCheck,
    dnsOutcome,
    dnsSummary,
    enteredConsole,
    openConsole: () => setEnteredConsole(true),
    submitEmail,
    submitHostname,
    submitCloudflare,
    submitManualDns,
    retryCheck,
    skipCheck,
    finishFromVerify,
    editStep,
  };
}

function useEnterAdvance(enabled: boolean, onEnter: () => void) {
  const callbackRef = useRef(onEnter);
  useEffect(() => {
    callbackRef.current = onEnter;
  }, [onEnter]);

  useEffect(() => {
    if (!enabled) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Enter" || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
      const target = e.target;
      if (
        target instanceof HTMLElement &&
        target.closest("input,textarea,button,a,[contenteditable],[role='radio'],[role='tab']")
      ) {
        return;
      }
      e.preventDefault();
      callbackRef.current();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [enabled]);
}

/* --------------------------------------------------------- shared sign-in flow */

function useSignInFlow() {
  const [draft, setDraft] = useState("");
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [phase, setPhase] = useState<"idle" | "sending" | "sent" | "github">("idle");
  const timerRef = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    },
    [],
  );

  const submitEmail = () => {
    if (phase === "sending") return;
    const value = (draft.trim() || DEFAULT_EMAIL).toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
      setError("Enter a valid email address, such as you@example.org.");
      return;
    }
    setError(null);
    setEmail(value);
    setDraft(value);
    setPhase("sending");
    timerRef.current = window.setTimeout(() => {
      setPhase("sent");
    }, 550);
  };

  const useGitHub = () => {
    setError(null);
    setPhase("github");
  };

  const reset = () => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    setError(null);
    setPhase("idle");
  };

  return { draft, setDraft, email, error, phase, submitEmail, useGitHub, reset };
}

type SignInFlow = ReturnType<typeof useSignInFlow>;

/* --------------------------------------------------------- shared UI fragments */

function BrandLockup() {
  return (
    <div className="flex items-center gap-2">
      <Logo className="size-4" />
      <Text variant="title" size="xs">
        HAKU.
      </Text>
    </div>
  );
}

function PromptLine({
  mark,
  wide = false,
  children,
}: {
  mark: ReactNode;
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="flex items-start gap-3">
      <Text
        render={<span />}
        tone="muted"
        className={wide ? "w-ch-3 shrink-0 pt-0.5" : "w-ch shrink-0 pt-0.5"}
      >
        {mark}
      </Text>
      <div className="flex min-w-0 flex-1 flex-col gap-2">{children}</div>
    </div>
  );
}

function EnterHint() {
  return (
    <Text variant="caption" size="xs" className="inline-flex items-center gap-1.5">
      Press <Kbd>Enter</Kbd>
    </Text>
  );
}

function CloudflareTokenField({
  value,
  onChange,
  rootDomain,
  disabled,
}: {
  value: string;
  onChange: (value: string) => void;
  rootDomain: string;
  disabled: boolean;
}) {
  const id = useId();
  const [revealed, setRevealed] = useState(false);

  return (
    <Field>
      <FieldLabel htmlFor={id}>Cloudflare API token</FieldLabel>
      <InputGroup>
        <InputGroupInput
          id={id}
          type={revealed ? "text" : "password"}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="cf_zone_dns_edit_token"
          disabled={disabled}
          autoComplete="off"
          spellCheck={false}
        />
        <InputGroupAddon align="inline-end">
          <InputGroupButton
            size="icon-xs"
            aria-label={revealed ? "Hide token" : "Show token"}
            aria-pressed={revealed}
            onClick={() => setRevealed((r) => !r)}
          >
            <Glyph name={revealed ? "eye-off" : "eye"} />
          </InputGroupButton>
        </InputGroupAddon>
      </InputGroup>
      <FieldDescription>
        Scoped to Zone DNS Edit for {rootDomain}. Haku creates the A and AAAA records for you.
      </FieldDescription>
    </Field>
  );
}

function ManualRecordFields({
  hostname,
  rootDomain,
  includeZoneBlock = false,
}: {
  hostname: string;
  rootDomain: string;
  includeZoneBlock?: boolean;
}) {
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-3">
        <CopyField label={`A · ${hostname}`} value={SERVER_IPV4} />
        <CopyField label={`AAAA · ${hostname}`} value={SERVER_IPV6} />
      </div>
      <div className="flex flex-col gap-2 border border-border bg-card p-3">
        <Text variant="label" size="xs">
          Later, for your Domains
        </Text>
        <CopyField label={`MX · ${rootDomain}`} value={`10 ${hostname}`} />
        <Text variant="caption" size="xs">
          Add this MX record when you connect a Domain in the console.
        </Text>
      </div>
      {includeZoneBlock && (
        <Collapsible>
          <CollapsibleTrigger>Zone file format</CollapsibleTrigger>
          <CollapsibleContent className="pt-2">
            <CodeBlock
              language="text"
              filename={`${rootDomain}.zone`}
              code={zoneSnippetFor(hostname)}
            />
          </CollapsibleContent>
        </Collapsible>
      )}
    </div>
  );
}

function DnsFailureAlert({ hostname }: { hostname: string }) {
  return (
    <Alert variant="destructive">
      <AlertTitle>AAAA record not found for {hostname}</AlertTitle>
      <AlertDescription>
        DNS lookup did not return {SERVER_IPV6} for {hostname}. Add the AAAA record at your DNS
        provider or wait a few minutes for propagation, then check again.
      </AlertDescription>
    </Alert>
  );
}

function ConsoleHandoff({
  email,
  hostname,
  dnsOutcome,
  onSignOut,
}: {
  email: string;
  hostname: string;
  dnsOutcome: DnsOutcome | null;
  onSignOut: () => void;
}) {
  return (
    <div className="flex flex-col gap-4 border border-border bg-card p-4">
      <div className="flex items-center justify-between gap-3">
        <Text variant="title" size="sm">
          Signed in as Administrator
        </Text>
        <Status state="success">Active</Status>
      </div>
      <Text variant="muted" size="xs">
        {email} · {hostname}
        {dnsOutcome === "skipped" ? " · DNS check pending" : " · DNS verified"}
      </Text>
      <div className="flex justify-end">
        <Button variant="outline" onClick={onSignOut}>
          Sign out
        </Button>
      </div>
    </div>
  );
}

function SetupHintCollapsible({ hostname, smtp }: { hostname: string; smtp: boolean }) {
  return (
    <Collapsible>
      <CollapsibleTrigger>Next steps</CollapsibleTrigger>
      <CollapsibleContent className="pt-2">
        <div className="flex flex-col gap-2 border-l border-border pl-3">
          <Text variant="caption" size="xs">
            Add your first Domain in the console and point its MX record to {hostname}.
          </Text>
          {!smtp && (
            <Text variant="caption" size="xs">
              Email sign-in links are off on this install. You can issue sign-in links from the
              console whenever you invite another User.
            </Text>
          )}
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}

/* ----------------------------------------------------------- route entrypoint */

function Prototype() {
  const { variant } = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const [d, setD] = useState<Deployment>({
    setupDone: false,
    smtp: true,
    github: false,
    cloudflare: true,
    dnsPasses: true,
  });
  const [resetCount, setResetCount] = useState(0);

  const finishSetup = () => setD((s) => ({ ...s, setupDone: true }));
  const restart = () => setResetCount((n) => n + 1);

  const go = (step: number) => {
    const next = keys[(keys.indexOf(variant) + step + keys.length) % keys.length] ?? "A";
    void navigate({ search: { variant: next }, replace: true });
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest("input,textarea,[contenteditable]")) return;
      if (e.key === "ArrowLeft") go(-1);
      if (e.key === "ArrowRight") go(1);
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  });

  const View = { A: VariantA, B: VariantB, C: VariantC }[variant];
  return (
    <>
      <View key={`${variant}-${d.setupDone}-${resetCount}`} d={d} finishSetup={finishSetup} />
      <StatePanel d={d} setD={setD} onRestart={restart} />
      <Switcher variant={variant} go={go} screen={d.setupDone ? "sign-in" : "setup"} />
    </>
  );
}

/* ========================================================= A: Transcript frame */

function VariantA({ d, finishSetup }: VariantProps) {
  const flow = useSetupFlow(d);
  const signIn = useSignInFlow();
  const emailId = useId();
  const hostId = useId();
  const signInId = useId();

  return (
    <main className="relative isolate flex min-h-under-header items-center justify-center p-4 pb-16">
      <AsciiBackground />
      {!d.setupDone ? (
        <section className="flex w-full max-w-xl flex-col border border-border bg-background lit-edge">
          <header className="flex items-center justify-between gap-4 border-b border-border px-6 py-4">
            <BrandLockup />
            <Text variant="caption" size="xs" numeric>
              {String(flow.stepIndex + 1).padStart(2, "0")} / 05
            </Text>
          </header>

          <div className="flex flex-col gap-6 p-6">
            <div className="flex flex-col gap-1">
              <Text variant="heading" level={1} size="lg">
                First-run setup
              </Text>
              <Text variant="muted" size="xs">
                One question at a time. Answer each prompt to bring Haku online.
              </Text>
            </div>

            {flow.stepIndex > 0 && (
              <div className="flex flex-col gap-2 border-y border-border py-3">
                {flow.stepIndex > 0 && (
                  <TranscriptRow
                    label="Administrator"
                    value={flow.email}
                    onEdit={flow.step !== "done" ? () => flow.editStep("email") : undefined}
                  />
                )}
                {flow.stepIndex > 1 && (
                  <TranscriptRow
                    label="Mail hostname"
                    value={flow.hostname}
                    onEdit={flow.step !== "done" ? () => flow.editStep("hostname") : undefined}
                  />
                )}
                {flow.stepIndex >= 2 && (
                  <TranscriptRow
                    state={d.cloudflare ? "info" : "neutral"}
                    label="Nameservers"
                    value={
                      d.cloudflare
                        ? `Cloudflare detected (${flow.rootDomain})`
                        : `Other DNS provider (${flow.rootDomain})`
                    }
                  />
                )}
                {flow.dnsSummary && flow.step === "done" && (
                  <TranscriptRow
                    state={flow.dnsOutcome === "verified" ? "success" : "warning"}
                    label="DNS records"
                    value={flow.dnsSummary}
                  />
                )}
              </div>
            )}

            {flow.step === "email" && (
              <form
                className="flex flex-col gap-4"
                onSubmit={(e) => {
                  e.preventDefault();
                  flow.submitEmail();
                }}
              >
                <PromptLine mark={<Glyph name="caret-right" />}>
                  <Field data-invalid={flow.emailError ? true : undefined}>
                    <FieldLabel htmlFor={emailId}>Administrator email</FieldLabel>
                    <Input
                      id={emailId}
                      type="email"
                      value={flow.emailDraft}
                      onChange={(e) => flow.setEmailDraft(e.target.value)}
                      placeholder={DEFAULT_EMAIL}
                      aria-invalid={flow.emailError ? true : undefined}
                    />
                    {flow.emailError ? (
                      <FieldError>{flow.emailError}</FieldError>
                    ) : (
                      <FieldDescription>
                        No password needed. Haku signs you in with one-time links.
                      </FieldDescription>
                    )}
                  </Field>
                </PromptLine>
                <div className="flex items-center justify-between gap-2">
                  <EnterHint />
                  <Button type="submit">Continue</Button>
                </div>
              </form>
            )}

            {flow.step === "hostname" && (
              <form
                className="flex flex-col gap-4"
                onSubmit={(e) => {
                  e.preventDefault();
                  flow.submitHostname();
                }}
              >
                <PromptLine mark={<Glyph name="caret-right" />}>
                  <Field data-invalid={flow.hostError ? true : undefined}>
                    <FieldLabel htmlFor={hostId}>Public mail hostname</FieldLabel>
                    <Input
                      id={hostId}
                      value={flow.hostDraft}
                      onChange={(e) => flow.setHostDraft(e.target.value)}
                      placeholder={DEFAULT_HOST}
                      disabled={flow.probingNs}
                      aria-invalid={flow.hostError ? true : undefined}
                    />
                    {flow.hostError ? (
                      <FieldError>{flow.hostError}</FieldError>
                    ) : (
                      <FieldDescription>Mail clients and MX records point here.</FieldDescription>
                    )}
                  </Field>
                  {flow.probingNs && (
                    <StatusMark state="loading">
                      Checking nameservers for {rootDomainOf(flow.hostDraft || DEFAULT_HOST)}
                    </StatusMark>
                  )}
                </PromptLine>
                <div className="flex items-center justify-between gap-2">
                  <EnterHint />
                  <Button type="submit" disabled={flow.probingNs}>
                    {flow.probingNs ? "Checking DNS" : "Continue"}
                  </Button>
                </div>
              </form>
            )}

            {flow.step === "dns" && (
              <form
                className="flex flex-col gap-4"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (flow.dnsMode === "cloudflare") flow.submitCloudflare();
                  else flow.submitManualDns();
                }}
              >
                <PromptLine mark={<Glyph name="caret-right" />}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Text variant="title" size="sm">
                      {d.cloudflare ? "Configure Cloudflare DNS" : "Add DNS records"}
                    </Text>
                    {d.cloudflare && (
                      <SegmentedControl
                        aria-label="DNS setup method"
                        value={flow.dnsMode}
                        onValueChange={(v) => flow.setDnsMode(v as DnsMode)}
                        options={[
                          { value: "cloudflare", label: "Cloudflare" },
                          { value: "manual", label: "By hand" },
                        ]}
                      />
                    )}
                  </div>

                  {flow.dnsMode === "cloudflare" ? (
                    <div className="flex flex-col gap-3">
                      <CloudflareTokenField
                        value={flow.cfToken}
                        onChange={flow.setCfToken}
                        rootDomain={flow.rootDomain}
                        disabled={flow.creatingRecords}
                      />
                      {flow.creatingRecords && (
                        <StatusMark state="loading">
                          Creating A and AAAA records for {flow.hostname}
                        </StatusMark>
                      )}
                    </div>
                  ) : (
                    <ManualRecordFields hostname={flow.hostname} rootDomain={flow.rootDomain} />
                  )}
                </PromptLine>

                <div className="flex items-center justify-between gap-2">
                  <EnterHint />
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      onClick={flow.skipCheck}
                      disabled={flow.creatingRecords}
                    >
                      Skip, check later
                    </Button>
                    <Button type="submit" disabled={flow.creatingRecords}>
                      {flow.dnsMode === "cloudflare"
                        ? flow.creatingRecords
                          ? "Creating records"
                          : "Create and verify"
                        : "Check DNS records"}
                    </Button>
                  </div>
                </div>
              </form>
            )}

            {flow.step === "verify" && (
              <form
                className="flex flex-col gap-4"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (flow.checkStatus === "passed") flow.finishFromVerify();
                  else if (flow.checkStatus === "failed") flow.retryCheck();
                }}
              >
                <PromptLine mark={<Glyph name="caret-right" />}>
                  <Text variant="title" size="sm">
                    Verifying DNS for {flow.hostname}
                  </Text>
                  <div className="flex flex-col gap-2 border border-border bg-card p-3">
                    <div className="flex items-center justify-between gap-4">
                      <Text variant="code" size="xs">
                        A · {SERVER_IPV4}
                      </Text>
                      <StatusMark state={flow.recordStates.a}>
                        {flow.recordStates.a === "loading"
                          ? "Checking"
                          : flow.recordStates.a === "success"
                            ? "Resolved"
                            : "Not found"}
                      </StatusMark>
                    </div>
                    <div className="flex items-center justify-between gap-4">
                      <Text variant="code" size="xs">
                        AAAA · {SERVER_IPV6}
                      </Text>
                      <StatusMark state={flow.recordStates.aaaa}>
                        {flow.recordStates.aaaa === "loading"
                          ? "Checking"
                          : flow.recordStates.aaaa === "success"
                            ? "Resolved"
                            : "Not found"}
                      </StatusMark>
                    </div>
                  </div>
                  {flow.slowCheck && (
                    <ProgressBar label="Waiting for DNS propagation" valueText="Checking" />
                  )}
                  {flow.checkStatus === "failed" && <DnsFailureAlert hostname={flow.hostname} />}
                </PromptLine>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  {flow.checkStatus !== "checking" ? <EnterHint /> : <span />}
                  <div className="flex items-center gap-2">
                    {flow.checkStatus !== "passed" && (
                      <Button type="button" variant="outline" onClick={flow.skipCheck}>
                        Skip, check later
                      </Button>
                    )}
                    {flow.checkStatus === "failed" && (
                      <Button type="button" variant="outline" onClick={() => flow.editStep("dns")}>
                        View records
                      </Button>
                    )}
                    {flow.checkStatus === "passed" && (
                      <Button type="submit">Create Administrator and sign in</Button>
                    )}
                    {flow.checkStatus === "failed" && <Button type="submit">Check again</Button>}
                  </div>
                </div>
              </form>
            )}

            {flow.step === "done" && (
              <div className="flex flex-col gap-4">
                {flow.enteredConsole ? (
                  <ConsoleHandoff
                    email={flow.email}
                    hostname={flow.hostname}
                    dnsOutcome={flow.dnsOutcome}
                    onSignOut={finishSetup}
                  />
                ) : (
                  <>
                    <PromptLine mark={<StatusGlyph state="success" />} wide>
                      <Text variant="title" size="sm">
                        Administrator created and signed in
                      </Text>
                      <Text variant="muted" size="xs">
                        {flow.email} is ready to manage Domains and Mail Accounts on {flow.hostname}
                        .
                      </Text>
                    </PromptLine>
                    <SetupHintCollapsible hostname={flow.hostname} smtp={d.smtp} />
                    <Divider />
                    <div className="flex items-center justify-between gap-2">
                      <Button variant="outline" onClick={finishSetup}>
                        Sign out
                      </Button>
                      <Button onClick={flow.openConsole}>Open console</Button>
                    </div>
                  </>
                )}
              </div>
            )}
          </div>
        </section>
      ) : (
        <SignInFrameA d={d} signIn={signIn} inputId={signInId} />
      )}
    </main>
  );
}

function TranscriptRow({
  label,
  value,
  state = "success",
  onEdit,
}: {
  label: string;
  value: string;
  state?: StatusState | undefined;
  onEdit?: (() => void) | undefined;
}) {
  return (
    <div className="flex items-center gap-3">
      <StatusGlyph state={state} />
      <Text variant="caption" size="xs" className="w-28 shrink-0">
        {label}
      </Text>
      <Text variant="title" size="xs" className="min-w-0 flex-1 truncate">
        {value}
      </Text>
      {onEdit && (
        <Button type="button" variant="link" size="xs" onClick={onEdit}>
          Edit
        </Button>
      )}
    </div>
  );
}

function SignInFrameA({
  d,
  signIn,
  inputId,
}: {
  d: Deployment;
  signIn: SignInFlow;
  inputId: string;
}) {
  return (
    <section className="flex w-full max-w-md flex-col border border-border bg-background lit-edge">
      <header className="flex items-center justify-between gap-4 border-b border-border px-6 py-4">
        <BrandLockup />
        <Text variant="caption" size="xs">
          Console
        </Text>
      </header>

      <div className="flex flex-col gap-6 p-6">
        <Text variant="heading" level={1} size="lg">
          Sign in
        </Text>

        {signIn.phase === "sent" ? (
          <div className="flex flex-col gap-4">
            <TranscriptRow label="Email" value={signIn.email} onEdit={signIn.reset} />
            <Divider />
            <PromptLine mark={<StatusGlyph state="success" />} wide>
              <Text variant="title" size="sm">
                Sign-in link sent
              </Text>
              <Text variant="muted" size="xs">
                Check your inbox for a one-time link to sign in to Haku.
              </Text>
            </PromptLine>
            <div className="flex justify-end">
              <Button variant="outline" onClick={signIn.reset}>
                Use another email
              </Button>
            </div>
          </div>
        ) : signIn.phase === "github" ? (
          <div className="flex flex-col gap-4">
            <PromptLine mark={<StatusGlyph state="loading" />} wide>
              <Text variant="title" size="sm">
                Continuing with GitHub
              </Text>
              <Text variant="muted" size="xs">
                Waiting for GitHub to confirm your account.
              </Text>
            </PromptLine>
            <div className="flex justify-end">
              <Button variant="outline" onClick={signIn.reset}>
                Back
              </Button>
            </div>
          </div>
        ) : d.smtp ? (
          <form
            className="flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              signIn.submitEmail();
            }}
          >
            <PromptLine mark={<Glyph name="caret-right" />}>
              <Field data-invalid={signIn.error ? true : undefined}>
                <FieldLabel htmlFor={inputId}>Email</FieldLabel>
                <Input
                  id={inputId}
                  type="email"
                  value={signIn.draft}
                  onChange={(e) => signIn.setDraft(e.target.value)}
                  placeholder="you@example.org"
                  disabled={signIn.phase === "sending"}
                  aria-invalid={signIn.error ? true : undefined}
                />
                {signIn.error ? (
                  <FieldError>{signIn.error}</FieldError>
                ) : (
                  <FieldDescription>We will email you a one-time sign-in link.</FieldDescription>
                )}
              </Field>
              {signIn.phase === "sending" && (
                <StatusMark state="loading">Sending sign-in link</StatusMark>
              )}
            </PromptLine>
            <div className="flex items-center justify-between gap-2">
              <EnterHint />
              <Button type="submit" disabled={signIn.phase === "sending"}>
                Email sign-in link
              </Button>
            </div>
            {d.github && (
              <>
                <FieldSeparator>or</FieldSeparator>
                <Button type="button" variant="outline" onClick={signIn.useGitHub}>
                  Continue with GitHub
                </Button>
              </>
            )}
          </form>
        ) : (
          <div className="flex flex-col gap-4">
            <PromptLine mark={<StatusGlyph state="info" />} wide>
              <Text variant="title" size="sm">
                Ask your Administrator for a sign-in link
              </Text>
              <Text variant="muted" size="xs">
                Email sign-in links are not enabled on this deployment. Ask your Administrator to
                send you a sign-in link.
              </Text>
            </PromptLine>
            {d.github && (
              <>
                <Divider />
                <Button onClick={signIn.useGitHub}>Continue with GitHub</Button>
              </>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

/* ======================================================== B: Rail + transcript */

const railTitles: Record<SetupStep, { heading: string; note: string }> = {
  email: {
    heading: "Administrator email",
    note: "First User on this install. Signs in with one-time links, no password.",
  },
  hostname: {
    heading: "Public mail hostname",
    note: "Mail clients and Domain MX records point to this host.",
  },
  dns: {
    heading: "DNS records",
    note: "Point the mail hostname at this server before verifying propagation.",
  },
  verify: {
    heading: "Live DNS check",
    note: "Confirming that DNS resolvers return this server's addresses.",
  },
  done: {
    heading: "Setup complete",
    note: "Administrator created and signed in.",
  },
};

function VariantB({ d, finishSetup }: VariantProps) {
  const flow = useSetupFlow(d);
  const signIn = useSignInFlow();
  const emailId = useId();
  const hostId = useId();
  const signInId = useId();

  const railStatus: { state: StatusState; label: string } =
    flow.step === "done"
      ? { state: "success", label: "Ready" }
      : flow.probingNs ||
          flow.creatingRecords ||
          (flow.step === "verify" && flow.checkStatus === "checking")
        ? { state: "loading", label: "Checking" }
        : flow.step === "verify" && flow.checkStatus === "failed"
          ? { state: "error", label: "DNS error" }
          : { state: "neutral", label: "First run" };

  return (
    <main className="relative isolate flex min-h-under-header items-center justify-center p-4 pb-16">
      <AsciiBackground />
      {!d.setupDone ? (
        <section className="grid w-full max-w-3xl border border-border bg-background lit-edge md:grid-cols-rail">
          <aside className="flex flex-col justify-between gap-6 border-b border-border bg-card p-6 md:border-r md:border-b-0">
            <div className="flex flex-col gap-6">
              <BrandLockup />
              <Steps orientation="vertical" current={flow.stepIndex}>
                <Step
                  label="Administrator"
                  description={flow.stepIndex > 0 ? flow.email : undefined}
                />
                <Step
                  label="Mail hostname"
                  description={flow.stepIndex > 1 ? flow.hostname : undefined}
                />
                <Step
                  label="DNS"
                  description={
                    flow.stepIndex > 2
                      ? flow.dnsMethod === "cloudflare"
                        ? "Cloudflare"
                        : "Manual"
                      : flow.step === "dns"
                        ? d.cloudflare
                          ? "Cloudflare detected"
                          : "Other provider"
                        : undefined
                  }
                />
                <Step
                  label="Live check"
                  description={
                    flow.stepIndex > 3
                      ? flow.dnsOutcome === "verified"
                        ? "Verified"
                        : "Skipped"
                      : undefined
                  }
                />
                <Step label="Done" />
              </Steps>
            </div>

            <div className="flex items-center justify-between gap-2 border-t border-border pt-4">
              <Status state={railStatus.state}>{railStatus.label}</Status>
            </div>
          </aside>

          <div className="flex min-w-0 flex-col justify-between gap-6 p-6 md:p-8">
            <div className="flex flex-col gap-6">
              <div className="flex flex-col gap-1">
                <Text variant="heading" level={1} size="lg">
                  {railTitles[flow.step].heading}
                </Text>
                <Text variant="muted" size="xs">
                  {railTitles[flow.step].note}
                </Text>
              </div>

              {flow.step === "email" && (
                <form
                  id="b-email-form"
                  className="flex flex-col gap-4"
                  onSubmit={(e) => {
                    e.preventDefault();
                    flow.submitEmail();
                  }}
                >
                  <PromptLine mark={<Glyph name="caret-right" />}>
                    <Field data-invalid={flow.emailError ? true : undefined}>
                      <FieldLabel htmlFor={emailId}>Email</FieldLabel>
                      <Input
                        id={emailId}
                        type="email"
                        value={flow.emailDraft}
                        onChange={(e) => flow.setEmailDraft(e.target.value)}
                        placeholder={DEFAULT_EMAIL}
                        aria-invalid={flow.emailError ? true : undefined}
                      />
                      {flow.emailError && <FieldError>{flow.emailError}</FieldError>}
                    </Field>
                  </PromptLine>
                </form>
              )}

              {flow.step === "hostname" && (
                <form
                  id="b-host-form"
                  className="flex flex-col gap-4"
                  onSubmit={(e) => {
                    e.preventDefault();
                    flow.submitHostname();
                  }}
                >
                  <PromptLine mark={<Glyph name="caret-right" />}>
                    <Field data-invalid={flow.hostError ? true : undefined}>
                      <FieldLabel htmlFor={hostId}>Hostname</FieldLabel>
                      <Input
                        id={hostId}
                        value={flow.hostDraft}
                        onChange={(e) => flow.setHostDraft(e.target.value)}
                        placeholder={DEFAULT_HOST}
                        disabled={flow.probingNs}
                        aria-invalid={flow.hostError ? true : undefined}
                      />
                      {flow.hostError && <FieldError>{flow.hostError}</FieldError>}
                    </Field>
                    {flow.probingNs && (
                      <StatusMark state="loading">
                        Looking up nameservers for {rootDomainOf(flow.hostDraft || DEFAULT_HOST)}
                      </StatusMark>
                    )}
                  </PromptLine>
                </form>
              )}

              {flow.step === "dns" && (
                <form
                  id="b-dns-form"
                  className="flex flex-col gap-4"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (flow.dnsMode === "cloudflare") flow.submitCloudflare();
                    else flow.submitManualDns();
                  }}
                >
                  <div className="flex flex-wrap items-center justify-between gap-3 border border-border bg-card px-3 py-2">
                    <StatusMark state={d.cloudflare ? "info" : "neutral"}>
                      {d.cloudflare
                        ? `Cloudflare nameservers detected for ${flow.rootDomain}`
                        : `External DNS provider for ${flow.rootDomain}`}
                    </StatusMark>
                    {d.cloudflare && (
                      <SegmentedControl
                        aria-label="DNS configuration method"
                        value={flow.dnsMode}
                        onValueChange={(v) => flow.setDnsMode(v as DnsMode)}
                        options={[
                          { value: "cloudflare", label: "Connect" },
                          { value: "manual", label: "Manual" },
                        ]}
                      />
                    )}
                  </div>

                  {flow.dnsMode === "cloudflare" ? (
                    <PromptLine mark={<Glyph name="caret-right" />}>
                      <CloudflareTokenField
                        value={flow.cfToken}
                        onChange={flow.setCfToken}
                        rootDomain={flow.rootDomain}
                        disabled={flow.creatingRecords}
                      />
                      {flow.creatingRecords && (
                        <StatusMark state="loading">
                          Writing A and AAAA records to Cloudflare
                        </StatusMark>
                      )}
                    </PromptLine>
                  ) : (
                    <ManualRecordFields hostname={flow.hostname} rootDomain={flow.rootDomain} />
                  )}
                </form>
              )}

              {flow.step === "verify" && (
                <div className="flex flex-col gap-4">
                  <Ledger columns="4rem 1fr auto" minWidth="0">
                    <LedgerHeader>
                      <LedgerCell>Type</LedgerCell>
                      <LedgerCell>Target</LedgerCell>
                      <LedgerCell>Status</LedgerCell>
                    </LedgerHeader>
                    <LedgerRow>
                      <LedgerCell>
                        <Text variant="title" size="xs">
                          A
                        </Text>
                      </LedgerCell>
                      <LedgerCell>
                        <Text variant="body" size="xs" numeric>
                          {SERVER_IPV4}
                        </Text>
                      </LedgerCell>
                      <LedgerCell>
                        <StatusMark state={flow.recordStates.a}>
                          {flow.recordStates.a === "loading"
                            ? "Checking"
                            : flow.recordStates.a === "success"
                              ? "Pass"
                              : "Missing"}
                        </StatusMark>
                      </LedgerCell>
                    </LedgerRow>
                    <LedgerRow>
                      <LedgerCell>
                        <Text variant="title" size="xs">
                          AAAA
                        </Text>
                      </LedgerCell>
                      <LedgerCell>
                        <Text variant="body" size="xs" numeric>
                          {SERVER_IPV6}
                        </Text>
                      </LedgerCell>
                      <LedgerCell>
                        <StatusMark state={flow.recordStates.aaaa}>
                          {flow.recordStates.aaaa === "loading"
                            ? "Checking"
                            : flow.recordStates.aaaa === "success"
                              ? "Pass"
                              : "Missing"}
                        </StatusMark>
                      </LedgerCell>
                    </LedgerRow>
                  </Ledger>

                  {flow.slowCheck && (
                    <ProgressBar label="Checking DNS propagation" valueText="Waiting" />
                  )}
                  {flow.checkStatus === "failed" && <DnsFailureAlert hostname={flow.hostname} />}
                </div>
              )}

              {flow.step === "done" &&
                (flow.enteredConsole ? (
                  <ConsoleHandoff
                    email={flow.email}
                    hostname={flow.hostname}
                    dnsOutcome={flow.dnsOutcome}
                    onSignOut={finishSetup}
                  />
                ) : (
                  <div className="flex flex-col gap-4">
                    <div className="flex flex-col gap-2 border border-border bg-card p-4">
                      <TranscriptRow label="Administrator" value={flow.email} />
                      <TranscriptRow label="Mail hostname" value={flow.hostname} />
                      <TranscriptRow
                        state={flow.dnsOutcome === "verified" ? "success" : "warning"}
                        label="DNS"
                        value={
                          flow.dnsOutcome === "verified"
                            ? "A and AAAA verified"
                            : "Skipped, check later"
                        }
                      />
                    </div>
                    <SetupHintCollapsible hostname={flow.hostname} smtp={d.smtp} />
                  </div>
                ))}
            </div>

            {!flow.enteredConsole && (
              <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
                <div>
                  {flow.step === "email" && <EnterHint />}
                  {flow.step === "hostname" && (
                    <Button
                      variant="outline"
                      onClick={() => flow.editStep("email")}
                      disabled={flow.probingNs}
                    >
                      Back
                    </Button>
                  )}
                  {flow.step === "dns" && (
                    <Button
                      variant="outline"
                      onClick={() => flow.editStep("hostname")}
                      disabled={flow.creatingRecords}
                    >
                      Back
                    </Button>
                  )}
                  {flow.step === "verify" && (
                    <Button variant="outline" onClick={() => flow.editStep("dns")}>
                      DNS records
                    </Button>
                  )}
                  {flow.step === "done" && (
                    <Button variant="outline" onClick={finishSetup}>
                      Sign out
                    </Button>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  {flow.step === "email" && (
                    <Button type="submit" form="b-email-form">
                      Continue
                    </Button>
                  )}
                  {flow.step === "hostname" && (
                    <Button type="submit" form="b-host-form" disabled={flow.probingNs}>
                      {flow.probingNs ? "Checking DNS" : "Continue"}
                    </Button>
                  )}
                  {flow.step === "dns" && (
                    <>
                      <Button
                        variant="outline"
                        onClick={flow.skipCheck}
                        disabled={flow.creatingRecords}
                      >
                        Skip, check later
                      </Button>
                      <Button type="submit" form="b-dns-form" disabled={flow.creatingRecords}>
                        {flow.dnsMode === "cloudflare"
                          ? flow.creatingRecords
                            ? "Creating records"
                            : "Connect and verify"
                          : "Check DNS records"}
                      </Button>
                    </>
                  )}
                  {flow.step === "verify" && flow.checkStatus !== "passed" && (
                    <Button variant="outline" onClick={flow.skipCheck}>
                      Skip, check later
                    </Button>
                  )}
                  {flow.step === "verify" && flow.checkStatus === "failed" && (
                    <Button onClick={flow.retryCheck}>Check again</Button>
                  )}
                  {flow.step === "verify" && flow.checkStatus === "passed" && (
                    <Button onClick={flow.finishFromVerify}>Finish and sign in</Button>
                  )}
                  {flow.step === "done" && <Button onClick={flow.openConsole}>Open console</Button>}
                </div>
              </footer>
            )}
          </div>
        </section>
      ) : (
        <SignInRailB d={d} signIn={signIn} inputId={signInId} />
      )}
    </main>
  );
}

function SignInRailB({
  d,
  signIn,
  inputId,
}: {
  d: Deployment;
  signIn: SignInFlow;
  inputId: string;
}) {
  return (
    <section className="grid w-full max-w-2xl border border-border bg-background lit-edge md:grid-cols-rail">
      <aside className="flex flex-col justify-between gap-6 border-b border-border bg-card p-6 md:border-r md:border-b-0">
        <div className="flex flex-col gap-3">
          <BrandLockup />
          <Text variant="muted" size="xs">
            Sign in to the Haku console to manage Organizations, Instances and Domains.
          </Text>
        </div>
        <Status state={signIn.phase === "sent" ? "success" : d.smtp ? "neutral" : "info"}>
          {signIn.phase === "sent"
            ? "Link sent"
            : d.smtp
              ? "Magic link"
              : d.github
                ? "GitHub"
                : "Administrator link"}
        </Status>
      </aside>

      <div className="flex min-w-0 flex-col justify-between gap-6 p-6 md:p-8">
        <div className="flex flex-col gap-4">
          <Text variant="heading" level={1} size="lg">
            Sign in
          </Text>

          {signIn.phase === "sent" ? (
            <div className="flex flex-col gap-4">
              <PromptLine mark={<StatusGlyph state="success" />} wide>
                <Text variant="title" size="sm">
                  Check {signIn.email}
                </Text>
                <Text variant="muted" size="xs">
                  Open the link we sent to finish signing in.
                </Text>
              </PromptLine>
              <div>
                <Button variant="outline" onClick={signIn.reset}>
                  Use another email
                </Button>
              </div>
            </div>
          ) : signIn.phase === "github" ? (
            <div className="flex flex-col gap-4">
              <StatusMark state="loading">Redirecting to GitHub</StatusMark>
              <div>
                <Button variant="outline" onClick={signIn.reset}>
                  Back
                </Button>
              </div>
            </div>
          ) : d.smtp ? (
            <form
              className="flex flex-col gap-4"
              onSubmit={(e) => {
                e.preventDefault();
                signIn.submitEmail();
              }}
            >
              <PromptLine mark={<Glyph name="caret-right" />}>
                <Field data-invalid={signIn.error ? true : undefined}>
                  <FieldLabel htmlFor={inputId}>Email</FieldLabel>
                  <Input
                    id={inputId}
                    type="email"
                    value={signIn.draft}
                    onChange={(e) => signIn.setDraft(e.target.value)}
                    placeholder="you@example.org"
                    disabled={signIn.phase === "sending"}
                    aria-invalid={signIn.error ? true : undefined}
                  />
                  {signIn.error && <FieldError>{signIn.error}</FieldError>}
                </Field>
                {signIn.phase === "sending" && (
                  <StatusMark state="loading">Sending sign-in link</StatusMark>
                )}
              </PromptLine>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <EnterHint />
                <div className="flex items-center gap-2">
                  {d.github && (
                    <Button type="button" variant="outline" onClick={signIn.useGitHub}>
                      GitHub
                    </Button>
                  )}
                  <Button type="submit" disabled={signIn.phase === "sending"}>
                    Email sign-in link
                  </Button>
                </div>
              </div>
            </form>
          ) : (
            <div className="flex flex-col gap-4">
              <Text variant="body" size="xs">
                Email sign-in links are off. Ask your Administrator for a sign-in link.
              </Text>
              {d.github && (
                <div>
                  <Button onClick={signIn.useGitHub}>Continue with GitHub</Button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

/* ========================================================= C: Command ledger */

function VariantC({ d, finishSetup }: VariantProps) {
  const flow = useSetupFlow(d);
  const signIn = useSignInFlow();
  const emailId = useId();
  const hostId = useId();
  const signInId = useId();

  const headerStatus: { state: StatusState; label: string } =
    flow.step === "done"
      ? { state: "success", label: "Signed in" }
      : flow.probingNs ||
          flow.creatingRecords ||
          (flow.step === "verify" && flow.checkStatus === "checking")
        ? { state: "loading", label: "Checking" }
        : flow.step === "verify" && flow.checkStatus === "failed"
          ? { state: "error", label: "Check failed" }
          : { state: "neutral", label: `Step ${flow.stepIndex + 1} of 5` };

  return (
    <main className="relative isolate flex min-h-under-header justify-center px-4">
      <AsciiBackground />
      {!d.setupDone ? (
        <section className="flex min-h-under-header w-full max-w-2xl flex-col border-x border-border bg-background/95 pb-16">
          <header className="flex items-center justify-between gap-4 border-b border-border px-6 py-4">
            <div className="flex items-center gap-4">
              <BrandLockup />
              <Text variant="heading" level={1} size="sm">
                First-run setup
              </Text>
            </div>
            <Status state={headerStatus.state}>{headerStatus.label}</Status>
          </header>

          <div className="flex flex-1 flex-col gap-6 px-6 py-8">
            {flow.stepIndex > 0 && (
              <Ledger columns="9rem 1fr auto" minWidth="0">
                <LedgerHeader>
                  <LedgerCell>Step</LedgerCell>
                  <LedgerCell>Value</LedgerCell>
                  <LedgerCell />
                </LedgerHeader>
                {flow.stepIndex > 0 && (
                  <LedgerRow>
                    <LedgerCell>
                      <Text variant="caption" size="xs">
                        Administrator
                      </Text>
                    </LedgerCell>
                    <LedgerCell>
                      <Text variant="title" size="xs">
                        {flow.email}
                      </Text>
                    </LedgerCell>
                    <LedgerActions>
                      {flow.step !== "done" && (
                        <Button variant="link" size="xs" onClick={() => flow.editStep("email")}>
                          Change
                        </Button>
                      )}
                    </LedgerActions>
                  </LedgerRow>
                )}
                {flow.stepIndex > 1 && (
                  <LedgerRow>
                    <LedgerCell>
                      <Text variant="caption" size="xs">
                        Mail hostname
                      </Text>
                    </LedgerCell>
                    <LedgerCell>
                      <Text variant="title" size="xs">
                        {flow.hostname}
                      </Text>
                    </LedgerCell>
                    <LedgerActions>
                      {flow.step !== "done" && (
                        <Button variant="link" size="xs" onClick={() => flow.editStep("hostname")}>
                          Change
                        </Button>
                      )}
                    </LedgerActions>
                  </LedgerRow>
                )}
                {flow.stepIndex >= 2 && (
                  <LedgerRow>
                    <LedgerCell>
                      <Text variant="caption" size="xs">
                        DNS provider
                      </Text>
                    </LedgerCell>
                    <LedgerCell>
                      <StatusMark state={d.cloudflare ? "info" : "neutral"}>
                        {d.cloudflare ? "Cloudflare detected" : "Other provider"}
                      </StatusMark>
                    </LedgerCell>
                    <LedgerCell />
                  </LedgerRow>
                )}
                {flow.dnsSummary && flow.step === "done" && (
                  <LedgerRow>
                    <LedgerCell>
                      <Text variant="caption" size="xs">
                        DNS check
                      </Text>
                    </LedgerCell>
                    <LedgerCell>
                      <StatusMark state={flow.dnsOutcome === "verified" ? "success" : "warning"}>
                        {flow.dnsSummary}
                      </StatusMark>
                    </LedgerCell>
                    <LedgerCell />
                  </LedgerRow>
                )}
              </Ledger>
            )}

            {flow.step === "email" && (
              <form
                className="flex flex-col gap-4 border-l-2 border-foreground pl-4"
                onSubmit={(e) => {
                  e.preventDefault();
                  flow.submitEmail();
                }}
              >
                <div className="flex flex-col gap-1">
                  <Text variant="title" size="sm">
                    Create the Administrator
                  </Text>
                  <Text variant="muted" size="xs">
                    Haku uses magic sign-in links instead of passwords. You are signed in once setup
                    finishes.
                  </Text>
                </div>
                <Field data-invalid={flow.emailError ? true : undefined}>
                  <FieldLabel htmlFor={emailId}>Administrator email</FieldLabel>
                  <Input
                    id={emailId}
                    type="email"
                    value={flow.emailDraft}
                    onChange={(e) => flow.setEmailDraft(e.target.value)}
                    placeholder={DEFAULT_EMAIL}
                    aria-invalid={flow.emailError ? true : undefined}
                  />
                  {flow.emailError && <FieldError>{flow.emailError}</FieldError>}
                </Field>
                <div className="flex items-center justify-between gap-2">
                  <EnterHint />
                  <Button type="submit">Continue</Button>
                </div>
              </form>
            )}

            {flow.step === "hostname" && (
              <form
                className="flex flex-col gap-4 border-l-2 border-foreground pl-4"
                onSubmit={(e) => {
                  e.preventDefault();
                  flow.submitHostname();
                }}
              >
                <div className="flex flex-col gap-1">
                  <Text variant="title" size="sm">
                    Set the public mail hostname
                  </Text>
                  <Text variant="muted" size="xs">
                    Mail clients connect here, and Domains point their MX records here.
                  </Text>
                </div>
                <Field data-invalid={flow.hostError ? true : undefined}>
                  <FieldLabel htmlFor={hostId}>Public mail hostname</FieldLabel>
                  <Input
                    id={hostId}
                    value={flow.hostDraft}
                    onChange={(e) => flow.setHostDraft(e.target.value)}
                    placeholder={DEFAULT_HOST}
                    disabled={flow.probingNs}
                    aria-invalid={flow.hostError ? true : undefined}
                  />
                  {flow.hostError && <FieldError>{flow.hostError}</FieldError>}
                </Field>
                {flow.probingNs && (
                  <StatusMark state="loading">
                    Querying nameservers for {rootDomainOf(flow.hostDraft || DEFAULT_HOST)}
                  </StatusMark>
                )}
                <div className="flex items-center justify-between gap-2">
                  <EnterHint />
                  <Button type="submit" disabled={flow.probingNs}>
                    {flow.probingNs ? "Checking nameservers" : "Continue"}
                  </Button>
                </div>
              </form>
            )}

            {flow.step === "dns" && (
              <div className="flex flex-col gap-4 border-l-2 border-foreground pl-4">
                <div className="flex flex-col gap-1">
                  <Text variant="title" size="sm">
                    Point {flow.hostname} to this server
                  </Text>
                  <Text variant="muted" size="xs">
                    {d.cloudflare
                      ? "Cloudflare manages this zone. Connect an API token or add the records yourself."
                      : "Add these records at your DNS provider, then run the live check."}
                  </Text>
                </div>

                {d.cloudflare ? (
                  <Tabs value={flow.dnsMode} onValueChange={(v) => flow.setDnsMode(v as DnsMode)}>
                    <TabsList variant="line">
                      <TabsTrigger value="cloudflare">Connect Cloudflare</TabsTrigger>
                      <TabsTrigger value="manual">Add records by hand</TabsTrigger>
                    </TabsList>
                    <TabsContent value="cloudflare" className="pt-4">
                      <form
                        className="flex flex-col gap-4"
                        onSubmit={(e) => {
                          e.preventDefault();
                          flow.submitCloudflare();
                        }}
                      >
                        <CloudflareTokenField
                          value={flow.cfToken}
                          onChange={flow.setCfToken}
                          rootDomain={flow.rootDomain}
                          disabled={flow.creatingRecords}
                        />
                        {flow.creatingRecords && (
                          <StatusMark state="loading">
                            Creating A and AAAA records in Cloudflare
                          </StatusMark>
                        )}
                        <div className="flex items-center justify-between gap-2">
                          <EnterHint />
                          <div className="flex items-center gap-2">
                            <Button
                              type="button"
                              variant="outline"
                              onClick={flow.skipCheck}
                              disabled={flow.creatingRecords}
                            >
                              Skip, check later
                            </Button>
                            <Button type="submit" disabled={flow.creatingRecords}>
                              {flow.creatingRecords ? "Creating records" : "Create and check"}
                            </Button>
                          </div>
                        </div>
                      </form>
                    </TabsContent>
                    <TabsContent value="manual" className="pt-4">
                      <div className="flex flex-col gap-4">
                        <ManualRecordFields
                          hostname={flow.hostname}
                          rootDomain={flow.rootDomain}
                          includeZoneBlock
                        />
                        <div className="flex items-center justify-between gap-2">
                          <EnterHint />
                          <div className="flex items-center gap-2">
                            <Button variant="outline" onClick={flow.skipCheck}>
                              Skip, check later
                            </Button>
                            <Button onClick={flow.submitManualDns}>Check DNS records</Button>
                          </div>
                        </div>
                      </div>
                    </TabsContent>
                  </Tabs>
                ) : (
                  <div className="flex flex-col gap-4">
                    <ManualRecordFields
                      hostname={flow.hostname}
                      rootDomain={flow.rootDomain}
                      includeZoneBlock
                    />
                    <div className="flex items-center justify-between gap-2">
                      <EnterHint />
                      <div className="flex items-center gap-2">
                        <Button variant="outline" onClick={flow.skipCheck}>
                          Skip, check later
                        </Button>
                        <Button onClick={flow.submitManualDns}>Check DNS records</Button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}

            {flow.step === "verify" && (
              <div className="flex flex-col gap-4 border-l-2 border-foreground pl-4">
                <Text variant="title" size="sm">
                  Live DNS check for {flow.hostname}
                </Text>
                <Ledger columns="4rem 1fr auto" minWidth="0">
                  <LedgerHeader>
                    <LedgerCell>Type</LedgerCell>
                    <LedgerCell>Expected</LedgerCell>
                    <LedgerCell>Result</LedgerCell>
                  </LedgerHeader>
                  <LedgerRow>
                    <LedgerCell>
                      <Text variant="title" size="xs">
                        A
                      </Text>
                    </LedgerCell>
                    <LedgerCell>
                      <Text variant="body" size="xs" numeric>
                        {SERVER_IPV4}
                      </Text>
                    </LedgerCell>
                    <LedgerCell>
                      <StatusMark state={flow.recordStates.a}>
                        {flow.recordStates.a === "loading"
                          ? "Checking"
                          : flow.recordStates.a === "success"
                            ? "Resolved"
                            : "Failed"}
                      </StatusMark>
                    </LedgerCell>
                  </LedgerRow>
                  <LedgerRow>
                    <LedgerCell>
                      <Text variant="title" size="xs">
                        AAAA
                      </Text>
                    </LedgerCell>
                    <LedgerCell>
                      <Text variant="body" size="xs" numeric>
                        {SERVER_IPV6}
                      </Text>
                    </LedgerCell>
                    <LedgerCell>
                      <StatusMark state={flow.recordStates.aaaa}>
                        {flow.recordStates.aaaa === "loading"
                          ? "Checking"
                          : flow.recordStates.aaaa === "success"
                            ? "Resolved"
                            : "Not found"}
                      </StatusMark>
                    </LedgerCell>
                  </LedgerRow>
                </Ledger>

                {flow.slowCheck && (
                  <ProgressBar label="Waiting for DNS propagation" valueText="Checking" />
                )}
                {flow.checkStatus === "failed" && <DnsFailureAlert hostname={flow.hostname} />}

                <div className="flex flex-wrap items-center justify-between gap-2">
                  {flow.checkStatus !== "checking" ? <EnterHint /> : <span />}
                  <div className="flex flex-wrap items-center gap-2">
                    {flow.checkStatus !== "passed" && (
                      <Button variant="outline" onClick={flow.skipCheck}>
                        Skip, check later
                      </Button>
                    )}
                    {flow.checkStatus === "failed" && (
                      <Button variant="outline" onClick={() => flow.editStep("dns")}>
                        Review records
                      </Button>
                    )}
                    {flow.checkStatus === "failed" && (
                      <Button onClick={flow.retryCheck}>Check again</Button>
                    )}
                    {flow.checkStatus === "passed" && (
                      <Button onClick={flow.finishFromVerify}>
                        Create Administrator and sign in
                      </Button>
                    )}
                  </div>
                </div>
              </div>
            )}

            {flow.step === "done" &&
              (flow.enteredConsole ? (
                <ConsoleHandoff
                  email={flow.email}
                  hostname={flow.hostname}
                  dnsOutcome={flow.dnsOutcome}
                  onSignOut={finishSetup}
                />
              ) : (
                <div className="flex flex-col gap-4">
                  <Alert variant="success">
                    <AlertTitle>Administrator created and signed in</AlertTitle>
                    <AlertDescription>
                      {flow.email} now administers this Haku install on {flow.hostname}.
                    </AlertDescription>
                  </Alert>
                  <SetupHintCollapsible hostname={flow.hostname} smtp={d.smtp} />
                  <div className="flex items-center justify-between gap-2 pt-2">
                    <Button variant="outline" onClick={finishSetup}>
                      Sign out
                    </Button>
                    <Button onClick={flow.openConsole}>Open console</Button>
                  </div>
                </div>
              ))}
          </div>
        </section>
      ) : (
        <SignInTapeC d={d} signIn={signIn} inputId={signInId} />
      )}
    </main>
  );
}

function SignInTapeC({
  d,
  signIn,
  inputId,
}: {
  d: Deployment;
  signIn: SignInFlow;
  inputId: string;
}) {
  return (
    <section className="flex min-h-under-header w-full max-w-xl flex-col border-x border-border bg-background/95 pb-16">
      <header className="flex items-center justify-between gap-4 border-b border-border px-6 py-4">
        <div className="flex items-center gap-4">
          <BrandLockup />
          <Text variant="heading" level={1} size="sm">
            Sign in
          </Text>
        </div>
        <Status state={signIn.phase === "sent" ? "success" : "neutral"}>
          {signIn.phase === "sent" ? "Link sent" : "Console"}
        </Status>
      </header>

      <div className="flex flex-1 flex-col justify-center gap-6 px-6 py-8">
        {signIn.phase === "sent" ? (
          <div className="flex flex-col gap-4">
            <Ledger columns="8rem 1fr auto" minWidth="0">
              <LedgerRow>
                <LedgerCell>
                  <Text variant="caption" size="xs">
                    Email
                  </Text>
                </LedgerCell>
                <LedgerCell>
                  <Text variant="title" size="xs">
                    {signIn.email}
                  </Text>
                </LedgerCell>
                <LedgerActions>
                  <Button variant="link" size="xs" onClick={signIn.reset}>
                    Change
                  </Button>
                </LedgerActions>
              </LedgerRow>
            </Ledger>
            <Alert variant="success">
              <AlertTitle>Check your inbox</AlertTitle>
              <AlertDescription>
                We sent a one-time sign-in link to {signIn.email}.
              </AlertDescription>
            </Alert>
          </div>
        ) : signIn.phase === "github" ? (
          <div className="flex flex-col gap-4 border-l-2 border-foreground pl-4">
            <StatusMark state="loading">Continuing with GitHub</StatusMark>
            <div>
              <Button variant="outline" onClick={signIn.reset}>
                Back
              </Button>
            </div>
          </div>
        ) : d.smtp ? (
          <form
            className="flex flex-col gap-4 border-l-2 border-foreground pl-4"
            onSubmit={(e) => {
              e.preventDefault();
              signIn.submitEmail();
            }}
          >
            <Field data-invalid={signIn.error ? true : undefined}>
              <FieldLabel htmlFor={inputId}>Email</FieldLabel>
              <Input
                id={inputId}
                type="email"
                value={signIn.draft}
                onChange={(e) => signIn.setDraft(e.target.value)}
                placeholder="you@example.org"
                disabled={signIn.phase === "sending"}
                aria-invalid={signIn.error ? true : undefined}
              />
              {signIn.error ? (
                <FieldError>{signIn.error}</FieldError>
              ) : (
                <FieldDescription>Haku emails you a one-time link to sign in.</FieldDescription>
              )}
            </Field>
            {signIn.phase === "sending" && (
              <StatusMark state="loading">Sending sign-in link</StatusMark>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <EnterHint />
              <div className="flex items-center gap-2">
                {d.github && (
                  <Button type="button" variant="outline" onClick={signIn.useGitHub}>
                    Continue with GitHub
                  </Button>
                )}
                <Button type="submit" disabled={signIn.phase === "sending"}>
                  Email sign-in link
                </Button>
              </div>
            </div>
          </form>
        ) : (
          <div className="flex flex-col gap-4 border-l-2 border-foreground pl-4">
            <Alert variant="info">
              <AlertTitle>Ask your Administrator for a sign-in link</AlertTitle>
              <AlertDescription>
                Email sign-in links are not available on this install. Ask your Administrator to
                share a one-time link.
              </AlertDescription>
            </Alert>
            {d.github && (
              <div>
                <Button onClick={signIn.useGitHub}>Continue with GitHub</Button>
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

/* ---------------------------------------------- prototype chrome, not the design */

function StatePanel({
  d,
  setD,
  onRestart,
}: {
  d: Deployment;
  setD: (d: Deployment) => void;
  onRestart: () => void;
}) {
  const rows: [keyof Deployment, string][] = [
    ["setupDone", "Setup done (users exist)"],
    ["smtp", "SMTP configured"],
    ["github", "GitHub configured"],
    ["cloudflare", "Cloudflare detected"],
    ["dnsPasses", "DNS check passes"],
  ];
  return (
    <div className="fixed top-16 right-3 z-50 flex w-64 flex-col gap-2 border border-warning bg-popover p-3">
      <div className="flex items-center justify-between gap-2">
        <Text variant="label" size="xs" tone="warning">
          Prototype state
        </Text>
        <Button variant="outline" size="xs" onClick={onRestart}>
          Reset
        </Button>
      </div>
      {rows.map(([k, label]) => (
        <Field key={k} orientation="horizontal">
          <Checkbox
            id={`neon-s-${k}`}
            checked={d[k]}
            onCheckedChange={(v) => setD({ ...d, [k]: v })}
          />
          <FieldLabel htmlFor={`neon-s-${k}`}>{label}</FieldLabel>
        </Field>
      ))}
    </div>
  );
}

function Switcher({
  variant,
  go,
  screen,
}: {
  variant: VariantKey;
  go: (n: number) => void;
  screen: string;
}) {
  if (import.meta.env.PROD) return null;
  return (
    <div className="fixed bottom-4 left-1/2 z-50 flex -translate-x-1/2 items-center gap-2 border border-warning bg-popover p-1">
      <Button variant="outline" size="icon" aria-label="Previous variant" onClick={() => go(-1)}>
        <Glyph name="caret-left" />
      </Button>
      <Text variant="title" size="xs" className="w-72 text-center">
        {variant} ({variants[variant]}) · {screen}
      </Text>
      <Button variant="outline" size="icon" aria-label="Next variant" onClick={() => go(1)}>
        <Glyph name="caret-right" />
      </Button>
    </div>
  );
}

/**
 * PROTOTYPE, throwaway. Answers #52: how first-run setup and sign-in look on a fresh install.
 * Round 3: the winner of round 2 (Gemini 4 Neon, variant B "Rail + transcript"), polished.
 * - Keyboard first: the primary button carries its key (↵), Back carries Esc, focus moves to the
 *   next field on every step, and completed steps on the rail can be reopened.
 * - Plain words: no record types or MX in the main path; the technical names sit in a quiet detail.
 * The top-right panel flips the deployment state. Everything is simulated in memory.
 */
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Alert, AlertDescription, AlertTitle } from "@haku/ui/components/alert";
import { Button } from "@haku/ui/components/button";
import { Checkbox } from "@haku/ui/components/checkbox";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@haku/ui/components/collapsible";
import { CopyField } from "@haku/ui/components/copy-field";
import { Field, FieldDescription, FieldError, FieldLabel } from "@haku/ui/components/field";
import { Input } from "@haku/ui/components/input";
import { Kbd } from "@haku/ui/components/kbd";
import { Logo } from "@haku/ui/components/logo";
import { ProgressBar } from "@haku/ui/components/progress-bar";
import { SegmentedControl } from "@haku/ui/components/segmented-control";
import { StatusMark } from "@haku/ui/components/status-mark";
import type { StatusState } from "@haku/ui/components/status-glyph";
import { Step, Steps } from "@haku/ui/components/steps";
import { Text } from "@haku/ui/components/text";

import { AsciiBackground } from "../../site/ascii-background";

export const Route = createFileRoute("/prototype/first-run-r3")({ component: Prototype });

interface Deployment {
  setupDone: boolean;
  smtp: boolean;
  github: boolean;
  cloudflare: boolean;
  dnsPasses: boolean;
}

type StepKey = "email" | "address" | "connect" | "check" | "done";
const order: StepKey[] = ["email", "address", "connect", "check", "done"];

const SERVER_IP = "203.0.113.42";
const SERVER_IPV6 = "2001:db8::42";

const domainOf = (host: string) => host.split(".").slice(-2).join(".");
const nameOf = (host: string) => host.split(".").slice(0, -2).join(".") || "@";
const validEmail = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
const validHost = (v: string) => /^[a-z0-9-]+(\.[a-z0-9-]+){2,}$/.test(v);

function Prototype() {
  const [d, setD] = useState<Deployment>({
    setupDone: false,
    smtp: false,
    github: false,
    cloudflare: true,
    dnsPasses: true,
  });
  const [run, setRun] = useState(0);
  return (
    <main className="relative isolate flex min-h-under-header items-center justify-center p-4">
      <AsciiBackground />
      {d.setupDone ? (
        <SignIn key={run} d={d} />
      ) : (
        <Setup key={run} d={d} onDone={() => setD({ ...d, setupDone: true })} />
      )}
      <StatePanel d={d} setD={setD} onReset={() => setRun((n) => n + 1)} />
    </main>
  );
}

/* ------------------------------------------------------------------ keyboard */

/** Enter runs the primary action and Esc goes back, unless a control is handling the key itself. */
function useKeys(onEnter: (() => void) | null, onEscape: (() => void) | null) {
  const ref = useRef({ onEnter, onEscape });
  ref.current = { onEnter, onEscape };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement;
      if (e.key === "Escape" && ref.current.onEscape) {
        e.preventDefault();
        ref.current.onEscape();
      }
      // Inputs submit their own form; buttons and radios activate themselves.
      if (e.key === "Enter" && ref.current.onEnter && !t.closest("input,button,a,[role=radio]")) {
        e.preventDefault();
        ref.current.onEnter();
      }
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);
}

/** Moves focus into the step's first field when the step opens. Not `autoFocus`: it follows a key press. */
function useFocusOnOpen<T extends HTMLElement>(dep: unknown) {
  const ref = useRef<T>(null);
  useEffect(() => ref.current?.focus(), [dep]);
  return ref;
}

function Keyed({ children, k }: { children: ReactNode; k: string }) {
  return (
    <>
      {children}
      <Kbd aria-hidden>{k}</Kbd>
    </>
  );
}

/* ---------------------------------------------------------------------- frame */

function Frame({
  rail,
  children,
  footer,
}: {
  rail: ReactNode;
  children: ReactNode;
  footer: ReactNode;
}) {
  return (
    <section className="grid w-full max-w-3xl border bg-background lit-edge md:grid-cols-rail">
      <aside className="flex flex-col gap-8 border-b bg-card p-6 md:border-r md:border-b-0">
        <div className="flex items-center gap-2">
          <Logo className="size-4" />
          <Text variant="title" size="xs">
            HAKU.
          </Text>
        </div>
        {rail}
      </aside>
      <div className="flex min-w-0 flex-col justify-between gap-8 p-6 md:p-8">
        <div className="flex flex-col gap-6">{children}</div>
        <footer className="flex items-center justify-between gap-2 border-t pt-4">{footer}</footer>
      </div>
    </section>
  );
}

function Title({ children, note }: { children: ReactNode; note?: ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <Text variant="heading" level={1} size="lg">
        {children}
      </Text>
      {note && (
        <Text variant="muted" size="xs">
          {note}
        </Text>
      )}
    </div>
  );
}

/* ---------------------------------------------------------------------- setup */

function Setup({ d, onDone }: { d: Deployment; onDone: () => void }) {
  const [step, setStep] = useState<StepKey>("email");
  const [email, setEmail] = useState("");
  const [host, setHost] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [method, setMethod] = useState<"cloudflare" | "manual">("cloudflare");
  const [token, setToken] = useState("");
  const [check, setCheck] = useState<{ v4: StatusState; v6: StatusState }>({
    v4: "loading",
    v6: "loading",
  });
  const [slow, setSlow] = useState(false);
  const [skipped, setSkipped] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const emailId = useId();
  const hostId = useId();
  const tokenId = useId();

  const index = order.indexOf(step);
  const viaCloudflare = d.cloudflare && method === "cloudflare";
  const domain = domainOf(host || "mail.example.org");
  const go = (s: StepKey) => {
    setError(null);
    setStep(s);
  };

  // The simulated DNS check.
  useEffect(() => {
    if (step !== "check") return;
    setCheck({ v4: "loading", v6: "loading" });
    setSlow(false);
    const t = [
      setTimeout(() => setSlow(true), 1200),
      setTimeout(() => setCheck((c) => ({ ...c, v4: "success" })), 1400),
      setTimeout(() => {
        setSlow(false);
        setCheck({ v4: "success", v6: d.dnsPasses ? "success" : "error" });
      }, 2600),
    ];
    return () => t.forEach(clearTimeout);
  }, [step, attempt, d.dnsPasses]);
  const checking = check.v4 === "loading" || check.v6 === "loading";
  const failed = !checking && check.v6 === "error";

  const submit: Record<StepKey, (() => void) | null> = {
    email: () =>
      validEmail(email)
        ? go("address")
        : setError("That doesn't look like an email address. Try again, like ada@example.org."),
    address: () => {
      if (!validHost(host))
        return setError("Use a full name like mail.example.org: a word, a dot, then your domain.");
      setBusy(true);
      setTimeout(() => {
        setBusy(false);
        go("connect");
      }, 700);
    },
    connect: () => {
      if (viaCloudflare && !token)
        return setError("Paste the token from Cloudflare to continue, or set it up by hand.");
      setBusy(true);
      setTimeout(
        () => {
          setBusy(false);
          setAttempt((n) => n + 1);
          go("check");
        },
        viaCloudflare ? 900 : 0,
      );
    },
    check: checking ? null : failed ? () => setAttempt((n) => n + 1) : () => go("done"),
    done: onDone,
  };
  const back: Record<StepKey, (() => void) | null> = {
    email: null,
    address: () => go("email"),
    connect: () => go("address"),
    check: () => go("connect"),
    done: null,
  };
  useKeys(busy ? null : submit[step], busy ? null : back[step]);
  const focus = useFocusOnOpen<HTMLInputElement>(`${step}-${method}`);

  const rail = (
    <Steps orientation="vertical" current={index}>
      <Step label="You" description={index > 0 ? email : undefined} />
      <Step label="Mail address" description={index > 1 ? host : undefined} />
      <Step
        label="Connect"
        description={index > 2 ? (viaCloudflare ? "Through Cloudflare" : "By hand") : undefined}
      />
      <Step label="Check" description={index > 3 ? (skipped ? "Later" : "Working") : undefined} />
    </Steps>
  );

  const primaryLabel: Record<StepKey, string> = {
    email: "Continue",
    address: busy ? "Looking up" : "Continue",
    connect: viaCloudflare ? (busy ? "Connecting" : "Connect") : "I've added it",
    check: failed ? "Check again" : "Continue",
    done: "Open console",
  };

  const footer = (
    <>
      <div className="flex gap-2">
        {back[step] && (
          <Button variant="outline" onClick={back[step] ?? undefined} disabled={busy}>
            <Keyed k="Esc">Back</Keyed>
          </Button>
        )}
      </div>
      <div className="flex gap-2">
        {(step === "connect" || (step === "check" && failed)) && (
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => {
              setSkipped(true);
              go("done");
            }}
          >
            Do this later
          </Button>
        )}
        <Button onClick={submit[step] ?? undefined} disabled={busy || !submit[step]}>
          <Keyed k="↵">{primaryLabel[step]}</Keyed>
        </Button>
      </div>
    </>
  );

  const onSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    submit[step]?.();
  };

  return (
    <Frame rail={rail} footer={footer}>
      {step === "email" && (
        <form onSubmit={onSubmit} className="flex flex-col gap-6">
          <Title note="You'll look after this Haku. There is no password: we sign you in with a link.">
            What's your email?
          </Title>
          <Field data-invalid={error ? true : undefined}>
            <FieldLabel htmlFor={emailId}>Email</FieldLabel>
            <Input
              ref={focus}
              id={emailId}
              type="email"
              value={email}
              placeholder="ada@example.org"
              onChange={(e) => setEmail(e.target.value.trim())}
            />
            {error && <FieldError>{error}</FieldError>}
          </Field>
        </form>
      )}

      {step === "address" && (
        <form onSubmit={onSubmit} className="flex flex-col gap-6">
          <Title note="The name mail apps use to reach this server. Most people use mail. followed by their domain.">
            Where will mail live?
          </Title>
          <Field data-invalid={error ? true : undefined}>
            <FieldLabel htmlFor={hostId}>Mail address of this server</FieldLabel>
            <Input
              ref={focus}
              id={hostId}
              value={host}
              placeholder="mail.example.org"
              disabled={busy}
              onChange={(e) => setHost(e.target.value.trim().toLowerCase())}
            />
            {error && <FieldError>{error}</FieldError>}
            {busy && <StatusMark state="loading">Finding who runs {domainOf(host)}</StatusMark>}
          </Field>
        </form>
      )}

      {step === "connect" && (
        <form onSubmit={onSubmit} className="flex flex-col gap-6">
          <Title note={`So mail apps find this server when they look up ${host}.`}>
            Point {host} here
          </Title>
          {d.cloudflare && (
            <div className="flex flex-col gap-3">
              <StatusMark state="info">{domain} is on Cloudflare</StatusMark>
              <SegmentedControl
                aria-label="How to connect"
                value={method}
                onValueChange={(v) => {
                  setError(null);
                  setMethod(v as "cloudflare" | "manual");
                }}
                options={[
                  { value: "cloudflare", label: "Let Haku do it" },
                  { value: "manual", label: "I'll do it myself" },
                ]}
              />
            </div>
          )}
          {viaCloudflare ? (
            <Field data-invalid={error ? true : undefined}>
              <FieldLabel htmlFor={tokenId}>Cloudflare token</FieldLabel>
              <Input
                ref={focus}
                id={tokenId}
                type="password"
                value={token}
                disabled={busy}
                autoComplete="off"
                onChange={(e) => setToken(e.target.value.trim())}
              />
              <FieldDescription>
                In Cloudflare, create a token that can edit DNS for {domain}. Haku adds one record
                and nothing else.
              </FieldDescription>
              {error && <FieldError>{error}</FieldError>}
              {busy && <StatusMark state="loading">Adding the record in Cloudflare</StatusMark>}
            </Field>
          ) : (
            <div className="flex flex-col gap-4">
              <Text variant="body" size="xs">
                Where you manage {domain}, add a record that sends{" "}
                <Text render={<span />} variant="title" size="xs">
                  {nameOf(host)}
                </Text>{" "}
                to this server:
              </Text>
              <div className="grid gap-3 md:grid-cols-2">
                <CopyField label="Name" value={nameOf(host)} />
                <CopyField label="Points to" value={SERVER_IP} />
              </div>
              <Details>
                It's an A record. If your server also has an IPv6 address, add an AAAA record for
                the same name pointing to {SERVER_IPV6}.
              </Details>
            </div>
          )}
        </form>
      )}

      {step === "check" && (
        <div className="flex flex-col gap-6">
          <Title note="Changes can take a few minutes to reach everyone.">
            {checking ? `Looking for ${host}` : failed ? "Not quite there yet" : `${host} is ready`}
          </Title>
          <div className="flex flex-col gap-3">
            <StatusMark state={check.v4}>{host} points to this server</StatusMark>
            <StatusMark state={check.v6}>Reachable over IPv6 too</StatusMark>
          </div>
          {slow && <ProgressBar label="Waiting for DNS" valueText="Waiting" />}
          {failed && (
            <Alert variant="warning">
              <AlertTitle>IPv6 doesn't reach this server yet</AlertTitle>
              <AlertDescription>
                Mail still works over IPv4. Check the record for {nameOf(host)} at{" "}
                {viaCloudflare ? "Cloudflare" : "your DNS provider"}, or wait a few minutes and
                check again.
              </AlertDescription>
            </Alert>
          )}
        </div>
      )}

      {step === "done" && (
        <div className="flex flex-col gap-6">
          <Title note={`Signed in as ${email}.`}>You're set</Title>
          <div className="flex flex-col gap-3">
            <StatusMark state="success">You look after this Haku</StatusMark>
            <StatusMark state={skipped ? "warning" : "success"}>
              {skipped
                ? `${host} isn't checked yet. The console will remind you.`
                : `Mail apps can reach ${host}`}
            </StatusMark>
          </div>
          <Text variant="muted" size="xs">
            Next, add a domain in the console so people can get mail at it.
          </Text>
        </div>
      )}
    </Frame>
  );
}

function Details({ children }: { children: ReactNode }) {
  return (
    <Collapsible>
      <CollapsibleTrigger>Technical details</CollapsibleTrigger>
      <CollapsibleContent className="pt-2">
        <Text variant="caption" size="xs">
          {children}
        </Text>
      </CollapsibleContent>
    </Collapsible>
  );
}

/* -------------------------------------------------------------------- sign-in */

function SignIn({ d }: { d: Deployment }) {
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const id = useId();
  const focus = useFocusOnOpen<HTMLInputElement>(sent);

  const send = () =>
    validEmail(email) ? setSent(true) : setError("That doesn't look like an email address.");
  useKeys(d.smtp && !sent ? send : null, sent ? () => setSent(false) : null);

  const rail = (
    <Text variant="muted" size="xs">
      Sign in to manage your organizations, domains and mailboxes.
    </Text>
  );

  if (sent)
    return (
      <Frame
        rail={rail}
        footer={
          <Button variant="outline" onClick={() => setSent(false)}>
            <Keyed k="Esc">Use another email</Keyed>
          </Button>
        }
      >
        <Title note="Open the link in it to finish signing in. It works once and expires in 15 minutes.">
          Check {email}
        </Title>
      </Frame>
    );

  return (
    <Frame
      rail={rail}
      footer={
        <>
          <div>{d.github && <Button variant="outline">Continue with GitHub</Button>}</div>
          {d.smtp && (
            <Button onClick={send}>
              <Keyed k="↵">Email me a link</Keyed>
            </Button>
          )}
        </>
      }
    >
      <Title>Sign in</Title>
      {d.smtp ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            send();
          }}
        >
          <Field data-invalid={error ? true : undefined}>
            <FieldLabel htmlFor={id}>Email</FieldLabel>
            <Input
              ref={focus}
              id={id}
              type="email"
              value={email}
              placeholder="you@example.org"
              onChange={(e) => setEmail(e.target.value.trim())}
            />
            {error && <FieldError>{error}</FieldError>}
          </Field>
        </form>
      ) : (
        <Text variant="body" size="xs">
          Ask the person who looks after this Haku for a sign-in link.
        </Text>
      )}
    </Frame>
  );
}

/* ---------------------------------------------- prototype chrome, not the design */

function StatePanel({
  d,
  setD,
  onReset,
}: {
  d: Deployment;
  setD: (d: Deployment) => void;
  onReset: () => void;
}) {
  const rows: [keyof Deployment, string][] = [
    ["setupDone", "Setup done"],
    ["smtp", "Email links on"],
    ["github", "GitHub on"],
    ["cloudflare", "Domain on Cloudflare"],
    ["dnsPasses", "DNS check passes"],
  ];
  return (
    <div className="fixed top-16 right-3 z-50 flex w-56 flex-col gap-2 border border-warning bg-popover p-3">
      <div className="flex items-center justify-between gap-2">
        <Text variant="label" size="xs" tone="warning">
          Prototype state
        </Text>
        <Button variant="outline" size="xs" onClick={onReset}>
          Reset
        </Button>
      </div>
      {rows.map(([k, label]) => (
        <Field key={k} orientation="horizontal">
          <Checkbox id={`r3-${k}`} checked={d[k]} onCheckedChange={(v) => setD({ ...d, [k]: v })} />
          <FieldLabel htmlFor={`r3-${k}`}>{label}</FieldLabel>
        </Field>
      ))}
    </div>
  );
}

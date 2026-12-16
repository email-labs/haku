/**
 * PROTOTYPE, throwaway. Answers #52: how first-run setup and sign-in look on a fresh install.
 * Setup asks for the Administrator, the Organization and a Domain (a mail hostname typed as the
 * Domain is understood), then shows the DNS records and a simulated check. First entry plays an
 * intro first. Sign-in is the compact card. The state panel flips what the install has configured.
 * Everything is simulated. Keys: ↵ primary, B or Esc back, D skip DNS.
 */
import { createFileRoute } from "@tanstack/react-router";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
  type RefObject,
} from "react";
import { Alert, AlertDescription, AlertTitle } from "@haku/ui/components/alert";
import { Button } from "@haku/ui/components/button";
import { Checkbox } from "@haku/ui/components/checkbox";
import { CopyField } from "@haku/ui/components/copy-field";
import { Field, FieldError, FieldLabel, FieldSeparator } from "@haku/ui/components/field";
import { Glyph, type GlyphName } from "@haku/ui/components/glyph";
import { Input } from "@haku/ui/components/input";
import { Kbd } from "@haku/ui/components/kbd";
import { Ledger, LedgerCell, LedgerHeader, LedgerRow } from "@haku/ui/components/ledger";
import { Logo } from "@haku/ui/components/logo";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@haku/ui/components/tooltip";
import { ProgressBar } from "@haku/ui/components/progress-bar";
import type { StatusState } from "@haku/ui/components/status-glyph";
import { StatusMark } from "@haku/ui/components/status-mark";
import { Step, Steps } from "@haku/ui/components/steps";
import { Text } from "@haku/ui/components/text";
import { usePrefersReducedMotion } from "@haku/ui/lib/dither/motion";
import { cn } from "cn";

import { AsciiBackground } from "../../site/ascii-background";
import { SpinningEnvelope } from "../../site/spinning-envelope";
import { AsciiIcon } from "../../prototype/ascii-icons/ascii-icon";
import type { AsciiIconName } from "../../prototype/ascii-icons/coverage";

export const Route = createFileRoute("/prototype/first-run-r4")({ component: Prototype });

interface Deployment {
  setupDone: boolean;
  smtp: boolean;
  github: boolean;
  dnsPasses: boolean;
}

type StepKey = "admin" | "org" | "domain" | "dns" | "verify" | "ready";
const order: StepKey[] = ["admin", "org", "domain", "dns", "verify", "ready"];
/** The Organization name offered until the user edits it. */
const defaultOrg = (email: string) => {
  const local = email.split("@")[0];
  return local ? `${local}'s organization` : "";
};

const IPV4 = "203.0.113.42";
const IPV6 = "2001:db8::42";
/** The mail hostname a sign-in card shows when setup did not run in this session. */
const MAIL_HOSTNAME = "mail.acme.dev";
const TOKEN = "haku-verify=7f3a9c2e";
const validDomain = (v: string) => /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(v);
/** First labels that mark a mail host rather than a Domain. */
const MAIL_LABELS = ["mail", "mx", "smtp", "imap"];

interface Understood {
  domain: string;
  host: string;
  /** The user typed the mail host, not the Domain. */
  typedHost: boolean;
}

/**
 * Reads what was typed in the Domain field. `mail.acme.com` is a mail host: the Domain is
 * `acme.com` and the mail hostname is the name typed. `acme.com` derives `mail.acme.com`.
 */
function understand(value: string): Understood | null {
  if (!validDomain(value)) return null;
  const labels = value.split(".");
  if (labels.length >= 3 && MAIL_LABELS.includes(labels[0] ?? "")) {
    return { domain: labels.slice(1).join("."), host: value, typedHost: true };
  }
  return { domain: value, host: `mail.${value}`, typedHost: false };
}
/** A record name relative to its zone: `mail` for mail.acme.com in acme.com, `@` for the apex. */
const nameIn = (fqdn: string, zone: string) =>
  fqdn === zone ? "@" : fqdn.endsWith(`.${zone}`) ? fqdn.slice(0, -zone.length - 1) : fqdn;

type RecordType = "A" | "AAAA" | "MX" | "TXT";
interface DnsRecord {
  type: RecordType;
  name: string;
  value: string;
}
type Checks = Partial<Record<RecordType, StatusState>>;

/** What setup asks the DNS provider for: the hostname's addresses, then the Domain's MX and TXT. */
function recordsFor(host: string, domain: string): DnsRecord[] {
  return [
    { type: "A", name: nameIn(host, domain), value: IPV4 },
    { type: "AAAA", name: nameIn(host, domain), value: IPV6 },
    { type: "MX", name: "@", value: `10 ${host}` },
    { type: "TXT", name: "@", value: TOKEN },
  ];
}
const validEmail = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
const validHost = (v: string) => /^[a-z0-9-]+(\.[a-z0-9-]+){2,}$/.test(v);

/** Every stage enters the same way: a short fade and rise, off under reduced motion. */
const enter =
  "motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-2 duration-300 ease-out fill-mode-both";

/* ------------------------------------------------------------------ keyboard */

type Keymap = Partial<Record<"enter" | "back" | "skip", (() => void) | null>>;

/**
 * ↵ runs the primary action, B or Esc goes back, D skips. Letter keys are ignored while typing,
 * and ↵ is left to inputs (they submit their form) and to focused buttons.
 */
function useKeys(map: Keymap) {
  const ref = useRef(map);
  useEffect(() => {
    ref.current = map;
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const inside = (selector: string) =>
        e.target instanceof Element && !!e.target.closest(selector);
      const typing = inside("input,textarea,[contenteditable]");
      const run = (fn: (() => void) | null | undefined) => {
        if (!fn) return;
        e.preventDefault();
        fn();
      };
      const key = e.key.toLowerCase();
      if (key === "escape") run(ref.current.back);
      else if (key === "b" && !typing) run(ref.current.back);
      else if (key === "d" && !typing) run(ref.current.skip);
      else if (key === "enter" && !inside("input,button,a,[role=radio]")) run(ref.current.enter);
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);
}

/** Smoothly scrolls `element` into view on a phone-sized screen, at once under reduced motion. */
function scrollIntoViewOnPhone(element: Element | null, block: ScrollLogicalPosition) {
  if (!element || !matchMedia("(max-width: 767px)").matches) return;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  element.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block });
}

/** Focuses the step's field when it opens, after a key press; not `autoFocus`. */
function useFocusOnOpen<T extends HTMLElement>(dep: unknown) {
  const ref = useRef<T>(null);
  useEffect(() => ref.current?.focus(), [dep]);
  return ref;
}

const statusLabel: Partial<Record<StatusState, string>> = {
  loading: "Checking",
  success: "Found",
  error: "Missing",
};

/**
 * The records as one ledger of copy fields, each with its status: pending, checking, found,
 * missing. Wide, it is a table; in a narrow container each record stacks: type and name with the
 * status at the right, the copy field full width below.
 */
function RecordsLedger({ rows, status }: { rows: DnsRecord[]; status?: Checks }) {
  return (
    <div className="@container">
      <div className="hidden @md:block">
        <Ledger columns={status ? "2.5rem 2.5rem 1fr 6rem" : "2.5rem 2.5rem 1fr"} minWidth="0">
          <LedgerHeader className="py-2">
            <LedgerCell>
              <Text render={<span />} size="xs" tone="muted">
                Type
              </Text>
            </LedgerCell>
            <LedgerCell>
              <Text render={<span />} size="xs" tone="muted">
                Name
              </Text>
            </LedgerCell>
            <LedgerCell>
              <Text render={<span />} size="xs" tone="muted">
                Value
              </Text>
            </LedgerCell>
            {status && (
              <LedgerCell>
                <Text render={<span />} size="xs" tone="muted">
                  Status
                </Text>
              </LedgerCell>
            )}
          </LedgerHeader>
          {rows.map(({ type, name, value }) => {
            const state = status?.[type];
            return (
              <LedgerRow key={type} className="py-2">
                <LedgerCell>
                  <Text render={<span />} size="xs" tone="foreground">
                    {type}
                  </Text>
                </LedgerCell>
                <LedgerCell>
                  <Text render={<span />} size="xs" tone="foreground">
                    {name}
                  </Text>
                </LedgerCell>
                <LedgerCell>
                  <CopyField aria-label={`${type} record value`} value={value} />
                </LedgerCell>
                {state && (
                  <LedgerCell>
                    <StatusMark state={state}>{statusLabel[state] ?? "Pending"}</StatusMark>
                  </LedgerCell>
                )}
              </LedgerRow>
            );
          })}
        </Ledger>
      </div>
      <ul className="flex flex-col border border-border lit-edge @md:hidden">
        {rows.map(({ type, name, value }) => {
          const state = status?.[type];
          return (
            <li
              key={type}
              className="flex flex-col gap-2 border-b border-border p-3 last:border-b-0"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-baseline gap-2">
                  <Text render={<span />} size="xs" tone="foreground">
                    {type}
                  </Text>
                  <Text render={<span className="truncate" />} size="xs" tone="muted">
                    {name}
                  </Text>
                </div>
                {state && (
                  <StatusMark state={state} className="shrink-0">
                    {statusLabel[state] ?? "Pending"}
                  </StatusMark>
                )}
              </div>
              <CopyField aria-label={`${type} record value`} value={value} />
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/**
 * What exists now: icon, name and value. Wide, a ledger with a column each; in a narrow container
 * each item stacks its value under its name, so long values wrap instead of being cut off.
 */
function Summary({ items }: { items: [label: string, icon: GlyphName, value: string][] }) {
  return (
    <div className="@container">
      <div className="hidden @md:block">
        <Ledger columns="1.5rem 7.5rem 1fr" minWidth="0">
          {items.map(([label, icon, value]) => (
            <LedgerRow key={label}>
              <LedgerCell>
                <Text render={<span className="inline-flex items-center" />} tone="muted">
                  <Glyph name={icon} />
                </Text>
              </LedgerCell>
              <LedgerCell>
                <Text render={<span />} size="xs" tone="muted">
                  {label}
                </Text>
              </LedgerCell>
              <LedgerCell>
                <Text render={<span />} size="xs" tone="foreground">
                  {value}
                </Text>
              </LedgerCell>
            </LedgerRow>
          ))}
        </Ledger>
      </div>
      <ul className="flex flex-col border border-border lit-edge @md:hidden">
        {items.map(([label, icon, value]) => (
          <li
            key={label}
            className="flex items-center gap-3 border-b border-border p-3 last:border-b-0"
          >
            <Text render={<span className="inline-flex shrink-0 items-center" />} tone="muted">
              <Glyph name={icon} />
            </Text>
            <div className="flex min-w-0 flex-col gap-0.5">
              <Text render={<span />} size="xs" tone="muted">
                {label}
              </Text>
              <Text render={<span className="break-words" />} size="xs" tone="foreground">
                {value}
              </Text>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** A button label followed by its key. */
function Keyed({ children, k }: { children: ReactNode; k: string }) {
  return (
    <>
      {children}
      <Kbd aria-hidden>{k}</Kbd>
    </>
  );
}

/**
 * One line under a field for helper or error text. It keeps its height whether empty or filled,
 * so nothing below it moves, and its content fades in and out. `id` names what is shown (empty
 * when nothing is), so the last content stays on screen while it fades out.
 */
function Slot({ id, children }: { id: string | null; children?: ReactNode }) {
  const [last, setLast] = useState<{ id: string; content: ReactNode } | null>(null);
  if (id && id !== last?.id) setLast({ id, content: children });
  return (
    <div className="flex min-h-6 items-center py-0.5">
      <div
        inert={!id}
        aria-hidden={!id}
        className={cn(
          "flex min-w-0 items-center gap-1 transition-opacity duration-200 motion-reduce:transition-none",
          id ? "opacity-100" : "opacity-0",
        )}
      >
        {id ? children : last?.content}
      </div>
    </div>
  );
}

/** The error line under a field. */
function ErrorSlot({ error }: { error: string | null }) {
  return (
    <Slot id={error && `error:${error}`}>
      <FieldError>{error}</FieldError>
    </Slot>
  );
}

/* ---------------------------------------------------------------------- frame */

function Frame({
  rail,
  stage,
  footer,
  intro = false,
  compact = false,
  footerRef,
}: {
  rail?: ReactNode;
  stage: ReactNode;
  footer?: ReactNode;
  /** The intro brings the card in, so the frame holds still and its parts stagger in after it. */
  intro?: boolean;
  /** One narrow column under a slim header row, for the small cards, instead of a side rail. */
  compact?: boolean;
  footerRef?: RefObject<HTMLElement | null>;
}) {
  const Chrome = compact ? "header" : "aside";
  return (
    <section
      className={cn(
        !intro && enter,
        "grid w-full border bg-background lit-edge",
        compact ? "max-w-md" : "max-w-3xl md:grid-cols-rail",
      )}
    >
      <Chrome
        className={cn(
          intro && cn(enter, "delay-200"),
          "border-b bg-card",
          compact
            ? "flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-6 py-3"
            : "flex flex-col gap-6 p-6 md:border-r md:border-b-0",
        )}
      >
        <div className="flex shrink-0 items-center gap-2">
          <Logo className="size-4" />
          <Text variant="title" size="xs">
            HAKU.
          </Text>
        </div>
        {rail}
      </Chrome>
      <div
        className={cn(
          intro && cn(enter, "delay-300"),
          "flex min-w-0 flex-col justify-between gap-6 p-6",
          compact ? footer && "min-h-68" : "md:min-h-108",
        )}
      >
        {stage}
        {footer && (
          <footer ref={footerRef} className="flex flex-wrap items-center justify-end gap-2">
            {footer}
          </footer>
        )}
      </div>
    </section>
  );
}

/** One stage: an ASCII icon beside the title, then the content. Keyed so it re-enters. */
function Stage({
  icon,
  tone = "muted",
  busy = false,
  title,
  note,
  children,
}: {
  icon: AsciiIconName;
  /** The icon's colour: a semantic tone, so each step reads as its own. */
  tone?: ComponentProps<typeof Text>["tone"];
  busy?: boolean;
  title: ReactNode;
  note?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className={cn(enter, "flex flex-col gap-4")}>
      <div className="flex items-start gap-4">
        <Text render={<span className="inline-flex shrink-0" />} tone={tone}>
          <AsciiIcon key={icon} name={icon} size={40} shimmer={busy} />
        </Text>
        <div className="flex min-w-0 flex-col gap-1">
          <Text variant="heading" level={1} size="sm">
            {title}
          </Text>
          {note && (
            <Text variant="muted" size="xs">
              {note}
            </Text>
          )}
        </div>
      </div>
      {children}
    </div>
  );
}

/* ---------------------------------------------------------------------- route */

/**
 * The intro, in order: the envelope fades in alone, then the field and the title enter, then the
 * envelope and title fade out, then the card opens and setup runs as usual.
 */
type Intro = "headings" | "leaving" | "opening" | "done";
const introMs: Record<Exclude<Intro, "done">, number> = {
  headings: 2200,
  leaving: 400,
  opening: 600,
};
const introNext: Record<Exclude<Intro, "done">, Intro> = {
  headings: "leaving",
  leaving: "opening",
  opening: "done",
};

/** The landing page's parts, as it enters: fade and rise, staggered by their delays. */
const landingEnter =
  "motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-4 fill-mode-both duration-700 ease-out";

function Prototype() {
  const [deployment, setDeployment] = useState<Deployment>({
    setupDone: false,
    smtp: true,
    github: true,
    dnsPasses: true,
  });
  const [run, setRun] = useState(0);
  // The mail hostname setup ended with, shown on the sign-in card.
  const [hostname, setHostname] = useState(MAIL_HOSTNAME);
  const [phase, setPhase] = useState<Intro>("headings");
  // The stages are timed from the moment the envelope is on screen, not from the page's first paint.
  const [introReady, setIntroReady] = useState(false);
  const markReady = useCallback(() => setIntroReady(true), []);
  const reducedMotion = usePrefersReducedMotion();
  // Sign-in and reduced motion have no intro.
  const intro: Intro = reducedMotion || deployment.setupDone ? "done" : phase;

  useEffect(() => {
    if (intro === "done" || (intro === "headings" && !introReady)) return;
    const t = setTimeout(() => setPhase(introNext[intro]), introMs[intro]);
    return () => clearTimeout(t);
  }, [intro, run, introReady]);

  const skipIntro = () => setPhase("done");
  useEffect(() => {
    if (intro !== "headings" && intro !== "leaving") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Enter" || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.target instanceof Element && e.target.closest("input,textarea")) return;
      e.preventDefault();
      skipIntro();
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [intro]);

  return (
    <main className="relative isolate flex min-h-screen items-center justify-center p-4">
      <div
        key={`field-${run}`}
        className={cn(
          "absolute inset-0 -z-10",
          intro !== "done" &&
            (introReady
              ? "motion-safe:animate-in motion-safe:fade-in fill-mode-both delay-1000 duration-700 ease-out"
              : "opacity-0"),
        )}
      >
        <AsciiBackground />
      </div>
      {(intro === "headings" || intro === "leaving") && (
        <IntroHeadings
          key={`intro-${run}`}
          leaving={intro === "leaving"}
          ready={introReady}
          onReady={markReady}
        />
      )}
      {(intro === "headings" || intro === "leaving") && (
        <button
          type="button"
          aria-label="Skip the intro"
          onClick={skipIntro}
          className="fixed inset-0 z-40 cursor-pointer outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-2 focus-visible:outline-ring"
        />
      )}
      {deployment.setupDone ? (
        <SignIn key={run} deployment={deployment} hostname={hostname} />
      ) : (
        intro !== "headings" &&
        intro !== "leaving" && (
          <Setup
            key={run}
            deployment={deployment}
            unfold={intro === "opening"}
            onDone={(configured) => {
              setHostname(configured);
              setDeployment({ ...deployment, setupDone: true });
            }}
          />
        )
      )}
      <StatePanel
        deployment={deployment}
        setDeployment={setDeployment}
        onReset={() => {
          setPhase("headings");
          setHostname(MAIL_HOSTNAME);
          setIntroReady(false);
          setRun((n) => n + 1);
        }}
      />
    </main>
  );
}

/**
 * The landing page's envelope and heading: the envelope alone, the title with the field. The
 * server renders the page before the envelope can draw, so nothing enters until it has drawn.
 */
function IntroHeadings({
  leaving,
  ready,
  onReady,
}: {
  leaving: boolean;
  ready: boolean;
  onReady: () => void;
}) {
  const envelope = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const canvas = envelope.current?.querySelector("canvas");
    const context = canvas?.getContext("2d");
    let frame = 0;
    let tries = 0;
    const check = () => {
      tries += 1;
      const drawn =
        canvas &&
        context &&
        canvas.width > 0 &&
        context
          .getImageData(0, 0, canvas.width, canvas.height)
          .data.some((v, i) => i % 4 === 3 && v > 0);
      // A hidden tab draws no frames, so this waits; a canvas that stays blank gives up at 1 s.
      if (drawn || tries > 60) onReady();
      else frame = requestAnimationFrame(check);
    };
    frame = requestAnimationFrame(check);
    return () => cancelAnimationFrame(frame);
  }, [onReady]);

  return (
    <div
      className={cn(
        "pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-4 px-4 text-center",
        leaving &&
          "motion-safe:animate-out motion-safe:fade-out fill-mode-forwards duration-400 ease-in",
      )}
    >
      <div
        ref={envelope}
        aria-hidden
        className={cn(
          "flex w-full justify-center",
          ready
            ? "motion-safe:animate-in motion-safe:fade-in fill-mode-both duration-600 ease-out"
            : "opacity-0",
        )}
      >
        <SpinningEnvelope />
      </div>
      <Text
        variant="heading"
        level={1}
        className={cn(
          "max-w-xl text-balance",
          ready ? cn("delay-1000", landingEnter) : "opacity-0",
        )}
      >
        Welcome to Haku.
      </Text>
    </div>
  );
}

/* ---------------------------------------------------------------------- setup */

function Setup({
  deployment,
  unfold,
  onDone,
}: {
  deployment: Deployment;
  /** Mounted by the intro: the card rises in with a slight scale instead of fading in. */
  unfold: boolean;
  /** Called with the mail hostname set up, which the sign-in card then shows. */
  onDone: (hostname: string) => void;
}) {
  const [fromIntro] = useState(unfold);
  const [open, setOpen] = useState(!fromIntro);
  useEffect(() => {
    if (open) return;
    const t = setTimeout(() => setOpen(true), 30);
    return () => clearTimeout(t);
  }, [open]);
  const [step, setStep] = useState<StepKey>("admin");
  const [email, setEmail] = useState("");
  const [orgInput, setOrgInput] = useState<string | null>(null);
  const [domainInput, setDomainInput] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [checks, setChecks] = useState<Checks>({});
  const [slow, setSlow] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [deferred, setDeferred] = useState(false);
  const ids = { email: useId(), org: useId(), domain: useId() };

  const index = order.indexOf(step);
  // Offered from the email until the user edits it; the user's own text then stays.
  const org = (orgInput ?? defaultOrg(email)).trim();
  const understood = understand(domainInput);
  const domain = understood?.domain ?? domainInput;
  const host = understood?.host ?? `mail.${domainInput || "acme.com"}`;
  const rows = useMemo(() => recordsFor(host, domain), [host, domain]);
  const types = useMemo(() => rows.map((r) => r.type), [rows]);
  const all = (state: StatusState) => {
    const checks: Checks = {};
    for (const type of types) checks[type] = state;
    return checks;
  };
  const go = (s: StepKey) => {
    setError(null);
    setStep(s);
  };
  const after = (ms: number, label: string, then: () => void) => {
    setBusy(label);
    setTimeout(() => {
      setBusy(null);
      then();
    }, ms);
  };

  // The simulated DNS check: records resolve one after another; AAAA fails when the panel says so.
  useEffect(() => {
    if (step !== "verify") return;
    const t = [
      setTimeout(() => setSlow(true), 1100),
      ...types.map((type, i) =>
        setTimeout(
          () => {
            if (i === types.length - 1) setSlow(false);
            setChecks((c) => ({
              ...c,
              [type]: type === "AAAA" && !deployment.dnsPasses ? "error" : "success",
            }));
          },
          900 + i * 500,
        ),
      ),
    ];
    return () => t.forEach(clearTimeout);
  }, [step, attempt, deployment.dnsPasses, types]);
  const checking = Object.values(checks).includes("loading");
  const failed = !checking && checks.AAAA === "error";

  const startCheck = () => {
    setChecks(all("loading"));
    setSlow(false);
    setAttempt((n) => n + 1);
    go("verify");
  };

  const submit: Record<StepKey, (() => void) | null> = {
    admin: () =>
      validEmail(email) ? go("org") : setError("Enter a full email address, such as ada@acme.com."),
    org: () => (org ? go("domain") : setError("Enter a name for the Organization.")),
    domain: () => {
      if (!validDomain(domainInput)) return setError("Enter a domain, such as acme.com.");
      if (!validHost(host)) return setError("Use a full name, such as mail.acme.com.");
      after(800, `Preparing DNS records for ${domain}`, () => go("dns"));
    },
    dns: startCheck,
    verify: checking ? null : failed ? startCheck : () => go("ready"),
    ready: () => onDone(host),
  };
  const back: Record<StepKey, (() => void) | null> = {
    admin: null,
    org: () => go("admin"),
    domain: () => go("org"),
    dns: () => go("domain"),
    verify: () => go("dns"),
    ready: null,
  };
  const canSkip = step === "dns" || (step === "verify" && failed);
  const skip = () => {
    setDeferred(true);
    go("ready");
  };
  useKeys(busy ? {} : { enter: submit[step], back: back[step], skip: canSkip ? skip : null });
  const focus = useFocusOnOpen<HTMLInputElement>(step);

  // On a phone the new stage may start off screen: bring its heading into view. When the DNS
  // check finishes, bring the result and the buttons in.
  const stageRef = useRef<HTMLDivElement>(null);
  const footerRef = useRef<HTMLElement>(null);
  const shownStep = useRef(step);
  useEffect(() => {
    if (shownStep.current === step) return;
    shownStep.current = step;
    scrollIntoViewOnPhone(stageRef.current, "start");
  }, [step]);
  const verified = step === "verify" && attempt > 0 && !checking;
  useEffect(() => {
    if (verified) scrollIntoViewOnPhone(footerRef.current, "nearest");
  }, [verified]);

  const primary: Record<StepKey, string> = {
    admin: "Continue",
    org: "Continue",
    domain: "Continue",
    dns: "Check records",
    verify: failed ? "Check again" : "Continue",
    ready: "Open the console",
  };

  const onSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    submit[step]?.();
  };

  const stage = (
    <div key={step} ref={stageRef} className="scroll-mt-4">
      {step === "admin" && (
        <Stage
          icon="key"
          tone="warning"
          title="Create the Administrator"
          note="The person who runs this install. Sign-in uses one-time links, so there is no password."
        >
          <form noValidate onSubmit={onSubmit} className="flex flex-col gap-1">
            <Field data-invalid={error ? true : undefined}>
              <FieldLabel htmlFor={ids.email}>Email</FieldLabel>
              <Input
                ref={focus}
                id={ids.email}
                type="email"
                value={email}
                aria-invalid={error ? true : undefined}
                placeholder="ada@acme.com"
                onChange={(e) => {
                  setEmail(e.target.value.trim());
                  if (error) setError(null);
                }}
              />
            </Field>
            <ErrorSlot error={error} />
          </form>
        </Stage>
      )}

      {step === "org" && (
        <Stage
          icon="home"
          tone="info"
          title="Name the Organization"
          note="Instances, Domains and Mail Accounts live inside it. You can rename it later."
        >
          <form noValidate onSubmit={onSubmit} className="flex flex-col gap-1">
            <Field data-invalid={error ? true : undefined}>
              <FieldLabel htmlFor={ids.org}>Organization name</FieldLabel>
              <Input
                ref={focus}
                id={ids.org}
                value={orgInput ?? defaultOrg(email)}
                aria-invalid={error ? true : undefined}
                placeholder="Acme"
                onChange={(e) => {
                  setOrgInput(e.target.value);
                  if (error) setError(null);
                }}
              />
            </Field>
            <ErrorSlot error={error} />
          </form>
        </Stage>
      )}

      {step === "domain" && (
        <Stage
          icon="mail"
          tone="success"
          busy={!!busy}
          title="Add a Domain"
          note="Haku creates the first Instance and Domain from it."
        >
          <form noValidate onSubmit={onSubmit} className="flex flex-col gap-1">
            <Field data-invalid={error ? true : undefined}>
              <FieldLabel htmlFor={ids.domain}>Domain</FieldLabel>
              <Input
                ref={focus}
                id={ids.domain}
                value={domainInput}
                aria-invalid={error ? true : undefined}
                placeholder="acme.com"
                disabled={!!busy}
                onChange={(e) => {
                  setDomainInput(e.target.value.trim().toLowerCase());
                  if (error) setError(null);
                }}
              />
            </Field>
            <Slot
              id={
                busy
                  ? `busy:${busy}`
                  : error
                    ? `error:${error}`
                    : understood && `host:${host}:${understood.typedHost}`
              }
            >
              {busy ? (
                <StatusMark state="loading">{busy}</StatusMark>
              ) : error ? (
                <FieldError>{error}</FieldError>
              ) : (
                understood && (
                  <TooltipProvider>
                    <Text variant="caption" size="xs">
                      {understood.typedHost ? `Mail for ${domain}, served at ` : "Mail hostname: "}
                      <Tooltip>
                        <TooltipTrigger
                          render={
                            <Button
                              type="button"
                              variant="link"
                              size="xs"
                              aria-label={`About ${host}`}
                              className="inline"
                            />
                          }
                        >
                          {host}
                        </TooltipTrigger>
                        <TooltipContent side="bottom" align="start" className="py-2">
                          Mail clients and other servers connect to this name. You can change it
                          later in Settings.
                        </TooltipContent>
                      </Tooltip>
                    </Text>
                  </TooltipProvider>
                )
              )}
            </Slot>
          </form>
        </Stage>
      )}

      {step === "dns" && (
        <Stage
          icon="globe"
          tone="info"
          title={`Connect ${domain}`}
          note={`Add these ${rows.length} records at your DNS provider, then check them.`}
        >
          <RecordsLedger rows={rows} status={all("neutral")} />
        </Stage>
      )}

      {step === "verify" && (
        <Stage
          icon="shield"
          tone={checking ? "warning" : failed ? "destructive" : "success"}
          busy={checking}
          title={
            checking
              ? `Checking ${domain}`
              : failed
                ? "One record is missing"
                : `${domain} is connected`
          }
          note={
            checking
              ? "Checking against public resolvers, as mail clients see it."
              : "Checked against public resolvers, as mail clients see it."
          }
        >
          <RecordsLedger rows={rows} status={checks} />
          {slow && (
            <ProgressBar
              label="Waiting for propagation"
              valueText="Usually under a minute"
              className={enter}
            />
          )}
          {failed && (
            <Alert variant="warning" className={enter}>
              <AlertTitle>No AAAA record yet</AlertTitle>
              <AlertDescription>
                IPv4 works, so mail can flow. Add the AAAA record or check again in a few minutes.
              </AlertDescription>
            </Alert>
          )}
        </Stage>
      )}

      {step === "ready" && (
        <Stage icon="check" tone="success" title="Haku is ready" note="Your install is set up.">
          <Summary
            items={[
              ["Administrator", "settings", email],
              ["Organization", "home", org],
              ["Domain", "globe", domain],
              ["Mail hostname", "mail", host],
            ]}
          />
          <Text variant="muted" size="xs">
            Sign-up is closed now. Only the Administrator can add Users.
          </Text>
          {deferred && (
            <StatusMark state="warning" className="items-start">
              DNS is not verified yet; the console keeps checking.
            </StatusMark>
          )}
        </Stage>
      )}
    </div>
  );

  const footer = (
    <>
      {back[step] && (
        <Button
          variant="outline"
          className="mr-auto"
          onClick={back[step] ?? undefined}
          disabled={!!busy}
        >
          <Keyed k="B">Back</Keyed>
        </Button>
      )}
      {canSkip && (
        <Button variant="outline" disabled={!!busy} onClick={skip}>
          <Keyed k="D">Skip for now</Keyed>
        </Button>
      )}
      <Button
        className={cn(canSkip && "w-full sm:w-auto")}
        onClick={submit[step] ?? undefined}
        disabled={!!busy || !submit[step]}
      >
        <Keyed k="↵">{primary[step]}</Keyed>
      </Button>
    </>
  );

  const railText = (text: string) => <span className="block truncate">{text}</span>;
  const rail = (
    <Steps orientation="vertical" current={index}>
      <Step label="Administrator" description={index > 0 ? railText(email) : undefined} />
      <Step label="Organization" description={index > 1 ? railText(org) : undefined} />
      <Step label="Domain" description={index > 2 ? railText(domain) : undefined} />
      <Step label="DNS" description={index > 3 ? railText(`${rows.length} records`) : undefined} />
      <Step
        label="Verify"
        description={index > 4 ? railText(deferred ? "Skipped" : "Verified") : undefined}
      />
    </Steps>
  );

  return (
    <div
      className={cn(
        "flex w-full max-w-3xl",
        fromIntro && "transition duration-400 ease-out motion-reduce:transition-none",
        fromIntro &&
          (open ? "translate-y-0 scale-100 opacity-100" : "translate-y-2 scale-98 opacity-0"),
      )}
    >
      <Frame rail={rail} stage={stage} footer={footer} intro={fromIntro} footerRef={footerRef} />
    </div>
  );
}

/* -------------------------------------------------------------------- sign-in */

function SignIn({ deployment, hostname }: { deployment: Deployment; hostname: string }) {
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const id = useId();
  const focus = useFocusOnOpen<HTMLInputElement>(sent);
  const send = () =>
    validEmail(email)
      ? setSent(true)
      : setError("Enter a full email address, such as ada@acme.dev.");
  const [redirecting, setRedirecting] = useState(false);
  const github = () => {
    setRedirecting(true);
    setTimeout(() => setRedirecting(false), 1500);
  };
  // ↵ sends the link, or continues with GitHub when that is the only way in.
  const enter =
    sent || redirecting ? null : deployment.smtp ? send : deployment.github ? github : null;
  useKeys({ enter, back: sent ? () => setSent(false) : null });

  // The install's own identity: its mail hostname.
  const rail = (
    <Text variant="caption" size="xs" className="truncate">
      {hostname}
    </Text>
  );

  if (sent)
    return (
      <Frame
        compact
        rail={rail}
        stage={
          <Stage
            key="sent"
            icon="send"
            tone="info"
            title="Check your inbox"
            note={`A one-time link was sent to ${email}. It expires in 15 minutes.`}
          >
            <Button variant="outline" className="w-full" onClick={() => setSent(false)}>
              <Keyed k="B">Use another email</Keyed>
            </Button>
          </Stage>
        }
      />
    );

  const githubButton = (
    <Button
      variant={deployment.smtp ? "outline" : "default"}
      className="w-full"
      disabled={redirecting}
      onClick={github}
    >
      {redirecting ? (
        "Redirecting to GitHub"
      ) : deployment.smtp ? (
        "Continue with GitHub"
      ) : (
        <Keyed k="↵">Continue with GitHub</Keyed>
      )}
    </Button>
  );

  return (
    <Frame
      compact
      rail={rail}
      stage={
        <Stage
          key="signin"
          icon="lock"
          tone="foreground"
          title="Sign in"
          note={
            deployment.smtp
              ? "Enter your email to get a one-time link."
              : deployment.github
                ? "Sign in with your GitHub account."
                : "Email links and GitHub aren't set up on this install."
          }
        >
          {deployment.smtp && (
            <form
              noValidate
              className="flex flex-col gap-1"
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
                  aria-invalid={error ? true : undefined}
                  placeholder="ada@acme.dev"
                  onChange={(e) => {
                    setEmail(e.target.value.trim());
                    if (error) setError(null);
                  }}
                />
              </Field>
              <ErrorSlot error={error} />
              <Button type="submit" className="w-full">
                <Keyed k="↵">Send sign-in link</Keyed>
              </Button>
            </form>
          )}
          {deployment.smtp && deployment.github && <FieldSeparator>or</FieldSeparator>}
          {deployment.github && githubButton}
          {!deployment.smtp && !deployment.github && (
            <Alert variant="default">
              <AlertTitle>No sign-in method configured</AlertTitle>
              <AlertDescription>
                Ask your Administrator for a sign-in link, or create one on the machine running Haku
                with{" "}
                <Text variant="code" size="xs">
                  haku sign-in-link
                </Text>
                .
              </AlertDescription>
            </Alert>
          )}
        </Stage>
      }
    />
  );
}

/* ---------------------------------------------- prototype chrome, not the design */

function StatePanel({
  deployment,
  setDeployment,
  onReset,
}: {
  deployment: Deployment;
  setDeployment: (deployment: Deployment) => void;
  onReset: () => void;
}) {
  const [open, setOpen] = useState(true);
  const rows: [keyof Deployment, string][] = [
    ["setupDone", "Setup done"],
    ["smtp", "Email links on"],
    ["github", "GitHub on"],
    ["dnsPasses", "DNS check passes"],
  ];
  return (
    <div className="fixed top-3 right-3 z-50 flex w-64 flex-col gap-2 border border-warning bg-popover p-3">
      <div className="flex items-center justify-between gap-2">
        <Text variant="label" size="xs" tone="warning" className="whitespace-nowrap">
          Prototype state
        </Text>
        <div className="flex gap-1">
          <Button variant="outline" size="xs" onClick={() => setOpen(!open)}>
            {open ? "Hide" : "Show"}
          </Button>
          <Button variant="outline" size="xs" onClick={onReset}>
            Reset
          </Button>
        </div>
      </div>
      {open && (
        <>
          {rows.map(([k, label]) => (
            <Field key={k} orientation="horizontal">
              <Checkbox
                id={`r4-${k}`}
                checked={deployment[k]}
                onCheckedChange={(v) => setDeployment({ ...deployment, [k]: v })}
              />
              <FieldLabel htmlFor={`r4-${k}`}>{label}</FieldLabel>
            </Field>
          ))}
        </>
      )}
    </div>
  );
}

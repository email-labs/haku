/** Throwaway first-run prototype for #52. All actions are simulated. */
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Alert, AlertDescription, AlertTitle } from "@haku/ui/components/alert";
import { Button } from "@haku/ui/components/button";
import { Checkbox } from "@haku/ui/components/checkbox";
import { CopyField } from "@haku/ui/components/copy-field";
import { Field, FieldDescription, FieldLabel } from "@haku/ui/components/field";
import { Glyph } from "@haku/ui/components/glyph";
import { Input } from "@haku/ui/components/input";
import { Kbd } from "@haku/ui/components/kbd";
import { ProgressBar } from "@haku/ui/components/progress-bar";
import { StatusMark } from "@haku/ui/components/status-mark";
import { Step, Steps } from "@haku/ui/components/steps";
import { Text } from "@haku/ui/components/text";
import { AsciiBackground } from "../../site/ascii-background";

const variants = { A: "Inline transcript", B: "Split transcript" };
type Variant = keyof typeof variants;

export const Route = createFileRoute("/prototype/first-run-sol")({
  validateSearch: (search): { variant: Variant } => ({
    variant: search.variant === "B" ? "B" : "A",
  }),
  component: Prototype,
});

const controls = {
  setupDone: "Setup done",
  smtp: "SMTP configured",
  github: "GitHub configured",
  cloudflare: "Cloudflare detected",
  dnsPass: "DNS check passes",
};
type Scenario = Record<keyof typeof controls, boolean>;

function Prototype() {
  const { variant } = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const [scenario, setScenario] = useState<Scenario>({
    setupDone: false,
    smtp: true,
    github: false,
    cloudflare: true,
    dnsPass: true,
  });
  const [session, setSession] = useState<string | null>(null);
  const title = session
    ? "You’re signed in"
    : scenario.setupDone
      ? "Sign in to Haku"
      : "Set up Haku";
  const flip = () => {
    void navigate({ search: { variant: variant === "A" ? "B" : "A" }, replace: true });
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (
        event.target instanceof HTMLElement &&
        event.target.closest("input,textarea,button,summary,[contenteditable]")
      )
        return;
      if (event.key === "ArrowLeft" || event.key === "ArrowRight") flip();
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  });

  return (
    <main className="relative isolate flex min-h-under-header flex-col items-center justify-center p-4 pb-16">
      <AsciiBackground />
      <div
        className={
          variant === "A"
            ? "w-full max-w-xl border bg-background lit-edge"
            : "w-full max-w-4xl border bg-background"
        }
      >
        <header className="border-b p-6">
          <Text variant="heading" level={1}>
            {title}
          </Text>
        </header>
        {session ? (
          <div className="flex flex-col items-start gap-4 p-6">
            <StatusMark state="success">
              <Text variant="title">Signed in as {session}</Text>
            </StatusMark>
            <Button variant="outline" onClick={() => setSession(null)}>
              Sign out
            </Button>
          </div>
        ) : scenario.setupDone ? (
          <SignIn key={variant} variant={variant} scenario={scenario} signIn={setSession} />
        ) : (
          <Setup
            key={variant}
            variant={variant}
            scenario={scenario}
            finish={(email) => {
              setScenario((current) => ({ ...current, setupDone: true }));
              setSession(email);
            }}
          />
        )}
      </div>
      <details className="relative mt-4 w-full max-w-xl border bg-popover p-3 lg:fixed lg:top-16 lg:right-3 lg:mt-0 lg:w-56">
        <summary className="cursor-pointer">
          <Text variant="label">Prototype state</Text>
        </summary>
        <div className="mt-3 flex flex-col gap-2">
          {(Object.keys(controls) as (keyof Scenario)[]).map((key) => (
            <Field key={key} orientation="horizontal">
              <Checkbox
                id={key}
                checked={scenario[key]}
                onCheckedChange={(checked) => {
                  if (key === "setupDone") setSession(null);
                  setScenario((current) => ({ ...current, [key]: checked }));
                }}
              />
              <FieldLabel htmlFor={key}>{controls[key]}</FieldLabel>
            </Field>
          ))}
        </div>
      </details>
      <nav
        aria-label="Prototype variants"
        className="fixed bottom-4 left-1/2 z-10 flex -translate-x-1/2 items-center gap-2 border bg-popover p-1"
      >
        <Button variant="outline" size="icon" aria-label="Previous variant" onClick={flip}>
          <Glyph name="caret-left" />
        </Button>
        <Text variant="title" size="xs" className="w-48 text-center">
          {variant} · {variants[variant]}
        </Text>
        <Button variant="outline" size="icon" aria-label="Next variant" onClick={flip}>
          <Glyph name="caret-right" />
        </Button>
      </nav>
    </main>
  );
}

function Prompt({ label, children }: { label: string; children: ReactNode }) {
  return (
    <section className="flex items-start gap-3">
      <Text variant="caption" className="mt-1">
        <Glyph name="caret-right" />
      </Text>
      <div className="flex min-w-0 flex-1 flex-col gap-4">
        <Text variant="heading" level={2}>
          {label}
        </Text>
        {children}
      </div>
    </section>
  );
}

function PromptForm({
  label,
  hint,
  placeholder,
  type = "text",
  pattern,
  button,
  onAnswer,
}: {
  label: string;
  hint?: string;
  placeholder?: string;
  type?: "email" | "text" | "password";
  pattern?: string;
  button: string;
  onAnswer: (value: string) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        const value = input.current?.value.trim();
        if (value) onAnswer(value);
      }}
    >
      <Field>
        <FieldLabel htmlFor="prompt-answer">{label}</FieldLabel>
        <Input
          ref={input}
          id="prompt-answer"
          type={type}
          required
          pattern={pattern}
          placeholder={placeholder}
          aria-describedby={hint ? "prompt-hint" : undefined}
          autoComplete={type === "email" ? "email" : "off"}
          spellCheck={false}
        />
        {hint && <FieldDescription id="prompt-hint">{hint}</FieldDescription>}
      </Field>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button type="submit">{button}</Button>
        <Text variant="caption">
          Press <Kbd>Enter</Kbd> to continue
        </Text>
      </div>
    </form>
  );
}

function focusNextAction(button: HTMLButtonElement | null) {
  if (button && document.activeElement === document.body) button.focus();
}

const stages = ["Administrator", "Mail hostname", "DNS records", "DNS check", "Finish"] as const;
type Stage = (typeof stages)[number];
const hostnamePattern =
  "(?:[a-zA-Z0-9](?:[a-zA-Z0-9\\-]{0,61}[a-zA-Z0-9])?\\.)+[a-zA-Z](?:[a-zA-Z0-9\\-]{0,61}[a-zA-Z0-9])?";
const addressRecords = [
  { type: "A", address: "203.0.113.42" },
  { type: "AAAA", address: "2001:db8::42" },
];

function Setup({
  variant,
  scenario,
  finish,
}: {
  variant: Variant;
  scenario: Scenario;
  finish: (email: string) => void;
}) {
  const [stage, setStage] = useState<Stage>("Administrator");
  const [email, setEmail] = useState("");
  const [host, setHost] = useState("");
  const [method, setMethod] = useState<"cloudflare" | "manual" | null>(null);
  const [checked, setChecked] = useState(0);
  const [result, setResult] = useState<"pass" | "fail" | "skipped" | null>(null);
  const [expectedPass, setExpectedPass] = useState(true);
  const activeMethod = scenario.cloudflare ? method : "manual";

  useEffect(() => {
    if (stage !== "DNS check" || result) return;
    const first = setTimeout(() => setChecked(1), 1100);
    const last = setTimeout(() => {
      setChecked(addressRecords.length);
      setResult(expectedPass ? "pass" : "fail");
    }, 3300);
    return () => {
      clearTimeout(first);
      clearTimeout(last);
    };
  }, [stage, result, expectedPass]);

  const check = () => {
    setChecked(0);
    setExpectedPass(scenario.dnsPass);
    setResult(null);
    setStage("DNS check");
  };
  const skip = () => {
    setResult("skipped");
    setStage("Finish");
  };

  const answers = [
    { label: "Administrator email", value: email },
    { label: "Public mail hostname", value: host },
    {
      label: "DNS records",
      value:
        stage === "DNS check" || stage === "Finish"
          ? method === "cloudflare"
            ? "Added with Cloudflare"
            : "Added by hand"
          : "",
    },
    {
      label: "DNS check",
      value: stage === "Finish" ? (result === "pass" ? "Verified" : "Deferred") : "",
    },
  ].filter(({ value }) => value);
  const transcript = (
    <ul className="flex flex-col gap-2">
      {answers.map(({ label, value }) => (
        <li key={label} className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1">
          <Text variant="caption">
            <Glyph name="check" /> {label}
          </Text>
          <Text variant="title" size="xs" className="break-all">
            {value}
          </Text>
        </li>
      ))}
    </ul>
  );

  let prompt: ReactNode;
  switch (stage) {
    case "Administrator":
      prompt = (
        <PromptForm
          key={stage}
          type="email"
          label="Administrator email"
          placeholder="ada@example.org"
          hint="Haku uses sign-in links instead of passwords."
          button="Continue"
          onAnswer={(value) => {
            setEmail(value);
            setStage("Mail hostname");
          }}
        />
      );
      break;
    case "Mail hostname":
      prompt = (
        <PromptForm
          key={stage}
          label="Public mail hostname"
          placeholder="mail.example.org"
          pattern={hostnamePattern}
          hint="Enter a hostname such as mail.example.org. Mail clients and MX records point here."
          button="Find DNS provider"
          onAnswer={(value) => {
            setHost(value.toLowerCase());
            setStage("DNS records");
          }}
        />
      );
      break;
    case "DNS records":
      prompt = (
        <>
          <Text variant="muted">
            {scenario.cloudflare
              ? "This hostname’s DNS zone uses Cloudflare nameservers."
              : "This hostname’s DNS zone uses another provider. Add the records in its DNS dashboard."}
          </Text>
          {activeMethod === null && (
            <div className="flex flex-wrap gap-2">
              <Button ref={focusNextAction} onClick={() => setMethod("cloudflare")}>
                Connect Cloudflare
              </Button>
              <Button variant="outline" onClick={() => setMethod("manual")}>
                Add records by hand
              </Button>
            </div>
          )}
          {activeMethod === "cloudflare" && (
            <>
              <PromptForm
                key="token"
                type="password"
                label="Cloudflare API token"
                hint="Use a token with DNS edit access scoped to this zone. Haku adds the A and AAAA records. Use a sample token here."
                button="Add records and check"
                onAnswer={check}
              />
              <div>
                <Button variant="outline" onClick={() => setMethod("manual")}>
                  Add records by hand
                </Button>
              </div>
            </>
          )}
          {activeMethod === "manual" && (
            <>
              <RecordList host={host} />
              <div className="flex flex-wrap gap-2">
                <Button
                  ref={focusNextAction}
                  onClick={() => {
                    setMethod("manual");
                    check();
                  }}
                >
                  Check DNS records
                </Button>
                {scenario.cloudflare && (
                  <Button variant="outline" onClick={() => setMethod("cloudflare")}>
                    Connect Cloudflare
                  </Button>
                )}
              </div>
            </>
          )}
        </>
      );
      break;
    case "DNS check":
      prompt = (
        <>
          <ul aria-live="polite" className="flex flex-col gap-2">
            {addressRecords.map(({ type }, index) => {
              const pending = index >= checked;
              const failed = index === 1 && result === "fail";
              return (
                <li key={type}>
                  <StatusMark state={pending ? "loading" : failed ? "error" : "success"}>
                    <Text variant="title" size="xs">
                      {type} record · {pending ? "Checking" : failed ? "Missing" : "Verified"}
                    </Text>
                  </StatusMark>
                </li>
              );
            })}
          </ul>
          {result === null && <ProgressBar label="Waiting for DNS records to propagate" />}
          {result === "fail" && (
            <Alert variant="destructive">
              <AlertTitle>The AAAA record hasn’t appeared</AlertTitle>
              <AlertDescription>
                Confirm that {host} points to 2001:db8::42. If you just added the record, wait for
                DNS to update, then retry.
              </AlertDescription>
            </Alert>
          )}
          <div className="flex flex-wrap gap-2">
            {result === "pass" && (
              <Button ref={focusNextAction} onClick={() => setStage("Finish")}>
                Continue
              </Button>
            )}
            {result === "fail" && (
              <Button ref={focusNextAction} onClick={check}>
                Retry DNS check
              </Button>
            )}
            {result !== "pass" && (
              <Button variant="outline" onClick={skip}>
                Skip, check later
              </Button>
            )}
          </div>
        </>
      );
      break;
    case "Finish":
      prompt = (
        <>
          <Text variant="body">
            {result === "skipped"
              ? "You can sign in now. Verify DNS before pointing a Domain’s MX record at this hostname."
              : "Your mail hostname is ready. Create the Administrator to finish setup."}
          </Text>
          <div>
            <Button ref={focusNextAction} onClick={() => finish(email)}>
              Create Administrator and sign in
            </Button>
          </div>
        </>
      );
      break;
  }

  return variant === "A" ? (
    <div className="flex flex-col gap-4 p-6">
      {answers.length > 0 && <div className="border-b pb-4">{transcript}</div>}
      <Prompt label={stage}>{prompt}</Prompt>
    </div>
  ) : (
    <div className="grid md:grid-cols-3">
      <aside className="flex min-w-0 flex-col gap-6 border-b bg-card p-6 md:border-r md:border-b-0">
        <Steps current={stages.indexOf(stage)} orientation="vertical">
          {stages.map((step) => (
            <Step key={step} label={step} />
          ))}
        </Steps>
        {answers.length > 0 && <div className="border-t pt-4">{transcript}</div>}
      </aside>
      <div className="min-w-0 p-6 md:col-span-2">
        <Prompt label={stage}>{prompt}</Prompt>
      </div>
    </div>
  );
}

function RecordList({ host }: { host: string }) {
  return (
    <div className="flex flex-col gap-3">
      <Text variant="body" className="break-all">
        Add these DNS-only records for {host}. The addresses below are for this demo.
      </Text>
      {addressRecords.map(({ type, address }) => (
        <CopyField key={type} label={type + " record value"} value={address} />
      ))}
      <details className="border p-3">
        <summary className="cursor-pointer">
          <Text variant="label">MX record for a Domain</Text>
        </summary>
        <div className="mt-3 flex flex-col gap-2">
          <Text variant="body">
            When you add a Domain, set its MX record to this hostname with priority 10.
          </Text>
          <CopyField label="MX record target" value={host} />
        </div>
      </details>
    </div>
  );
}

function SignIn({
  variant,
  scenario,
  signIn,
}: {
  variant: Variant;
  scenario: Scenario;
  signIn: (email: string) => void;
}) {
  const [sentTo, setSentTo] = useState("");
  return (
    <div className={variant === "A" ? "p-6" : "grid md:grid-cols-3"}>
      {variant === "B" && (
        <aside className="border-b bg-card p-6 md:border-r md:border-b-0">
          <Steps current={sentTo ? 1 : 0} orientation="vertical">
            <Step label="Choose sign-in method" />
            <Step label="Sign in" />
          </Steps>
        </aside>
      )}
      <div className={variant === "B" ? "min-w-0 p-6 md:col-span-2" : ""}>
        <Prompt label={scenario.smtp && sentTo ? "Check your inbox" : "Choose how to sign in"}>
          {scenario.smtp ? (
            sentTo ? (
              <>
                <StatusMark state="success">
                  <Text variant="title" className="break-all">
                    Sign-in link sent to {sentTo}
                  </Text>
                </StatusMark>
                <div className="flex flex-wrap gap-2">
                  <Button ref={focusNextAction} onClick={() => signIn(sentTo)}>
                    Open demo sign-in link
                  </Button>
                  <Button variant="outline" onClick={() => setSentTo("")}>
                    Use another email
                  </Button>
                </div>
              </>
            ) : (
              <PromptForm
                type="email"
                label="Email"
                placeholder="you@example.org"
                button="Email me a sign-in link"
                onAnswer={setSentTo}
              />
            )
          ) : (
            <Text variant="body">Ask your Administrator for a sign-in link.</Text>
          )}
          {scenario.github && (!scenario.smtp || !sentTo) && (
            <div>
              <Button
                variant={scenario.smtp ? "outline" : "default"}
                onClick={() => signIn("demo@users.noreply.github.com")}
              >
                Continue with GitHub
              </Button>
            </div>
          )}
        </Prompt>
      </div>
    </div>
  );
}

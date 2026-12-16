/**
 * PROTOTYPE, throwaway. Answers #52: how first-run setup and sign-in look on a fresh install.
 * Round 2, in Haku's real style (@haku/ui). Three variants on /prototype/first-run, switched with
 * ?variant=A|B|C, the bottom bar, or ← →. The top-right panel flips the deployment state (SMTP,
 * GitHub, setup done, open sign-up) so each variant shows every case. Nothing is wired; no persistence.
 * Never merge to main: it lives on the docs/first-run-prototype-round-2 branch.
 */
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState, type ReactNode } from "react";
import { Alert, AlertDescription, AlertTitle } from "@haku/ui/components/alert";
import { Button } from "@haku/ui/components/button";
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from "@haku/ui/components/card";
import { Checkbox } from "@haku/ui/components/checkbox";
import { CopyField } from "@haku/ui/components/copy-field";
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSeparator,
  FieldSet,
} from "@haku/ui/components/field";
import { Glyph } from "@haku/ui/components/glyph";
import { Input } from "@haku/ui/components/input";
import { Kbd } from "@haku/ui/components/kbd";
import { Ledger, LedgerCell, LedgerHeader, LedgerRow } from "@haku/ui/components/ledger";
import { Status } from "@haku/ui/components/status";
import { Step, Steps } from "@haku/ui/components/steps";
import { Text } from "@haku/ui/components/text";

import { AsciiBackground } from "../../site/ascii-background";

const variants = {
  A: "Guided wizard",
  B: "Form + deployment panel",
  C: "Terminal transcript",
} as const;
type VariantKey = keyof typeof variants;
const keys = Object.keys(variants) as VariantKey[];

export const Route = createFileRoute("/prototype/first-run")({
  validateSearch: (search): { variant: VariantKey } => ({
    variant: keys.includes(search.variant as VariantKey) ? (search.variant as VariantKey) : "A",
  }),
  component: Prototype,
});

interface Deployment {
  setupDone: boolean;
  smtp: boolean;
  github: boolean;
  openSignUp: boolean;
}

interface VariantProps {
  d: Deployment;
  finishSetup: () => void;
}

const restart = "Set it in the environment and restart Haku to turn it on.";
const cli = "haku sign-in-link <email>";

function Prototype() {
  const { variant } = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const [d, setD] = useState<Deployment>({
    setupDone: false,
    smtp: false,
    github: false,
    openSignUp: false,
  });
  const finishSetup = () => setD((s) => ({ ...s, setupDone: true }));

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
      <View key={`${variant}-${d.setupDone}`} d={d} finishSetup={finishSetup} />
      <StatePanel d={d} setD={setD} />
      <Switcher variant={variant} go={go} screen={d.setupDone ? "sign-in" : "setup"} />
    </>
  );
}

/* ---------------------------------------------------------------- A: guided wizard */

function VariantA({ d, finishSetup }: VariantProps) {
  const [step, setStep] = useState(0);
  return (
    <main className="relative isolate flex min-h-under-header items-center justify-center p-4">
      <AsciiBackground />
      {!d.setupDone ? (
        <Card className="w-full max-w-md bg-background">
          <CardHeader>
            <Steps current={step}>
              <Step label="Administrator" />
              <Step label="Mail hostname" />
              <Step label="Sign-in" />
            </Steps>
          </CardHeader>
          <CardContent className="flex flex-col gap-6">
            <Text variant="heading" level={1}>
              {["Create the Administrator", "Where mail lives", "How people sign in"][step]}
            </Text>
            {step === 0 && (
              <FieldGroup>
                <Field>
                  <FieldLabel htmlFor="a-email">Email</FieldLabel>
                  <Input id="a-email" type="email" placeholder="ada@example.org" />
                  <FieldDescription>
                    You are signed in as soon as setup ends. Haku has no passwords: it signs you in
                    with links.
                  </FieldDescription>
                </Field>
              </FieldGroup>
            )}
            {step === 1 && (
              <Field>
                <FieldLabel htmlFor="a-host">Public mail hostname</FieldLabel>
                <Input id="a-host" placeholder="mail.example.org" />
                <FieldDescription>
                  Mail clients and MX records point here. You can change it later.
                </FieldDescription>
              </Field>
            )}
            {step === 2 && <MethodLedger d={d} />}
          </CardContent>
          <CardFooter className="flex justify-between gap-2">
            {step > 0 ? (
              <Button variant="outline" onClick={() => setStep(step - 1)}>
                Back
              </Button>
            ) : (
              <span />
            )}
            <Button onClick={() => (step < 2 ? setStep(step + 1) : finishSetup())}>
              {step < 2 ? "Continue" : "Finish and sign in"}
            </Button>
          </CardFooter>
        </Card>
      ) : (
        <Card className="w-full max-w-sm bg-background">
          <CardHeader>
            <CardTitle>
              <Text variant="heading" level={1}>
                Sign in to Haku
              </Text>
            </CardTitle>
          </CardHeader>
          <CardContent>
            <FieldGroup>
              <Field data-disabled={!d.smtp || undefined}>
                <FieldLabel htmlFor="a-in">Email</FieldLabel>
                <Input id="a-in" type="email" placeholder="you@example.org" disabled={!d.smtp} />
                {!d.smtp && (
                  <FieldDescription>
                    Email links are off. Ask your Administrator for a sign-in link.
                  </FieldDescription>
                )}
              </Field>
              <Button disabled={!d.smtp}>Email me a sign-in link</Button>
              <FieldSeparator>or</FieldSeparator>
              <Button variant="outline" disabled={!d.github}>
                Continue with GitHub
              </Button>
              {!d.github && (
                <FieldDescription>GitHub sign-in is not configured. {restart}</FieldDescription>
              )}
              {d.openSignUp && (
                <FieldDescription>New here? Signing in creates your account.</FieldDescription>
              )}
            </FieldGroup>
          </CardContent>
        </Card>
      )}
    </main>
  );
}

function MethodLedger({ d }: { d: Deployment }) {
  return (
    <div className="flex flex-col gap-3">
      <Ledger columns="1fr auto">
        <LedgerRow>
          <LedgerCell>
            <Text variant="title">Email sign-in links</Text>
            <Text variant="caption" size="xs">
              {d.smtp
                ? "Links are emailed through SMTP."
                : `Without SMTP, issue links from the console or ${cli}.`}
            </Text>
          </LedgerCell>
          <LedgerCell>
            <Status state={d.smtp ? "success" : "neutral"}>
              {d.smtp ? "On" : "Not configured"}
            </Status>
          </LedgerCell>
        </LedgerRow>
        <LedgerRow>
          <LedgerCell>
            <Text variant="title">GitHub</Text>
            <Text variant="caption" size="xs">
              {d.github ? "People can sign in with GitHub." : "Needs a GitHub OAuth app."}
            </Text>
          </LedgerCell>
          <LedgerCell>
            <Status state={d.github ? "success" : "neutral"}>
              {d.github ? "On" : "Not configured"}
            </Status>
          </LedgerCell>
        </LedgerRow>
      </Ledger>
      <Text variant="muted" size="xs">
        Nothing here is required. {restart}
      </Text>
    </div>
  );
}

/* ------------------------------------------------- B: one form + deployment panel */

const settings = (d: Deployment) =>
  [
    ["Database", "DATABASE_URL", true],
    ["Secret", "HAKU_SECRET", true],
    ["Email sign-in links", "HAKU_SMTP_URL", d.smtp],
    ["GitHub sign-in", "HAKU_GITHUB_CLIENT_ID", d.github],
    ["Open sign-up", "HAKU_OPEN_SIGN_UP", d.openSignUp],
  ] as const;

function VariantB({ d, finishSetup }: VariantProps) {
  return (
    <div className="grid min-h-under-header lg:grid-cols-3">
      <main className="flex flex-col justify-center gap-8 p-8 lg:col-span-2 lg:p-16">
        {!d.setupDone ? (
          <div className="flex max-w-lg flex-col gap-8">
            <div className="flex flex-col gap-2">
              <Text variant="label" size="xs">
                Fresh install
              </Text>
              <Text variant="heading" level={1}>
                Set up Haku
              </Text>
            </div>
            <FieldSet>
              <FieldLegend>Administrator</FieldLegend>
              <Field>
                <FieldLabel htmlFor="b-email">Email</FieldLabel>
                <Input id="b-email" type="email" placeholder="ada@example.org" />
              </Field>
            </FieldSet>
            <FieldSet>
              <FieldLegend>Mail</FieldLegend>
              <Field>
                <FieldLabel htmlFor="b-host">Public mail hostname</FieldLabel>
                <Input id="b-host" placeholder="mail.example.org" />
                <FieldDescription>Mail clients and MX records point here.</FieldDescription>
              </Field>
            </FieldSet>
            <div>
              <Button onClick={finishSetup}>Create Administrator and sign in</Button>
            </div>
          </div>
        ) : (
          <div className="flex max-w-sm flex-col gap-6">
            <Text variant="heading" level={1}>
              Sign in
            </Text>
            {d.smtp && (
              <FieldGroup>
                <Field>
                  <FieldLabel htmlFor="b-in">Email</FieldLabel>
                  <Input id="b-in" type="email" placeholder="you@example.org" />
                </Field>
                <Button>Email me a sign-in link</Button>
              </FieldGroup>
            )}
            {d.github && (
              <Button variant={d.smtp ? "outline" : "default"}>Continue with GitHub</Button>
            )}
            {!d.smtp && !d.github && (
              <Alert variant="info">
                <AlertTitle>Sign-in links come from the Administrator</AlertTitle>
                <AlertDescription>Ask them for one, or run this on the server.</AlertDescription>
              </Alert>
            )}
            {!d.smtp && !d.github && <CopyField aria-label="Command" value={cli} />}
          </div>
        )}
      </main>
      <aside className="flex flex-col gap-6 border-l bg-card p-8">
        <Text variant="heading" level={2}>
          Deployment
        </Text>
        <Ledger columns="1fr auto">
          <LedgerHeader>
            <LedgerCell>Setting</LedgerCell>
            <LedgerCell>State</LedgerCell>
          </LedgerHeader>
          {settings(d).map(([name, env, on]) => (
            <LedgerRow key={env}>
              <LedgerCell>
                <Text variant="title">{name}</Text>
                <Text variant="code" size="xs">
                  {env}
                </Text>
              </LedgerCell>
              <LedgerCell>
                <Status state={on ? "success" : "neutral"}>{on ? "Set" : "Not set"}</Status>
              </LedgerCell>
            </LedgerRow>
          ))}
        </Ledger>
        <Text variant="muted" size="xs">
          Haku reads these at startup. {restart}
        </Text>
      </aside>
    </div>
  );
}

/* ------------------------------------------------------ C: terminal transcript */

function Line({ mark, children }: { mark: ReactNode; children: ReactNode }) {
  return (
    <div className="flex gap-3">
      <Text render={<span />} tone="muted" className="w-ch shrink-0">
        {mark}
      </Text>
      <div className="flex min-w-0 flex-1 flex-col gap-1">{children}</div>
    </div>
  );
}

function Check({ on, label, off }: { on: boolean; label: string; off: string }) {
  return (
    <Line mark={<Glyph name={on ? "check" : "minus"} />}>
      <Text variant="body" size="xs" tone={on ? "success" : "muted"}>
        {label} {on ? "" : `: ${off}`}
      </Text>
    </Line>
  );
}

function VariantC({ d, finishSetup }: VariantProps) {
  const [answers, setAnswers] = useState<string[]>([]);
  const [draft, setDraft] = useState("");
  const [sent, setSent] = useState(false);
  const prompts = ["Administrator email", "Public mail hostname"];
  const placeholders = ["ada@example.org", "mail.example.org"];
  const asking = answers.length < prompts.length;

  const submit = () => {
    if (d.setupDone) return setSent(true);
    if (!asking) return finishSetup();
    setAnswers([...answers, draft || placeholders[answers.length] || ""]);
    setDraft("");
  };

  return (
    <main className="relative isolate flex min-h-under-header items-center justify-center p-4">
      <AsciiBackground />
      <div className="flex w-full max-w-xl flex-col gap-4 border bg-background p-6 lit-edge">
        <Text variant="heading" level={1}>
          {d.setupDone ? "haku. sign in" : "haku. first run"}
        </Text>
        <Check on label="Database connected" off="" />
        <Check on label="Secret loaded" off="" />
        <Check on={d.smtp} label="SMTP" off="off, sign-in links are issued by hand" />
        <Check on={d.github} label="GitHub" off="off" />
        <FieldSeparator />
        {!d.setupDone &&
          answers.map((a, i) => (
            <Line key={prompts[i]} mark={<Glyph name="check" />}>
              <Text variant="caption" size="xs">
                {prompts[i]}
              </Text>
              <Text variant="title" size="xs">
                {a}
              </Text>
            </Line>
          ))}
        {sent ? (
          <Line mark={<Glyph name="caret-right" />}>
            <Text variant="body" size="xs">
              {d.smtp
                ? "Check your inbox for a sign-in link."
                : `Email links are off. Ask your Administrator for a link, or run ${cli}.`}
            </Text>
          </Line>
        ) : (
          <form
            className="flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              submit();
            }}
          >
            {(d.setupDone || asking) && (
              <Line mark={<Glyph name="caret-right" />}>
                <FieldLabel htmlFor="c-in">
                  {d.setupDone ? "Email" : prompts[answers.length]}
                </FieldLabel>
                <Input
                  id="c-in"
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  placeholder={d.setupDone ? "you@example.org" : placeholders[answers.length]}
                />
              </Line>
            )}
            <div className="flex items-center justify-between gap-2">
              <Text variant="caption" size="xs">
                Press <Kbd>Enter</Kbd>
              </Text>
              <div className="flex gap-2">
                {d.setupDone && d.github && <Button variant="outline">GitHub</Button>}
                <Button type="submit">
                  {d.setupDone ? "Continue" : asking ? "Next" : "Create Administrator and sign in"}
                </Button>
              </div>
            </div>
          </form>
        )}
        {!(d.smtp && d.github) && (
          <Text variant="caption" size="xs">
            Off items: {restart}
          </Text>
        )}
      </div>
    </main>
  );
}

/* ---------------------------------------------- prototype chrome, not the design */

function StatePanel({ d, setD }: { d: Deployment; setD: (d: Deployment) => void }) {
  const rows: [keyof Deployment, string][] = [
    ["setupDone", "Setup done (users exist)"],
    ["smtp", "SMTP configured"],
    ["github", "GitHub configured"],
    ["openSignUp", "Sign-up open"],
  ];
  return (
    <div className="fixed top-16 right-3 z-50 flex w-64 flex-col gap-2 border border-warning bg-popover p-3">
      <Text variant="label" size="xs" tone="warning">
        Prototype state
      </Text>
      {rows.map(([k, label]) => (
        <Field key={k} orientation="horizontal">
          <Checkbox id={`s-${k}`} checked={d[k]} onCheckedChange={(v) => setD({ ...d, [k]: v })} />
          <FieldLabel htmlFor={`s-${k}`}>{label}</FieldLabel>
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

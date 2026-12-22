/** The steps after Haku is set up: publishing the Required Records, and what was created. */
import { UnauthorizedError } from "@haku/sdk/errors";
import type { Instance } from "@haku/sdk/management";
import { Button } from "@haku/ui/components/button";
import { Kbd } from "@haku/ui/components/kbd";
import { StatusMark } from "@haku/ui/components/status-mark";
import { Text } from "@haku/ui/components/text";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef } from "react";

import { QueryState } from "../components/query-state";
import { RequiredRecords } from "../components/required-records";
import { domainQuery, useRecordChecks } from "../queries";
import { type Answers, organizationNameOf } from "./answers";
import { useShortcuts } from "./shortcuts";
import { StepForm } from "./step-form";
import { steps } from "./steps";

/** Opens the console as a new page, so it starts with the Administrator's session. */
const openConsole = () => window.location.replace("/");

/** Moves the focus to the step's heading when it opens. */
function useHeadingFocus() {
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => form.current?.querySelector("h1")?.focus(), []);
  return form;
}

/** Shows the first Domain's records and checks them. Neither has to succeed to go on. */
export function DnsStep({
  primaryDomain,
  onDone,
}: {
  readonly primaryDomain: Instance["primaryDomain"];
  readonly onDone: (outcome: { readonly admitted: boolean }) => void;
}) {
  const form = useHeadingFocus();
  const domain = useQuery(domainQuery(primaryDomain.id));
  const checks = useRecordChecks(primaryDomain.id);
  const admitted = domain.data?.status === "admitted";

  // Setup is done even when its session did not start or has ended. The console asks to sign in.
  const signedOut = [domain.error, checks.error].some(
    (error) => error instanceof UnauthorizedError,
  );
  useEffect(() => {
    if (signedOut) {
      openConsole();
    }
  }, [signedOut]);

  const waiting = checks.isPending || domain.data === undefined;
  const check = () => {
    if (!waiting) {
      checks.mutate();
    }
  };
  const proceed = () => {
    if (admitted && !checks.isPending) {
      onDone({ admitted });
    } else {
      check();
    }
  };
  useShortcuts({ onEnter: proceed, onEscape: () => undefined });

  return (
    <StepForm
      ref={form}
      index={steps.length}
      icon="globe"
      title={`Connect ${primaryDomain.name}`}
      note="Publish these records at your DNS provider, then check them. You can also do it later from the console."
      onSubmit={proceed}
      buttons={
        <>
          {admitted ? (
            <Button variant="outline" focusableWhenDisabled disabled={waiting} onClick={check}>
              Check again
            </Button>
          ) : (
            <Button
              variant="outline"
              disabled={checks.isPending}
              onClick={() => onDone({ admitted })}
            >
              Skip for now
            </Button>
          )}
          {/* Keeps the focus while the checks run, so Enter goes on once they are done. */}
          <Button type="submit" className="ml-auto" focusableWhenDisabled disabled={waiting}>
            {admitted ? "Continue" : "Check records"}
            <Kbd aria-hidden>↵</Kbd>
          </Button>
        </>
      }
    >
      {domain.data === undefined ? (
        <QueryState query={domain} />
      ) : (
        <RequiredRecords domain={domain.data} checks={checks} />
      )}
    </StepForm>
  );
}

/** Says what setup created, and what is left when DNS was skipped. */
export function ReadyStep({
  answers,
  domain,
  admitted,
}: {
  readonly answers: Answers;
  readonly domain: string;
  readonly admitted: boolean;
}) {
  const form = useHeadingFocus();
  useShortcuts({ onEnter: openConsole, onEscape: () => undefined });
  const created = [
    ["Administrator", `${answers.name.trim()}, ${answers.email.trim()}`],
    ["Organization", organizationNameOf(answers).trim()],
    ["Domain", domain],
  ];
  return (
    <StepForm
      ref={form}
      index={steps.length + 1}
      icon="check"
      title="Haku is ready"
      note="This is what was created."
      onSubmit={openConsole}
      buttons={
        <Button type="submit" className="ml-auto">
          Open the console
          <Kbd aria-hidden>↵</Kbd>
        </Button>
      }
    >
      <dl className="flex flex-col border lit-edge">
        {created.map(([label, value]) => (
          <div key={label} className="flex flex-col gap-0.5 border-b p-3 last:border-b-0">
            <Text variant="label" render={<dt />}>
              {label}
            </Text>
            <Text tone="foreground" size="xs" className="break-words" render={<dd />}>
              {value}
            </Text>
          </div>
        ))}
      </dl>
      {!admitted && (
        <StatusMark state="warning" className="items-start">
          {domain} is not verified yet. The console's home page has its records and checks them.
        </StatusMark>
      )}
    </StepForm>
  );
}

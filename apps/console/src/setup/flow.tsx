import { BadRequestError, ConflictError, NotFoundError } from "@haku/sdk/errors";
import { Alert, AlertDescription, AlertTitle } from "@haku/ui/components/alert";
import { Button } from "@haku/ui/components/button";
import { CopyField } from "@haku/ui/components/copy-field";
import { Kbd } from "@haku/ui/components/kbd";
import { StatusMark } from "@haku/ui/components/status-mark";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type ComponentProps, type ReactNode, useEffect, useRef, useState } from "react";

import { management } from "../api";
import { statusQuery } from "../queries";
import {
  type Answers,
  type FieldErrors,
  type FieldName,
  mistakesIn,
  refusedFields,
  toSetupAnswers,
} from "./answers";
import { Backdrop } from "./backdrop";
import { DnsStep, ReadyStep } from "./finish";
import { AlreadySetUp, setupLinkCommand } from "./link-pages";
import { Rail } from "./rail";
import { useShortcuts } from "./shortcuts";
import { StepForm } from "./step-form";
import { steps, stepWithMistake } from "./steps";

/** The mistakes a failed submission is about, if it is about any. */
function mistakesBehind(error: Error): FieldErrors {
  if (error instanceof BadRequestError) {
    return refusedFields(error.issues);
  }
  return error instanceof ConflictError
    ? { domain: "This domain is already in use on this server. Enter another one." }
    : {};
}

/**
 * Asks for setup's answers step by step. Nothing is saved until the last of them is submitted,
 * which sets Haku up with `token` and signs the Administrator in. The steps after it cannot fail.
 */
export function SetupFlow({
  token,
  answers,
  onChange,
}: {
  readonly token: string;
  readonly answers: Answers;
  readonly onChange: (answers: Answers) => void;
}) {
  const [index, setIndex] = useState(0);
  const [dns, setDns] = useState<{ readonly admitted: boolean }>();
  const [errors, setErrors] = useState<FieldErrors>({});
  const status = useQuery(statusQuery);
  const queryClient = useQueryClient();
  const form = useRef<HTMLFormElement>(null);

  // Counted, so the same mistake made twice is pointed out twice.
  const [visit, setVisit] = useState(0);
  const show = (next: number, mistakes: FieldErrors) => {
    setIndex(next);
    setErrors(mistakes);
    setVisit((count) => count + 1);
  };
  useEffect(() => {
    const find = (selector: string) => form.current?.querySelector<HTMLElement>(selector);
    // Storage has nothing that must be typed, so there Enter accepts the suggested limits.
    const first = find("input[aria-invalid=true]") ?? find("[data-asks-text] input") ?? find("h1");
    first?.focus();
  }, [visit]);

  const complete = useMutation({
    mutationFn: (withToken: string) =>
      management().setup.complete({ payload: { token: withToken, ...toSetupAnswers(answers) } }),
    onError: async (error) => {
      // Someone else may have finished first, or the answer to a finished setup was lost.
      await queryClient.refetchQueries({ queryKey: statusQuery.queryKey });
      const mistakes = mistakesBehind(error);
      const mistaken = stepWithMistake(mistakes);
      if (mistaken !== -1) {
        show(mistaken, mistakes);
      }
    },
  });
  const created = complete.data;
  const busy = complete.isPending || created !== undefined;

  const step = steps[index];
  const proceed = () => {
    if (busy || step === undefined) {
      return;
    }
    const mistakes = mistakesIn(answers, step.fields);
    if (stepWithMistake(mistakes) !== -1) {
      show(index, mistakes);
    } else if (index < steps.length - 1) {
      show(index + 1, {});
    } else {
      setErrors({});
      complete.mutate(token);
    }
  };
  const back = () => {
    if (!busy && index > 0) {
      complete.reset();
      show(index - 1, {});
    }
  };
  useShortcuts({ onEnter: proceed, onEscape: back });

  if (!busy && status.data?.setupComplete === true) {
    return <AlreadySetUp />;
  }
  if (step === undefined) {
    return null;
  }

  const change = <Name extends FieldName>(name: Name, value: Answers[Name]) => {
    onChange({ ...answers, [name]: value });
    setErrors({ ...errors, [name]: undefined });
  };
  const last = index === steps.length - 1;
  // Shown unless a field is marked instead, and until the link it was made with is replaced.
  const { error } = complete;
  const failure = error !== null &&
    complete.variables === token &&
    stepWithMistake(mistakesBehind(error)) === -1 && <Failure error={error} />;

  const summaries = steps.map(({ summary }) => summary(answers));
  if (created) {
    return (
      <SetupCard
        index={dns ? steps.length + 1 : steps.length}
        summaries={[...summaries, dns?.admitted ? "Verified" : "Not verified yet"]}
      >
        {dns ? (
          <ReadyStep answers={answers} domain={created.primaryDomain.name} {...dns} />
        ) : (
          <DnsStep primaryDomain={created.primaryDomain} onDone={setDns} />
        )}
      </SetupCard>
    );
  }
  const settingUp = `Checking ${answers.domain.trim()} and setting Haku up`;
  return (
    <SetupCard index={index} summaries={summaries}>
      <StepForm
        ref={form}
        index={index}
        icon={step.icon}
        title={step.title}
        note={step.note}
        progress={busy ? settingUp : undefined}
        onSubmit={proceed}
        buttons={
          <>
            {index > 0 && (
              <Button variant="outline" disabled={busy} onClick={back}>
                Back
                <Kbd aria-hidden>Esc</Kbd>
              </Button>
            )}
            <Button type="submit" className="ml-auto" disabled={busy}>
              {last ? "Set up Haku" : "Continue"}
              <Kbd aria-hidden>↵</Kbd>
            </Button>
          </>
        }
      >
        <div
          data-asks-text={step.fields.includes("instanceLimit") ? undefined : true}
          className="flex flex-col gap-6"
        >
          {step.content({ answers, errors, change, busy })}
        </div>
        {busy && (
          <StatusMark state="loading" aria-hidden>
            {settingUp}
          </StatusMark>
        )}
        {failure}
      </StepForm>
    </SetupCard>
  );
}

/** The card setup happens in, which stays while its steps change. */
function SetupCard({
  children,
  ...progress
}: ComponentProps<typeof Rail> & { readonly children: ReactNode }) {
  return (
    <Backdrop>
      <section className="grid w-full max-w-3xl border bg-background lit-edge motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-2 md:grid-cols-rail">
        <Rail {...progress} />
        {children}
      </section>
    </Backdrop>
  );
}

/** Says why setup failed when no answer is to blame, and what to do. */
function Failure({ error }: { readonly error: Error }) {
  if (error instanceof NotFoundError) {
    return (
      <>
        <Alert variant="destructive">
          <AlertTitle>A newer setup link has replaced this one</AlertTitle>
          <AlertDescription>
            Get a new link and open it in this tab. Your answers stay here.
          </AlertDescription>
        </Alert>
        <CopyField label="Get a new setup link" value={setupLinkCommand} />
      </>
    );
  }
  return (
    <Alert variant="destructive">
      <AlertTitle>Haku could not be set up</AlertTitle>
      <AlertDescription>
        Check your connection and that the api and compute services are running, then try again.
        Your answers are still here.
      </AlertDescription>
    </Alert>
  );
}

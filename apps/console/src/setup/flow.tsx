import { BadRequestError, ConflictError, NotFoundError } from "@haku/sdk/errors";
import { Alert, AlertDescription, AlertTitle } from "@haku/ui/components/alert";
import { Button } from "@haku/ui/components/button";
import { CopyField } from "@haku/ui/components/copy-field";
import { Glyph } from "@haku/ui/components/glyph";
import { Kbd } from "@haku/ui/components/kbd";
import { Logo } from "@haku/ui/components/logo";
import { StatusMark } from "@haku/ui/components/status-mark";
import { Step, Steps } from "@haku/ui/components/steps";
import { Text } from "@haku/ui/components/text";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type SubmitEvent, useEffect, useRef, useState } from "react";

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
import { AlreadySetUp, setupLinkCommand } from "./link-pages";
import { useShortcuts } from "./shortcuts";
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
 * Asks for setup's answers step by step. Nothing is saved until the last step is submitted, which
 * sets Haku up with `token` and signs the Administrator in.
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
    // A new page, so the console starts with the Administrator's session.
    onSuccess: () => window.location.replace("/"),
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
  const busy = complete.isPending || complete.isSuccess;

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

  return (
    <Backdrop>
      <section className="grid w-full max-w-3xl border bg-background lit-edge motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-2 md:grid-cols-rail">
        <aside
          aria-label="Progress"
          className="flex flex-col gap-4 border-b bg-card p-4 md:gap-6 md:border-r md:border-b-0 md:p-6"
        >
          <div className="flex items-center gap-2">
            <Logo className="size-4" />
            <Text variant="title" size="xs">
              HAKU.
            </Text>
            {/* A phone has no room for the list of steps. The form announces the same. */}
            <Text variant="caption" aria-hidden className="ml-auto md:hidden">
              Step {index + 1} of {steps.length}
            </Text>
          </div>
          <Steps current={index} orientation="vertical" className="max-md:hidden">
            {steps.map(({ label, summary }, position) => (
              <Step
                key={label}
                label={label}
                description={
                  position < index && <span className="block break-words">{summary(answers)}</span>
                }
              />
            ))}
          </Steps>
        </aside>
        <form
          ref={form}
          noValidate
          aria-label={step.title}
          className="flex min-w-0 flex-col justify-between gap-6 p-4 md:min-h-108 md:p-6"
          onSubmit={(event: SubmitEvent) => {
            event.preventDefault();
            proceed();
          }}
        >
          <output className="sr-only">
            {busy
              ? `Checking ${answers.domain.trim()} and setting Haku up`
              : `Step ${index + 1} of ${steps.length}: ${step.label}`}
          </output>
          <div
            key={step.label}
            data-asks-text={step.fields.includes("instanceLimit") ? undefined : true}
            className="flex flex-col gap-6 motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-2"
          >
            <header className="flex flex-col gap-2">
              <Text
                variant="heading"
                level={1}
                size="sm"
                tabIndex={-1}
                className="flex items-center gap-3 self-start"
              >
                <Glyph name={step.icon} />
                {step.title}
              </Text>
              <Text variant="muted" size="xs">
                {step.note}
              </Text>
            </header>
            {step.content({ answers, errors, change, busy })}
            {busy && (
              <StatusMark state="loading" aria-hidden>
                Checking {answers.domain.trim()} and setting Haku up
              </StatusMark>
            )}
            {failure}
          </div>
          <footer className="flex flex-wrap items-center gap-2">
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
          </footer>
        </form>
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

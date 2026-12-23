/** The steps that ask for setup's answers, in order, and how the rail sums each one up once done. */
import type { GlyphName } from "@haku/ui/components/glyph";
import type { ReactNode } from "react";

import { LimitField } from "../components/limit-field";
import { TextField } from "../components/text-field";
import type { Limit } from "../gigabytes";
import { type Answers, type FieldErrors, type FieldName, organizationNameOf } from "./answers";

/** What a step's fields are given. */
type StepProps = {
  readonly answers: Answers;
  readonly errors: FieldErrors;
  /** Changes one answer. */
  readonly change: <Name extends FieldName>(name: Name, value: Answers[Name]) => void;
  /** Setup is running, so the answers are fixed. */
  readonly busy: boolean;
};

type SetupStep = {
  readonly label: string;
  readonly icon: GlyphName;
  readonly title: string;
  readonly note: string;
  /** The answers it asks for, which are checked before going on. */
  readonly fields: readonly FieldName[];
  readonly summary: (answers: Answers) => string;
  readonly content: (props: StepProps) => ReactNode;
};

const describeLimit = ({ none, gigabytes }: Limit) =>
  none ? "Unlimited" : `${gigabytes.trim()} GB`;

/** The steps before Haku is set up. */
export const steps: readonly SetupStep[] = [
  {
    label: "Administrator",
    icon: "settings",
    title: "Create the administrator",
    note: "The person who runs this server. You sign in with one-time links, so there is no password.",
    fields: ["name", "email"],
    summary: ({ email }) => email.trim(),
    content: ({ answers, errors, change }) => (
      <>
        <TextField
          label="Name"
          autoComplete="name"
          placeholder="Ada Lovelace"
          value={answers.name}
          error={errors.name}
          onChange={(name) => change("name", name)}
        />
        <TextField
          label="Email"
          type="email"
          autoComplete="email"
          placeholder="ada@example.com"
          value={answers.email}
          error={errors.email}
          onChange={(email) => change("email", email)}
        />
      </>
    ),
  },
  {
    label: "Organization",
    icon: "home",
    title: "Name the organization",
    note: "Your domains and mail accounts belong to it.",
    fields: ["organization"],
    summary: (answers) => organizationNameOf(answers).trim(),
    content: ({ answers, errors, change }) => (
      <TextField
        label="Organization name"
        autoComplete="organization"
        value={organizationNameOf(answers)}
        error={errors.organization}
        onChange={(organization) => change("organization", organization)}
      />
    ),
  },
  {
    label: "Storage",
    icon: "tray",
    title: "Set storage limits",
    note: "They also apply to domains you set up later. You can change them at any time.",
    fields: ["instanceLimit", "mailAccountDefault"],
    summary: ({ instanceLimit, mailAccountDefault }) =>
      `${describeLimit(instanceLimit)}, ${describeLimit(mailAccountDefault)} each`,
    content: ({ answers, errors, change }) => (
      <>
        <LimitField
          label="All mail together"
          description="Mail that would go over a limit is refused. Nothing is deleted."
          switchLabel="Unlimited"
          placeholder="No limit"
          readOnly={false}
          value={answers.instanceLimit}
          error={errors.instanceLimit}
          onChange={(limit) => change("instanceLimit", limit)}
        />
        <LimitField
          label="Each mail account"
          description="Unless you give an account a limit of its own."
          switchLabel="Unlimited"
          placeholder="No limit"
          readOnly={false}
          value={answers.mailAccountDefault}
          error={errors.mailAccountDefault}
          onChange={(limit) => change("mailAccountDefault", limit)}
        />
      </>
    ),
  },
  {
    label: "Domain",
    icon: "globe",
    title: "Add your domain",
    note: "What comes after the @ in your mail addresses. This is the last step you can go back from.",
    fields: ["domain"],
    summary: ({ domain }) => domain.trim(),
    content: ({ answers, errors, change, busy }) => (
      <TextField
        label="Domain"
        inputMode="url"
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        placeholder="example.com"
        readOnly={busy}
        value={answers.domain}
        error={errors.domain}
        onChange={(domain) => change("domain", domain)}
      />
    ),
  },
];

/** Every step of setup by name. The last two follow once the answers have set Haku up. */
export const stepLabels: readonly string[] = [...steps.map(({ label }) => label), "DNS", "Ready"];

/** The first step with a mistake in one of its fields, or -1. */
export const stepWithMistake = (errors: FieldErrors) =>
  steps.findIndex(({ fields }) => fields.some((name) => errors[name] !== undefined));

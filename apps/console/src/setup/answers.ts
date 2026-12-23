/** The answers setup collects step by step, their rules, and what the management API is sent. */
import { setupAnswers } from "@haku/contract/setup";
import type { RequestIssue } from "@haku/sdk/errors";
import type { SetupAnswers } from "@haku/sdk/management";
import { Schema } from "effect";

import { domainNameMistake, isDomainName } from "../domain-name";
import { type Limit, bytesOfLimit, limitMistake } from "../gigabytes";
import { isOrganizationName, organizationNameMistake } from "../organization-name";
import { isUserEmail, userEmailMistake } from "../user-email";

/** What has been typed so far. */
export type Answers = {
  readonly name: string;
  readonly email: string;
  /** Unset until it is edited: until then the Organization is named after the Administrator. */
  readonly organization: string | undefined;
  readonly instanceLimit: Limit;
  readonly mailAccountDefault: Limit;
  readonly domain: string;
};

/** One of the answers, which has a field of its own. */
export type FieldName = keyof Answers;

/** What is wrong with each field that has a mistake in it. */
export type FieldErrors = { readonly [Name in FieldName]?: string | undefined };

/** Nothing typed, and the storage limits Haku suggests. */
export const noAnswers: Answers = {
  name: "",
  email: "",
  organization: undefined,
  instanceLimit: { none: true, gigabytes: "" },
  mailAccountDefault: { none: false, gigabytes: "10" },
  domain: "",
};

/** The Organization's name: the one typed, or a suggestion once the Administrator has a name. */
export function organizationNameOf({ organization, name }: Answers) {
  return organization ?? (name.trim() === "" ? "" : `${name.trim()}'s organization`);
}

/** A limit in bytes, or `null` for none. One that Haku does not take becomes `""`. */
const bytesOf = (limit: Limit) => {
  const bytes = bytesOfLimit(limit, null);
  return bytes === undefined ? "" : bytes;
};

/** What the management API is sent for the answers as typed. */
export const toSetupAnswers = (answers: Answers): SetupAnswers => ({
  administrator: { name: answers.name.trim(), email: answers.email.trim() },
  organizationName: organizationNameOf(answers).trim(),
  instanceLimitBytes: bytesOf(answers.instanceLimit),
  mailAccountDefaultBytes: bytesOf(answers.mailAccountDefault),
  domain: answers.domain.trim(),
});

const { administrator, instanceLimitBytes } = setupAnswers.fields;
const isLimit = Schema.is(instanceLimitBytes);

/** Each field's place in the request, whether the API would take it, and what to do if not. */
const rules: {
  readonly [Name in FieldName]: {
    readonly path: string;
    readonly accepts: (answers: SetupAnswers) => boolean;
    readonly mistake: (answers: Answers) => string;
  };
} = {
  name: {
    path: "administrator.name",
    accepts: (answers) => Schema.is(administrator.fields.name)(answers.administrator.name),
    mistake: () => "Enter your name, in up to 200 characters.",
  },
  email: {
    path: "administrator.email",
    accepts: (answers) => isUserEmail(answers.administrator.email),
    mistake: () => userEmailMistake,
  },
  organization: {
    path: "organizationName",
    accepts: (answers) => isOrganizationName(answers.organizationName),
    mistake: () => organizationNameMistake,
  },
  instanceLimit: {
    path: "instanceLimitBytes",
    accepts: (answers) => isLimit(answers.instanceLimitBytes),
    mistake: ({ instanceLimit }) => limitMistake(instanceLimit, "Unlimited"),
  },
  mailAccountDefault: {
    path: "mailAccountDefaultBytes",
    accepts: (answers) => isLimit(answers.mailAccountDefaultBytes),
    mistake: ({ mailAccountDefault }) => limitMistake(mailAccountDefault, "Unlimited"),
  },
  domain: {
    path: "domain",
    accepts: (answers) => isDomainName(answers.domain),
    mistake: () => domainNameMistake,
  },
};

/** The mistakes in the given fields that can be told without asking the server. */
export function mistakesIn(answers: Answers, names: readonly FieldName[]): FieldErrors {
  const sent = toSetupAnswers(answers);
  return Object.fromEntries(
    names
      .filter((name) => !rules[name].accepts(sent))
      .map((name) => [name, rules[name].mistake(answers)]),
  );
}

/** The fields that a refusal of the answers by the API is about. */
export function refusedFields(answers: Answers, issues: readonly RequestIssue[]): FieldErrors {
  const paths = new Set(issues.map(({ path }) => path.slice(1).join(".")));
  return Object.fromEntries(
    Object.entries(rules)
      .filter(([, { path }]) => paths.has(path))
      .map(([name, { mistake }]) => [name, mistake(answers)]),
  );
}

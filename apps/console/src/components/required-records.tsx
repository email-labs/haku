/** A Domain's Required Records to publish, with their latest Record Checks. */
import { ConflictError, InstanceIsDeletingError } from "@haku/sdk/errors";
import type { Domain, RequiredRecord } from "@haku/sdk/management";
import { Alert, AlertDescription, AlertTitle } from "@haku/ui/components/alert";
import { CopyField } from "@haku/ui/components/copy-field";
import type { StatusState } from "@haku/ui/components/status-glyph";
import { StatusMark } from "@haku/ui/components/status-mark";
import { Text } from "@haku/ui/components/text";
import { useId } from "react";

import { mailHostnameOf } from "../mail-hostname";
import type { useRecordChecks } from "../queries";
import { WhatToTry } from "./what-to-try";

type Purpose = RequiredRecord["purpose"];
type Result = NonNullable<RequiredRecord["check"]>["result"];

const purposes: { readonly [Name in Purpose]: string } = {
  ownership: "Proves that the domain is yours.",
  mx: "Brings its mail here. Use any priority.",
  dkim: "Lets others verify the mail that the domain sends.",
};

const results: { readonly [Name in Result]: string } = {
  passes: "Passes",
  missing: "Missing",
  mismatched: "Does not match",
  unknown: "Lookup failed",
};

/** A failing MX record only warns: mail may well move to this server later. */
function stateOf({ purpose, check }: RequiredRecord): StatusState {
  if (check === null) {
    return "neutral";
  }
  if (check.result === "passes") {
    return "success";
  }
  return purpose === "mx" || check.result === "unknown" ? "warning" : "error";
}

const resultOf = ({ check }: RequiredRecord) =>
  check === null ? "Not checked yet" : results[check.result];

/** What the latest Record Checks mean for the Domain. */
function outcomeOf({ name, status, requiredRecords }: Domain): [state: StatusState, text: string] {
  if (status === "pending") {
    return [
      "warning",
      `${name} is not verified yet. Publish its records, then check them. A change in DNS can take a while to show.`,
    ];
  }
  const failing = requiredRecords.filter(({ check }) => check?.result !== "passes");
  if (failing.length === 0) {
    return ["success", `${name} is verified, and all its records pass.`];
  }
  return [
    "warning",
    failing.some(({ purpose }) => purpose === "mx")
      ? `${name} is verified. Its mail reaches this server once the MX record passes, which can wait until you move your mail.`
      : `${name} is verified, but not all its records pass.`,
  ];
}

/**
 * Lists what to publish and what `checks`, which the page has a button for, last found. Earlier
 * results stay while the checks run, and when they cannot.
 */
export function RequiredRecords({
  domain,
  checks,
}: {
  readonly domain: Domain;
  readonly checks: ReturnType<typeof useRecordChecks>;
}) {
  const { requiredRecords } = domain;
  const hostname = mailHostnameOf(domain);
  const [state, outcome] = outcomeOf(domain);
  return (
    <div className="flex flex-col gap-4">
      {hostname !== undefined && (
        <Text variant="muted" size="xs">
          <Text variant="code">{hostname}</Text> must point to this server. It is the name set as{" "}
          <Text variant="code">HAKU_EDGE_HOSTNAME</Text>.
        </Text>
      )}
      <ul aria-label="Required records" className="@container flex flex-col border lit-edge">
        {requiredRecords.map((record) => (
          <RecordItem
            key={`${record.type} ${record.name}`}
            record={record}
            checking={checks.isPending}
          />
        ))}
      </ul>
      {/* Announced when it changes, with each result, which the list shows. */}
      <output className="wrap-anywhere">
        {checks.isPending ? (
          <StatusMark state="loading">Checking the records of {domain.name}</StatusMark>
        ) : (
          <StatusMark state={state} className="items-start">
            <span>
              {outcome}
              <span className="sr-only">
                {requiredRecords.map(
                  (record) => ` ${record.type} record ${record.name}: ${resultOf(record)}.`,
                )}
              </span>
            </span>
          </StatusMark>
        )}
      </output>
      {checks.isError && <ChecksFailed error={checks.error} />}
    </div>
  );
}

function RecordItem({
  record,
  checking,
}: {
  readonly record: RequiredRecord;
  readonly checking: boolean;
}) {
  const id = useId();
  const { type, name, expectedValue, purpose, check } = record;
  return (
    <li aria-labelledby={id} className="flex flex-col gap-3 border-b p-3 last:border-b-0">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="flex flex-col gap-0.5">
          <Text variant="title" size="xs" id={id}>
            {type} record
          </Text>
          <Text variant="caption">{purposes[purpose]}</Text>
        </div>
        <div className="flex flex-col gap-0.5">
          {checking && check === null ? (
            <StatusMark state="loading">Checking</StatusMark>
          ) : (
            <StatusMark state={stateOf(record)}>{resultOf(record)}</StatusMark>
          )}
          {check !== null && (
            <Text variant="caption" numeric render={<time dateTime={check.checkedAt} />}>
              {new Date(check.checkedAt).toLocaleString(undefined, {
                dateStyle: "medium",
                timeStyle: "medium",
              })}
            </Text>
          )}
        </div>
      </div>
      <div className="flex flex-col gap-3 @md:flex-row">
        <CopyField label="Name" value={name} className="flex-1" />
        <CopyField label="Value" value={expectedValue} className="flex-1" />
      </div>
      {check?.result === "mismatched" && (
        <Text variant="caption" className="break-words">
          Found instead:{" "}
          <Text variant="caption" tone="foreground">
            {check.foundValue}
          </Text>
        </Text>
      )}
    </li>
  );
}

function reasonOf(error: Error) {
  if (error instanceof InstanceIsDeletingError) {
    return "This domain and those linked to it are being deleted. Finish deleting them in Settings.";
  }
  return error instanceof ConflictError ? (
    "This domain is already in use on this server."
  ) : (
    <WhatToTry />
  );
}

/** Says why the checks themselves did not run. */
function ChecksFailed({ error }: { readonly error: Error }) {
  return (
    <Alert variant="destructive">
      <AlertTitle>The records could not be checked</AlertTitle>
      <AlertDescription>{reasonOf(error)}</AlertDescription>
    </Alert>
  );
}

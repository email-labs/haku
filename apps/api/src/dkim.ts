/**
 * Manages a domain's DKIM selectors through Compute: stage, activate, discard, revoke, mark-removed,
 * switch mode and status. Each command prints the domain's state after the change as JSON.
 *
 * Usage: haku dkim <action> --instance <id> --domain <domain> [--selector <name>]
 *        [--force] [--mode provider|haku]
 */

import { parseArgs } from "node:util";
import { InstanceId } from "@haku/id";
import { Data, Effect, Schema } from "effect";
import { FetchHttpClient } from "effect/http";

import { askCompute, type ComputeConfig, type ComputeRefused } from "./compute";
import { controlPlaneConfig, domainName } from "./config";

class InvalidArguments extends Data.TaggedError("InvalidArguments")<{
  message: string;
}> {}

class DkimRequestRefused extends Data.TaggedError("DkimRequestRefused")<{
  message: string;
  cause: ComputeRefused;
}> {}

/** The control-plane actions, with the action names Compute's contract uses. */
const actions = {
  status: "status",
  stage: "stage",
  activate: "activate",
  discard: "discard",
  revoke: "revoke",
  "mark-removed": "mark_removed",
  mode: "set_mode",
} as const;

type Action = keyof typeof actions;

/** Actions that name the selector they change. */
const selectorActions: ReadonlySet<Action> = new Set([
  "activate",
  "discard",
  "revoke",
  "mark-removed",
]);

const modes = { provider: "provider_managed", haku: "haku_managed" } as const;

type Mode = keyof typeof modes;

const DkimSelector = Schema.Struct({
  name: Schema.String,
  state: Schema.String,
  dns_name: Schema.String,
  txt_value: Schema.String,
  private_key_present: Schema.Boolean,
  disposition: Schema.NullOr(Schema.String),
  remove_dns_after: Schema.NullOr(Schema.Number),
});

/** The domain's state after a change, as Compute returns it. */
const DkimDomain = Schema.Struct({
  domain: Schema.String,
  mode: Schema.String,
  key_encryption_key: Schema.String,
  selectors: Schema.Array(DkimSelector),
});

/** Parses the command line, or fails with the reason it cannot be run. */
const parseCommand = Effect.fn("parseCommand")(function* (args: ReadonlyArray<string>) {
  const parsed = yield* Effect.try({
    try: () =>
      parseArgs({
        args: [...args],
        allowPositionals: true,
        strict: true,
        options: {
          instance: { type: "string" },
          domain: { type: "string" },
          selector: { type: "string" },
          mode: { type: "string" },
          force: { type: "boolean", default: false },
        },
      }),
    catch: () => new InvalidArguments({ message: "Unknown or malformed option" }),
  });
  const [action] = parsed.positionals;
  if (!isAction(action)) {
    return yield* new InvalidArguments({
      message:
        "The action must be one of status, stage, activate, discard, revoke, mark-removed or mode",
    });
  }
  const { instance, domain, selector, mode, force } = parsed.values;
  if (instance === undefined || domain === undefined) {
    return yield* new InvalidArguments({ message: "--instance and --domain are required" });
  }
  if (selectorActions.has(action) && selector === undefined) {
    return yield* new InvalidArguments({ message: `${action} needs --selector` });
  }
  const chosenMode = isMode(mode) ? modes[mode] : undefined;
  if (action === "mode" && chosenMode === undefined) {
    return yield* new InvalidArguments({ message: "mode needs --mode provider or --mode haku" });
  }
  const validInstance = yield* Schema.decodeUnknownEffect(InstanceId.schema)(instance).pipe(
    Effect.mapError(() => new InvalidArguments({ message: "--instance must be an Instance ID" })),
  );
  const validDomain = yield* Schema.decodeUnknownEffect(domainName)(domain.toLowerCase()).pipe(
    Effect.mapError(() => new InvalidArguments({ message: "--domain must be a domain name" })),
  );
  return {
    action: actions[action],
    instance_id: validInstance,
    domain: validDomain,
    ...(selector === undefined ? {} : { selector }),
    ...(action === "mark-removed" ? { force } : {}),
    ...(action === "mode" && chosenMode !== undefined ? { mode: chosenMode } : {}),
  };
});

function isAction(value: string | undefined): value is Action {
  return value !== undefined && Object.hasOwn(actions, value);
}

function isMode(value: string | undefined): value is Mode {
  return value !== undefined && Object.hasOwn(modes, value);
}

/** Explains a refusal with the reason Compute named, or with the start of its answer. */
const refused = (refusal: ComputeRefused) => {
  const { reason, answer, status } = refusal;
  const [named, detail] =
    reason === undefined ? ["unreadable", answer.slice(0, 200)] : [reason, ""];
  return new DkimRequestRefused({
    message: `Compute refused the DKIM request: ${named} ${detail} (HTTP ${status})`,
    cause: refusal,
  });
};

const sendCommand = (
  config: ComputeConfig,
  body: Effect.Success<ReturnType<typeof parseCommand>>,
) =>
  askCompute(config, { path: "/internal/dkim", body }, DkimDomain).pipe(
    Effect.catchTag("ComputeRefused", (refusal) => Effect.fail(refused(refusal))),
  );

/**
 * The `haku dkim` Server Command, which reads or changes a Domain's DKIM selectors through Compute
 * and prints them as JSON. Shell access to the container authorizes it.
 */
export const dkimCommand = (argv: readonly string[]) =>
  Effect.gen(function* () {
    const body = yield* parseCommand(argv);
    const config = yield* controlPlaneConfig;
    const domain = yield* sendCommand(config, body);
    process.stdout.write(`${JSON.stringify(domain, null, 2)}\n`);
  }).pipe(Effect.provide(FetchHttpClient.layer));

/** Sets up a fresh install from the terminal, asking for what its options leave out. */

import { parseArgs } from "node:util";
import { setupAnswers } from "@haku/contract/setup";
import { Data, Effect, Layer, Option, Schema } from "effect";
import { SecureRandom } from "effect/crypto";
import { FetchHttpClient } from "effect/http";

import { authLayer } from "./auth";
import { authSecretSetting, consoleOrigin, controlPlaneConfig, registryUrl } from "./config";
import { registryLayer } from "./database";
import { domainsLayer } from "./domains";
import { requireSetupOpen, setUp } from "./setup";
import { printSignInLink } from "./sign-in-link-command";
import { askLimit, parseLimit, processTerminal, type Terminal } from "./storage-quota-setup";

class InvalidSetupAnswer extends Data.TaggedError("InvalidSetupAnswer")<{ message: string }> {}

/** Setup could not finish, and wrote nothing. */
class SetupFailed extends Data.TaggedError("SetupFailed")<{ message: string; cause: unknown }> {}

const options = {
  name: { type: "string" },
  email: { type: "string" },
  organization: { type: "string" },
  limit: { type: "string" },
  "mail-account-default": { type: "string" },
  domain: { type: "string" },
} as const;

type OptionName = keyof typeof options;

/** Raw option values, as typed. */
export type SetupFlags = { readonly [Name in OptionName]?: string | undefined };

const parseFlags = (args: readonly string[]) =>
  Effect.try({
    try: (): SetupFlags => parseArgs({ args: [...args], options }).values,
    catch: () => new InvalidSetupAnswer({ message: "Unknown or malformed option" }),
  });

/** An answer that is text, with what a valid one looks like. */
type TextQuestion = {
  readonly option: OptionName;
  readonly question: string;
  readonly expected: string;
  readonly schema: Schema.Codec<string>;
  readonly suggestion?: string;
};

const textAnswer = Effect.fn("setupTextAnswer")(function* (
  { flags, terminal }: { readonly flags: SetupFlags; readonly terminal: Terminal },
  { option, question, expected, schema, suggestion }: TextQuestion,
) {
  const parse = (value: string) =>
    Schema.decodeUnknownEffect(schema)(value.trim()).pipe(
      Effect.mapError(() => new InvalidSetupAnswer({ message: `--${option} must be ${expected}` })),
    );
  const given = flags[option];
  if (given !== undefined) {
    return yield* parse(given);
  }
  const prompt = `${question}${suggestion === undefined ? "" : ` [${suggestion}]`}: `;
  let answer = yield* terminal.ask(prompt);
  while (true) {
    const parsed = yield* Effect.result(parse(answer.trim() || (suggestion ?? "")));
    if (parsed._tag === "Success") {
      return parsed.success;
    }
    answer = yield* terminal.ask(`Expected ${expected}.\n${prompt}`);
  }
});

/** The limits suggested at setup, as the console suggests them. */
const suggestedLimit = { bytes: null, text: "unlimited" };
const suggestedMailAccountDefault = { bytes: 10n * 1000n ** 3n, text: "10 GB" };

/** Reads setup's answers from its options, or asks a person for the ones left out. */
export const resolveSetupAnswers = Effect.fn("resolveSetupAnswers")(function* (input: {
  readonly flags: SetupFlags;
  readonly terminal: Terminal;
}) {
  const { flags, terminal } = input;
  const missing = Object.keys(options).filter((name) => !Object.hasOwn(flags, name));
  if (missing.length > 0 && !terminal.interactive) {
    return yield* new InvalidSetupAnswer({
      message: `Nobody is there to be asked: give ${missing.map((name) => `--${name}`).join(", ")}`,
    });
  }
  const { administrator, organizationName, domain } = setupAnswers.fields;
  const name = yield* textAnswer(input, {
    option: "name",
    question: "Your name",
    expected: "a name of up to 200 characters",
    schema: administrator.fields.name,
  });
  const email = yield* textAnswer(input, {
    option: "email",
    question: "Your email address",
    expected:
      "an email address such as ada@example.com, with only unaccented letters, digits and . _ ' + - before the @",
    schema: administrator.fields.email,
  });
  const organization = yield* textAnswer(input, {
    option: "organization",
    question: "Organization name",
    expected: "a name of up to 200 characters",
    schema: organizationName,
    suggestion: name,
  });
  const instanceLimit = yield* flags.limit === undefined
    ? askLimit(terminal, "Instance storage limit", suggestedLimit)
    : parseLimit(flags.limit, "--limit");
  const mailAccountDefault = yield* flags["mail-account-default"] === undefined
    ? askLimit(terminal, "Mail Account default storage limit", suggestedMailAccountDefault)
    : parseLimit(flags["mail-account-default"], "--mail-account-default");
  return {
    administrator: { name, email },
    organizationName: organization,
    instanceLimitBytes: instanceLimit?.toString() ?? null,
    mailAccountDefaultBytes: mailAccountDefault?.toString() ?? null,
    domain: yield* textAnswer(input, {
      option: "domain",
      question: "Your domain, such as example.com",
      expected: "a domain name",
      schema: domain,
    }),
  };
});

/** Reports a failure without its own message, which can carry a query and its parameters. */
const setupFailed = (cause: unknown) =>
  Effect.fail(new SetupFailed({ message: "Could not write to the Platform Registry", cause }));

/** Setup is done, but its Administrator needs another way to get a Sign-in Link. */
const setUpWithoutLink = (cause: unknown) =>
  Effect.fail(
    new SetupFailed({
      message: "Haku is set up, but no Sign-in Link was issued. Run: haku sign-in-link <email>",
      cause,
    }),
  );

/** The `haku setup` Server Command, which ends with a Sign-in Link for the Administrator. Shell access to the container authorizes it. */
export const setupCommand = (argv: readonly string[]) =>
  Effect.gen(function* () {
    const flags = yield* parseFlags(argv);
    const url = yield* registryUrl;
    const compute = yield* controlPlaneConfig;
    const publicUrl = yield* consoleOrigin;
    const auth = authLayer({
      registryUrl: url,
      secret: yield* authSecretSetting,
      publicUrl: Option.some(publicUrl),
      github: Option.none(),
    }).pipe(Layer.provide(FetchHttpClient.layer));
    yield* Effect.gen(function* () {
      // Checked before asking, so nobody answers every question for nothing.
      yield* requireSetupOpen();
      const answers = yield* resolveSetupAnswers({ flags, terminal: processTerminal });
      yield* setUp(answers, "shell");
      yield* printSignInLink(answers.administrator.email, publicUrl).pipe(
        Effect.catchTags({
          AuthFailed: setUpWithoutLink,
          EffectDrizzleQueryError: setUpWithoutLink,
          UnknownUser: setUpWithoutLink,
        }),
      );
    }).pipe(
      Effect.catchTags({
        Conflict: (cause) =>
          Effect.fail(new SetupFailed({ message: cause.detail ?? cause.title, cause })),
        AuthFailed: setupFailed,
        DomainOperationFailed: setupFailed,
        EffectDrizzleQueryError: setupFailed,
        SqlError: setupFailed,
        SchemaError: setupFailed,
      }),
      Effect.provide(
        domainsLayer(compute).pipe(
          Layer.provideMerge(
            Layer.mergeAll(
              registryLayer(url),
              auth,
              FetchHttpClient.layer,
              SecureRandom.layerWebCrypto,
            ),
          ),
        ),
      ),
    );
  });

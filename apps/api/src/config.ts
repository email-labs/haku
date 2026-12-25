/** Validated deployment settings for the control-plane commands. */

import { domainNamePattern, mailAccountAddress } from "@haku/contract/mail-accounts";
import { InstanceId } from "@haku/id";
import { Config, Data, Effect, Option, Redacted, Schema } from "effect";

import type { SmtpServer } from "./mailer";

class InvalidSetting extends Data.TaggedError("InvalidSetting")<{
  message: string;
  cause: unknown;
}> {}

const invalid = (name: string, cause?: unknown) =>
  new InvalidSetting({ message: `Missing or invalid setting ${name}`, cause });

const optional = <A>(name: string, schema: Schema.ConstraintCodec<A, unknown>) =>
  Config.schema(schema, name).pipe(
    Config.option,
    Effect.mapError((cause) => invalid(name, cause)),
  );

const setting = <A>(name: string, schema: Schema.ConstraintCodec<A, unknown>) =>
  Config.schema(schema, name).pipe(Effect.mapError((cause) => invalid(name, cause)));

/** The registry connection URL, including any credentials. */
export const registryUrl = setting(
  "HAKU_REGISTRY_URL",
  Schema.Redacted(
    Schema.String.check(
      Schema.makeFilter((value) => {
        const url = URL.parse(value);
        return (
          !!url?.hostname && ["postgres:", "postgresql:"].includes(url.protocol) && url.port !== "0"
        );
      }),
    ),
  ),
);

/** A domain name in its ASCII form, so an internationalized label is written as `xn--`. */
export const domainName = Schema.String.check(
  Schema.isMaxLength(253),
  Schema.isPattern(new RegExp(`^${domainNamePattern}(?![\\s\\S])`)),
);

const origin = Schema.URLFromString.check(
  Schema.makeFilter(
    (url) =>
      (url.protocol === "http:" || url.protocol === "https:") &&
      !url.username &&
      !url.password &&
      url.pathname === "/" &&
      !url.search &&
      !url.hash &&
      url.port !== "0",
  ),
);

/** The private origin of Compute, which the control-plane commands call. */
export const computeUrlSetting = setting("HAKU_COMPUTE_URL", origin);

const secret = Schema.Redacted(Schema.String.check(Schema.isPattern(/^[a-fA-F0-9]{64}(?![\s\S])/)));

/** The token Compute accepts for control-plane operations. */
export const controlPlaneSecretSetting = setting("HAKU_CONTROL_PLANE_SECRET", secret);

/** Default timeout in seconds for a single Compute internal API call. */
export const DEFAULT_COMPUTE_TIMEOUT_SECONDS = 30;

/** Whole-call timeout for Compute's internal API, so stalled responses end cleanly. */
const computeTimeoutSeconds = Config.schema(
  Schema.NumberFromString.check(Schema.isInt(), Schema.isBetween({ minimum: 1, maximum: 300 })),
  "HAKU_COMPUTE_TIMEOUT_SECONDS",
).pipe(
  Config.withDefault(DEFAULT_COMPUTE_TIMEOUT_SECONDS),
  Effect.mapError((cause) => invalid("HAKU_COMPUTE_TIMEOUT_SECONDS", cause)),
);

/** Compute settings shared by deployment commands. */
export const controlPlaneConfig = Effect.all({
  computeUrl: computeUrlSetting,
  secret: controlPlaneSecretSetting,
  timeoutSeconds: computeTimeoutSeconds,
});

/** The key that signs Users' sessions. */
export const authSecretSetting = setting("HAKU_AUTH_SECRET", secret);

/** The origin browsers use. Without it, each request's own origin counts. */
export const publicUrlSetting = optional("HAKU_PUBLIC_URL", origin);

/** Age in seconds after which the sending command warns about the catalog. */
export const sendingStaleSeconds = Config.schema(
  Schema.NumberFromString.check(Schema.isInt(), Schema.isGreaterThan(0)),
  "HAKU_SENDING_STALE_SECONDS",
).pipe(
  Config.withDefault(120),
  Effect.mapError((cause) => invalid("HAKU_SENDING_STALE_SECONDS", cause)),
);

/** The settings of `sending test`, decoded before it reads the registry. */
export const testSendConfig = Effect.all({
  compute: controlPlaneConfig,
  staleSeconds: sendingStaleSeconds,
});

/** All seed inputs, decoded before the registry transaction starts. */
export const seedConfig = Effect.all({
  instanceId: setting("HAKU_SEED_INSTANCE_ID", InstanceId.schema),
  address: setting("HAKU_SEED_MAIL_ADDRESS", mailAccountAddress),
  password: setting(
    "HAKU_SEED_MAIL_PASSWORD",
    Schema.Redacted(
      Schema.String.check(
        Schema.isMinLength(1),
        Schema.makeFilter((password) => new TextEncoder().encode(password).length <= 1024),
      ),
    ),
  ),
}).pipe(
  Effect.flatMap((seed) => Effect.map(controlPlaneConfig, (compute) => ({ ...seed, ...compute }))),
);

/** Listener and published port can differ when Compose forwards the console. */
const apiBind = Config.schema(
  Schema.String.check(
    Schema.isPattern(/^http:\/\/(?:\[[^\]]+\]|[^/:?#@\s]+):[0-9]+\/?$/),
    Schema.makeFilter((value) => URL.canParse(value) && new URL(value).port !== "0"),
  ),
  "HAKU_API_BIND",
).pipe(
  Config.withDefault("http://127.0.0.1:8090"),
  Effect.map((value) => new URL(value)),
  Effect.mapError((cause) => invalid("HAKU_API_BIND", cause)),
);

/** The port browsers reach the console on, which names it when there is no public URL. */
const consolePort = (bind: URL) =>
  Config.schema(
    Schema.NumberFromString.check(Schema.isInt(), Schema.isBetween({ minimum: 1, maximum: 65535 })),
    "HAKU_CONSOLE_PORT",
  ).pipe(
    Config.withDefault(Number(bind.port || 80)),
    Effect.mapError((cause) => invalid("HAKU_CONSOLE_PORT", cause)),
  );

/** The console's origin in links, which never take it from a request: its sender chooses that. */
export const consoleOrigin = Effect.gen(function* () {
  const publicUrl = yield* publicUrlSetting;
  return publicUrl._tag === "Some"
    ? publicUrl.value
    : new URL(`http://localhost:${yield* consolePort(yield* apiBind)}`);
});

const credential = Schema.NonEmptyString.check(Schema.isTrimmed(), Schema.isPattern(/^\S+$/));
const sender = Schema.String.check(
  Schema.isPattern(/^(?:[^<>\r\n]+ <[^<>\s@]+@[^<>\s@]+>|[^<>\s@]+@[^<>\s@]+)$/),
);

/** Splits a valid sender. Quotes around the name, which only email headers need, are dropped. */
function parseSender(value: string) {
  const [name, address] = value.endsWith(">") ? value.slice(0, -1).split(" <") : ["", value];
  return { name: name?.replace(/^"(.*)"$/, "$1") ?? "", address: address ?? "" };
}

const decodePercent = Option.liftThrowable(decodeURIComponent);

/**
 * Reads the SMTP server from its URL. A path or an option is refused instead of ignored, because
 * some mail libraries read options there that turn TLS off.
 */
function parseSmtpUrl(value: string): Option.Option<SmtpServer> {
  const url = URL.parse(value);
  const user = decodePercent(url?.username ?? "");
  const password = decodePercent(url?.password ?? "");
  if (
    !url?.hostname ||
    !["smtp:", "smtps:"].includes(url.protocol) ||
    url.port === "0" ||
    !["", "/"].includes(url.pathname) ||
    url.search ||
    url.hash ||
    Option.isNone(user) ||
    Option.isNone(password) ||
    (user.value === "") !== (password.value === "")
  ) {
    return Option.none();
  }
  const implicitTls = url.protocol === "smtps:";
  return Option.some({
    host: url.hostname.replace(/^\[|\]$/g, ""),
    port: Number(url.port || (implicitTls ? 465 : 587)),
    implicitTls,
    credentials:
      user.value === ""
        ? Option.none()
        : Option.some({ user: user.value, password: Redacted.make(password.value) }),
  });
}

/** Validate optional integrations together so neither can start half configured. */
export const consoleSettings = Effect.gen(function* () {
  const bind = yield* apiBind;
  const smtpUrl = yield* optional("HAKU_SMTP_URL", Schema.Redacted(Schema.String));
  const server = Option.flatMap(smtpUrl, (url) => parseSmtpUrl(Redacted.value(url)));
  if (Option.isSome(smtpUrl) && Option.isNone(server)) return yield* invalid("HAKU_SMTP_URL");
  const from = Option.map(yield* optional("HAKU_SMTP_FROM", sender), parseSender);
  if (server._tag !== from._tag)
    return yield* invalid(server._tag === "None" ? "HAKU_SMTP_URL" : "HAKU_SMTP_FROM");
  const email = Option.all({ server, from });
  const clientId = yield* optional("HAKU_GITHUB_CLIENT_ID", credential);
  const clientSecret = yield* optional("HAKU_GITHUB_CLIENT_SECRET", Schema.Redacted(credential));
  if (clientId._tag !== clientSecret._tag)
    return yield* invalid(
      clientId._tag === "None" ? "HAKU_GITHUB_CLIENT_ID" : "HAKU_GITHUB_CLIENT_SECRET",
    );
  // Neither is needed here, but a wrong one stops the start instead of misleading an Administrator:
  // the port when a public URL takes its place, and the hostname that Edge and Compute share.
  yield* consolePort(bind);
  yield* setting("HAKU_EDGE_HOSTNAME", domainName);
  return {
    bind,
    origin: yield* consoleOrigin,
    email,
    github: Option.all({ clientId, clientSecret }),
  };
});

/** Token of the billing integration, which alone may set a billing-managed Instance limit. */
export const billingSecretSetting = optional("HAKU_BILLING_SECRET", secret);

const optionalText = (name: string) =>
  Config.schema(Schema.String, name).pipe(
    Config.option,
    Effect.map((value) =>
      value._tag === "Some" && value.value.trim() !== "" ? value.value : undefined,
    ),
    Effect.mapError((cause) => invalid(name, cause)),
  );

/**
 * The seed's Storage Quota limits from the environment, for deployments that cannot pass flags.
 * An empty value is unset, so Compose can pass the variables through.
 */
export const seedStorageSettings = Effect.all({
  limit: optionalText("HAKU_SEED_STORAGE_LIMIT"),
  mailAccountDefault: optionalText("HAKU_SEED_MAIL_ACCOUNT_STORAGE_DEFAULT"),
});

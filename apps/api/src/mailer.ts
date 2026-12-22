/** Sends Transactional Email through the SMTP server the deployment configures. */

import { Data, Duration, Effect, Option, Redacted } from "effect";
import { createTransport } from "nodemailer";

/** An SMTP server and how to sign in to it. */
export type SmtpServer = {
  readonly host: string;
  readonly port: number;
  /** Whether the connection starts with TLS. Otherwise STARTTLS turns it on. */
  readonly implicitTls: boolean;
  readonly credentials: Option.Option<{
    readonly user: string;
    readonly password: Redacted.Redacted<string>;
  }>;
};

/** What Transactional Email needs from the deployment's settings. */
export type EmailSettings = {
  readonly server: SmtpServer;
  readonly from: { readonly name: string; readonly address: string };
};

/** A plain text email to one address. */
export type Email = {
  readonly to: string;
  readonly subject: string;
  readonly text: string;
};

/**
 * The SMTP server did not accept an email. Log only `code`, such as `EAUTH`: the cause can hold
 * the server's reply, and in it the address.
 */
export class EmailNotSent extends Data.TaggedError("EmailNotSent")<{
  readonly code: string;
  readonly cause: unknown;
}> {}

/** Sends one email, or fails with `EmailNotSent`. */
export type Mailer = (email: Email) => Effect.Effect<void, EmailNotSent>;

/** How long to wait for each answer of the server. The library's defaults reach ten minutes. */
const answerTimeout = Duration.toMillis(Duration.seconds(15));

const codeOf = (cause: unknown) =>
  cause instanceof Error && "code" in cause && typeof cause.code === "string"
    ? cause.code
    : "UNKNOWN";

/**
 * Makes the mailer for an SMTP server. It never signs in or sends anything without TLS, because a
 * Sign-in Link is as good as a password.
 */
export function smtpMailer({ server, from }: EmailSettings): Mailer {
  const transport = createTransport({
    host: server.host,
    port: server.port,
    secure: server.implicitTls,
    // The library's default goes on in the clear when the server does not offer STARTTLS.
    requireTLS: true,
    ...Option.match(server.credentials, {
      onNone: () => ({}),
      onSome: ({ user, password }) => ({ auth: { user, pass: Redacted.value(password) } }),
    }),
    dnsTimeout: answerTimeout,
    connectionTimeout: answerTimeout,
    greetingTimeout: answerTimeout,
    socketTimeout: answerTimeout,
    disableFileAccess: true,
    disableUrlAccess: true,
  });
  return ({ to, subject, text }) =>
    Effect.tryPromise({
      // An address object is used as it is, where a string is parsed as a list of addresses.
      try: () => transport.sendMail({ from, to: { name: "", address: to }, subject, text }),
      catch: (cause) => new EmailNotSent({ code: codeOf(cause), cause }),
    }).pipe(Effect.asVoid);
}

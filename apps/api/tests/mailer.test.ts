/** Sends Transactional Email to a scripted SMTP server, which shows what a client gives away. */

import { afterEach, expect, test } from "bun:test";
import { createServer, type Server } from "node:net";
import { ConfigProvider, Effect, Option } from "effect";

import { consoleSettings } from "../src/config";
import { smtpMailer } from "../src/mailer";

let server: Server | undefined;
afterEach(() => server?.close());

/** Starts a server without TLS that accepts any sign-in and message, and records its commands. */
async function plainServer() {
  const commands: string[] = [];
  const listening = Promise.withResolvers<number>();
  server = createServer((socket) => {
    socket.on("error", () => {});
    socket.write("220 plain.example.test ESMTP\r\n");
    socket.on("data", (data) => {
      for (const line of data.toString().split("\r\n").filter(Boolean)) {
        const command = line.split(" ")[0]?.toUpperCase() ?? "";
        commands.push(command);
        const replies: Record<string, string> = {
          EHLO: "250-plain.example.test\r\n250 AUTH PLAIN LOGIN",
          STARTTLS: "502 5.5.1 Not implemented",
          AUTH: "235 2.7.0 Authenticated",
          DATA: "354 Send the message",
          QUIT: "221 Closing",
        };
        socket.write(`${replies[command] ?? "250 OK"}\r\n`);
      }
    });
  }).listen(0, "127.0.0.1", () => {
    const address = server?.address();
    listening.resolve(typeof address === "object" ? (address?.port ?? 0) : 0);
  });
  return { port: await listening.promise, commands };
}

/** The mailer `api` builds from these settings. */
const mailerFor = (smtpUrl: string) =>
  Effect.runPromise(
    consoleSettings.pipe(
      Effect.map(({ email }) => smtpMailer(Option.getOrThrow(email))),
      Effect.provideService(
        ConfigProvider.ConfigProvider,
        ConfigProvider.fromUnknown({
          HAKU_EDGE_HOSTNAME: "mx.example.test",
          HAKU_SMTP_URL: smtpUrl,
          HAKU_SMTP_FROM: "Haku <haku@example.test>",
        }),
      ),
    ),
  );

for (const credentials of ["user:p%40ss@", ""]) {
  test(`sends nothing to a server without TLS, ${credentials ? "with" : "without"} a password`, async () => {
    const { port, commands } = await plainServer();
    const send = await mailerFor(`smtp://${credentials}127.0.0.1:${port}`);
    const failure = await Effect.runPromise(
      Effect.flip(send({ to: "ada@example.test", subject: "Subject", text: "A secret link" })),
    );
    expect(failure).toMatchObject({ _tag: "EmailNotSent", code: "ETLS" });
    expect(commands).toContain("STARTTLS");
    for (const disclosing of ["AUTH", "MAIL", "RCPT", "DATA"]) {
      expect(commands).not.toContain(disclosing);
    }
  });
}

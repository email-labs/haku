/** Asks for Sign-in Links by email through the management API, with the emails captured. */

import { afterAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { sql } from "drizzle-orm";
import { Duration, Effect, Option } from "effect";
import { TestClock } from "effect/testing";

import { Registry } from "../src/database";
import { makeRequestLimits } from "../src/emailed-sign-in-links";
import { type Email, EmailNotSent } from "../src/mailer";
import { expectProblem, origin, startManagementApi } from "./management";

const consoleOrigin = new URL("https://console.example.test");
const sent: Email[] = [];
/** Set to have the SMTP server refuse every email. */
let refusal: EmailNotSent | undefined;

const api = await startManagementApi({
  emailedLinks: Option.some({
    origin: consoleOrigin,
    send: (email) =>
      Effect.suspend(() => {
        if (refusal !== undefined) return Effect.fail(refusal);
        sent.push(email);
        return Effect.void;
      }),
  }),
});
afterAll(api.dispose);
beforeEach(() => {
  sent.length = 0;
  refusal = undefined;
});

let clients = 0;
/** A client that has asked for nothing yet. */
const newClient = () => {
  clients += 1;
  return `2001:db8::${clients.toString(16)}`;
};

const askFor = (payload: object, forwardedFor = newClient(), from: string = origin) =>
  api.request(
    { path: "/v1/sign-in-links/requests", payload },
    { origin: from, "x-forwarded-for": forwardedFor },
  );

/** Waits for the emails sent after the answer. */
async function emails(count: number) {
  while (sent.length < count) await Bun.sleep(5);
  return sent;
}

/** The details in the link of an email. */
function linkIn(email: Email | undefined) {
  const url = new URL(/^https?:\S+$/m.exec(email?.text ?? "")?.[0] ?? "");
  return { url, details: new URLSearchParams(url.hash.slice(1)) };
}

const anyone = () => `${crypto.randomUUID()}@example.test`;

describe("asking for a Sign-in Link by email", () => {
  test("answers before it looks the address up, and emails only a User", async () => {
    const user = await api.createUser();
    // While the table is locked nobody can be looked up, so an answer cannot depend on it.
    const answers = await api.runtime.runPromise(
      Registry.use((registry) =>
        registry.transaction((locked) =>
          Effect.gen(function* () {
            yield* locked.execute(sql`LOCK TABLE users IN ACCESS EXCLUSIVE MODE`);
            return yield* Effect.promise(() =>
              Promise.all(
                [anyone(), user.email.toUpperCase()].map(async (email) => {
                  const response = await askFor({ email });
                  const headers = Object.fromEntries(response.headers);
                  delete headers["x-request-id"];
                  return { status: response.status, headers, body: await response.text() };
                }),
              ),
            );
          }),
        ),
      ),
    );
    expect(answers[0]?.status).toBe(202);
    expect(answers[1]).toEqual(answers[0]);

    const [email] = await emails(1);
    expect(email?.to).toBe(user.email);
    await Bun.sleep(100);
    expect(sent).toHaveLength(1);
  });

  test("sends links that work, at the console's own origin and with the return path", async () => {
    const user = await api.createUser();
    await askFor({ email: user.email, returnTo: "/domains?q=a+b&page=2#top" });
    await emails(1);
    await askFor({ email: user.email });
    const [first, second] = (await emails(2)).map(linkIn);
    // Requests reach this API at another origin, which whoever sends one can choose.
    expect(first?.url.origin).toBe(consoleOrigin.origin);
    expect(first?.details.get("returnTo")).toBe("/domains?q=a+b&page=2#top");
    expect(second?.details.has("returnTo")).toBe(false);
    for (const link of [second, first]) {
      const token = link?.details.get("token") ?? "";
      const redemption = { path: "/v1/sign-in-links/redemptions", payload: { token } };
      expect((await api.request(redemption, { origin })).status).toBe(204);
    }
  });

  test("refuses a return path that leads elsewhere, whoever's address it is for", async () => {
    const user = await api.createUser();
    for (const returnTo of [
      "https://evil.test/",
      "//evil.test/",
      "/\\evil.test/",
      "/\t/evil.test/",
      "/.//evil.test/",
      "//haku.invalid/",
      "javascript:alert(1)",
      "domains",
      "",
    ]) {
      const answers = await Promise.all(
        [user.email, anyone()].map(async (email) => {
          const response = await askFor({ email, returnTo });
          return { status: response.status, body: await response.text() };
        }),
      );
      expect([returnTo, answers[0]?.status]).toEqual([returnTo, 400]);
      expect(answers[1]).toEqual(answers[0]);
    }
    await Bun.sleep(100);
    expect(sent).toEqual([]);
  });

  test("is refused from another origin, for a malformed address and while email is off", async () => {
    const { email } = await api.createUser();
    await expectProblem(
      await askFor({ email }, newClient(), "https://evil.test"),
      403,
      "forbidden",
    );
    expect((await askFor({ email: "ada" })).status).toBe(400);
    const without = await startManagementApi();
    try {
      const request = { path: "/v1/sign-in-links/requests", payload: { email } };
      await expectProblem(await without.request(request, { origin }), 404, "not-found");
    } finally {
      await without.dispose();
    }
    expect(sent).toEqual([]);
  });

  test("allows 5 requests for an address, whether or not it has an account", async () => {
    const user = await api.createUser();
    for (const email of [user.email, anyone()]) {
      for (let count = 0; count < 5; count += 1) {
        expect((await askFor({ email: count % 2 ? email.toUpperCase() : email })).status).toBe(202);
      }
      await expectProblem(await askFor({ email }), 429, "too-many-requests");
    }
  });

  test("allows 20 requests from a client, known by the last X-Forwarded-For entry", async () => {
    // A client can send the header itself, and the proxy adds the address it saw at the end.
    const client = newClient();
    const statuses: number[] = [];
    for (let count = 0; count < 21; count += 1) {
      statuses.push((await askFor({ email: anyone() }, `203.0.113.${count}, ${client}`)).status);
    }
    expect(statuses).toEqual([...Array.from({ length: 20 }, () => 202), 429]);

    // Refused there, the client does not use up the limit of an address.
    const email = anyone();
    for (let count = 0; count < 5; count += 1) {
      expect((await askFor({ email }, client)).status).toBe(429);
    }
    expect((await askFor({ email })).status).toBe(202);

    // Without a usable entry, requests share one limit instead of having none.
    const shared: number[] = [];
    for (let count = 0; count < 21; count += 1) {
      shared.push((await askFor({ email: anyone() }, count % 2 ? "unknown" : "")).status);
    }
    expect(shared).toEqual([...Array.from({ length: 20 }, () => 202), 429]);
  });

  test("logs a failed send without the address or the link", async () => {
    const user = await api.createUser();
    const lines: string[] = [];
    const log = spyOn(console, "log").mockImplementation((...line: unknown[]) => {
      lines.push(Bun.inspect(line));
    });
    try {
      refusal = new EmailNotSent({
        code: "EENVELOPE",
        cause: new Error(`550 No mailbox ${user.email}`),
      });
      expect((await askFor({ email: user.email })).status).toBe(202);
      while (!lines.some((line) => line.includes("sign_in_link_email_failed"))) await Bun.sleep(5);
    } finally {
      log.mockRestore();
    }
    const output = lines.join("\n");
    expect(output).toContain("EENVELOPE");
    expect(output).not.toContain(user.email);
    expect(output).not.toContain("token=");
  });
});

// Neither an hour nor tens of thousands of clients fit in a test of the API.
describe("the request limits", () => {
  const run = <A>(effect: Effect.Effect<A>) =>
    Effect.runPromise(Effect.provide(effect, TestClock.layer()));

  /** Asks `count` times and returns how many were allowed. */
  const ask = (
    limits: ReturnType<typeof makeRequestLimits>,
    count: number,
    request: (index: number) => { email: string; forwardedFor?: string },
  ) =>
    Effect.map(
      Effect.forEach(Array.from({ length: count }), (_, index) => {
        const { email, forwardedFor } = request(index);
        return limits.allow({ email, forwardedFor });
      }),
      (answers) => answers.filter(Boolean).length,
    );

  test("an address gets 5 requests in an hour, however it is written and whoever asks", () =>
    run(
      Effect.gen(function* () {
        const limits = makeRequestLimits();
        const ada = (index: number) => ({
          email: index % 2 === 0 ? "ada@example.test" : "ADA@Example.test",
          forwardedFor: `192.0.2.${index}`,
        });
        expect(yield* ask(limits, 3, ada)).toBe(3);
        yield* TestClock.adjust(Duration.minutes(30));
        expect(yield* ask(limits, 9, ada)).toBe(2);
        expect(yield* ask(limits, 1, () => ({ email: "eve@example.test" }))).toBe(1);
        // The first 3 are over an hour old, and refused requests did not count.
        yield* TestClock.adjust(Duration.minutes(31));
        expect(yield* ask(limits, 9, ada)).toBe(3);
      }),
    ));

  test("a request refused for its address still counts against its client", () =>
    run(
      Effect.gen(function* () {
        const limits = makeRequestLimits();
        const forwardedFor = "192.0.2.1";
        expect(yield* ask(limits, 20, () => ({ email: "ada@example.test", forwardedFor }))).toBe(5);
        expect(yield* ask(limits, 1, () => ({ email: "eve@example.test", forwardedFor }))).toBe(0);
      }),
    ));

  test("the counters stop growing, and forget the address asked for longest ago", () =>
    run(
      Effect.gen(function* () {
        const limits = makeRequestLimits();
        const ada = () => ({ email: "ada@example.test", forwardedFor: "192.0.2.1" });
        expect(yield* ask(limits, 6, ada)).toBe(5);
        yield* ask(limits, 50_000, (index) => ({
          email: `${index}@example.test`,
          forwardedFor: `2001:db8::${index
            .toString(16)
            .padStart(8, "0")
            .replace(/(.{4})/, "$1:")}`,
        }));
        expect(yield* ask(limits, 1, ada)).toBe(1);
      }),
    ));
});

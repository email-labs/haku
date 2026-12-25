/** Runs the dkim command as an Administrator does, against the stand-in for Compute. */

import { InstanceId } from "@haku/id";
import { afterAll, expect, test } from "bun:test";
import { Schema } from "effect";

import { startCompute } from "./compute";
import { expectFailure, runHaku } from "./haku";

const instance = InstanceId.make();

/** The state Compute returns for a Domain, as its internal API gives it. */
const signingDomain = {
  domain: "signing.example.test",
  mode: "haku_managed",
  key_encryption_key: "ready",
  selectors: [
    {
      name: "mail-2026",
      state: "active",
      dns_name: "mail-2026._domainkey.signing.example.test",
      txt_value: "v=DKIM1; k=rsa; p=AAAA",
      private_key_present: true,
      disposition: null,
      remove_dns_after: null,
    },
  ],
};

/** An answer that sends its first half and then nothing, without ending. */
const stalled = (status: number) =>
  new Response(
    new ReadableStream<Uint8Array>({
      start: (controller) => controller.enqueue(new TextEncoder().encode('{"error":"dns_')),
    }),
    { status },
  );

/** What Compute answers about each Domain. */
const answers: Readonly<Record<string, () => Response>> = {
  "signing.example.test": () => Response.json(signingDomain),
  "missing.example.test": () => Response.json({ error: "dns_missing" }, { status: 409 }),
  "page.example.test": () => new Response(`${"x".repeat(200)}END`, { status: 502 }),
  "garbled.example.test": () =>
    new Response("not compressed", { status: 503, headers: { "content-encoding": "gzip" } }),
  "unexpected.example.test": () => Response.json({ domain: "unexpected.example.test" }),
  "stalled-state.example.test": () => stalled(200),
  "stalled-refusal.example.test": () => stalled(409),
};

const decodeDomain = Schema.decodeUnknownSync(Schema.Struct({ domain: Schema.String }));
const compute = startCompute({
  "/internal/dkim": (body) =>
    answers[decodeDomain(body).domain]?.() ?? new Response(null, { status: 404 }),
});
afterAll(() => compute.stop(true));

const run = (
  [action, ...options]: readonly [string, ...string[]],
  domain: string,
  computeUrl = compute.url.href,
  extraEnv?: Readonly<Record<string, string>>,
) =>
  runHaku(
    ["dkim", action, "--instance", instance, "--domain", domain, ...options],
    computeUrl,
    extraEnv,
  );

// The commands start together, so each shares the machine with the others.
const testLimit = 30_000;

test.concurrent(
  "prints the Domain's state after the change",
  async () => {
    const { code, stdout, stderr } = await run(
      ["activate", "--selector", "mail-2026"],
      "signing.example.test",
    );
    expect(stderr).toBe("");
    expect(code).toBe(0);
    expect(JSON.parse(stdout)).toEqual(signingDomain);
  },
  testLimit,
);

test.concurrent(
  "names the reason Compute refused",
  async () => {
    expectFailure(
      await run(["status"], "missing.example.test"),
      "Compute refused the DKIM request: dns_missing  (HTTP 409)",
    );
  },
  testLimit,
);

test.concurrent(
  "shows the start of a refusal without a reason",
  async () => {
    expectFailure(
      await run(["status"], "page.example.test"),
      `Compute refused the DKIM request: unreadable ${"x".repeat(200)} (HTTP 502)`,
    );
  },
  testLimit,
);

test.concurrent(
  "shows the status of a refusal whose answer cannot be read",
  async () => {
    expectFailure(
      await run(["status"], "garbled.example.test"),
      "Compute refused the DKIM request: unreadable  (HTTP 503)",
    );
  },
  testLimit,
);

test.concurrent(
  "rejects a success with an unexpected answer",
  async () => {
    expectFailure(await run(["status"], "unexpected.example.test"), "Invalid Compute API response");
  },
  testLimit,
);

test.concurrent(
  "says that Compute is unreachable",
  async () => {
    expectFailure(
      await run(["status"], "signing.example.test", "http://127.0.0.1:1"),
      "Could not reach the Compute API",
    );
  },
  testLimit,
);

test.concurrent(
  "ends when Compute stops halfway through an answer",
  async () => {
    const shortTimeout = { HAKU_COMPUTE_TIMEOUT_SECONDS: "1" };
    const [state, refusal] = await Promise.all([
      run(["status"], "stalled-state.example.test", compute.url.href, shortTimeout),
      run(["status"], "stalled-refusal.example.test", compute.url.href, shortTimeout),
    ]);
    expectFailure(state, "Could not reach the Compute API");
    expectFailure(refusal, "Compute refused the DKIM request: unreadable  (HTTP 409)");
  },
  testLimit,
);

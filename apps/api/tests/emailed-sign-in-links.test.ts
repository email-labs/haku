/** Limits how often anyone can ask for a Sign-in Link by email. */

import { expect, test } from "bun:test";
import { Duration, Effect } from "effect";
import { TestClock } from "effect/testing";

import { makeRequestLimits } from "../src/emailed-sign-in-links";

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

test("a client gets 20 requests in an hour, known by the last X-Forwarded-For entry", () =>
  run(
    Effect.gen(function* () {
      const limits = makeRequestLimits();
      // A client can send the header itself, and the proxy adds the address it saw at the end.
      const from = (client: string) => (index: number) => ({
        email: `${client}-${index}@example.test`,
        forwardedFor: `203.0.113.${index}, ${client}`,
      });
      expect(yield* ask(limits, 25, from("192.0.2.1"))).toBe(20);
      expect(yield* ask(limits, 25, from("2001:db8::1"))).toBe(20);
      // Without a usable entry, requests share one limit instead of having none.
      expect(yield* ask(limits, 15, from("made up"))).toBe(15);
      expect(yield* ask(limits, 15, (index) => ({ email: `${index}@example.test` }))).toBe(5);
    }),
  ));

test("a client over its limit cannot use up the limit of an address", () =>
  run(
    Effect.gen(function* () {
      const limits = makeRequestLimits();
      const forwardedFor = "192.0.2.1";
      yield* ask(limits, 20, (index) => ({ email: `${index}@example.test`, forwardedFor }));
      expect(yield* ask(limits, 5, () => ({ email: "ada@example.test", forwardedFor }))).toBe(0);
      expect(yield* ask(limits, 5, () => ({ email: "ada@example.test" }))).toBe(5);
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

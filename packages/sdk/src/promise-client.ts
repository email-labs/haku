/** Derives a Promise client from an Effect client, so no Promise method is written by hand. */

import type { Effect } from "effect";

import { runAsPromise } from "./errors";

type Failure = { readonly _tag: string; readonly message?: unknown };

/** Each Effect operation of `Effects`, as a method returning a Promise of the same result. */
export type PromiseClient<Effects> = {
  readonly [Name in keyof Effects]: Effects[Name] extends (
    ...args: infer Args
  ) => Effect.Effect<infer Result, Failure>
    ? (...args: Args) => Promise<Result>
    : never;
};

type Operations = Record<string, (...args: never[]) => Effect.Effect<unknown, Failure>>;

/** Wraps every operation so it runs as a Promise that rejects only with `./errors` classes. */
export function promiseClient<Effects extends Operations>(effects: Effects): PromiseClient<Effects>;
export function promiseClient(
  effects: Operations,
): Record<string, (...args: never[]) => Promise<unknown>> {
  return Object.fromEntries(
    Object.entries(effects).map(([name, operation]) => [
      name,
      (...args: never[]) => runAsPromise(operation(...args)),
    ]),
  );
}

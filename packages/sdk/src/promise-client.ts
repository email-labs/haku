/** Derives Promise methods from the grouped Effect client. */

import type { Effect } from "effect";
import type { HttpClientResponse } from "effect/http";

import { type ClientFailure, runAsPromise } from "./errors";

type DecodedRequest<Request> = Request extends object
  ? Omit<Request, "responseMode" | "sseOptions"> & {
      readonly responseMode?: never;
      readonly sseOptions?: never;
    }
  : Request;

type RawResponse = HttpClientResponse.HttpClientResponse;

// The Effect method is generic over response modes; only decoded results cross this boundary.
type DecodedResult<Result> = Exclude<Result, RawResponse | [unknown, RawResponse]>;

type Operation = (...args: never[]) => Effect.Effect<unknown, ClientFailure>;
type Group = Readonly<Record<string, Operation>>;
type Groups = Readonly<Record<string, Group>>;

/** Each endpoint accepts its contract request and resolves with its decoded response. */
export type PromiseClient<Client extends Groups> = {
  readonly [GroupName in keyof Client]: {
    readonly [Name in keyof Client[GroupName]]: Client[GroupName][Name] extends (
      ...args: infer Args
    ) => Effect.Effect<infer Result, ClientFailure>
      ? (
          ...args: { [Index in keyof Args]: DecodedRequest<Args[Index]> }
        ) => Promise<DecodedResult<Result>>
      : never;
  };
};

/** Wraps each group's endpoints so their Promises reject with the SDK's error classes. */
export function promiseClient<Client extends Groups>(client: Client): PromiseClient<Client> {
  const groups = Object.fromEntries(
    Object.entries(client).map(([groupName, operations]) => [
      groupName,
      Object.fromEntries(
        Object.entries(operations).map(([name, operation]) => [
          name,
          (...args: never[]) => runAsPromise(operation(...args)),
        ]),
      ),
    ]),
  );
  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- Object.fromEntries loses the correlation between each input key and its wrapped method; both iterations preserve every key and forward the same request and result.
  return groups as PromiseClient<Client>;
}

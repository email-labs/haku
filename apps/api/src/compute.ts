/** Calls Compute's internal API with the control-plane secret. */

import { NotFound, Unavailable } from "@haku/contract/problems";
import { Data, Duration, Effect, Option, Schema } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";

import type { controlPlaneConfig } from "./config";
import { operationFailed } from "./failures";

/** Where Compute is and the secret it accepts from the control plane. */
export type ComputeConfig = Effect.Success<typeof controlPlaneConfig>;

/** Compute could not be reached, or did not answer in time. */
export class ComputeUnavailable extends Data.TaggedError("ComputeUnavailable")<{
  readonly message: string;
  /** The status of a refusal that the operation reports as unavailable. */
  readonly status?: number;
  readonly cause?: unknown;
}> {}

/** Compute answered with a status other than success, which the caller may give a meaning. */
export class ComputeRefused extends Data.TaggedError("ComputeRefused")<{
  readonly message: string;
  readonly path: string;
  readonly status: number;
  /** The reason Compute named, when its answer names one. */
  readonly reason: string | undefined;
  /**
   * Compute's answer, or an empty text when it could not be read. The management API never logs
   * or returns it.
   */
  readonly answer: string;
  /** Why the answer could not be read, when it could not. */
  readonly cause?: unknown;
}> {}

/** Compute answered with success, but without a body that is what the operation promises. */
export class InvalidComputeResponse extends Data.TaggedError("InvalidComputeResponse")<{
  readonly message: string;
  /** Whether the body was lost on its way, so nobody knows what Compute answered. */
  readonly lost: boolean;
  readonly cause?: unknown;
}> {}

/** An operation of Compute's internal API and its request. */
type ComputeRequest = {
  readonly path: `/internal/${string}`;
  readonly body: object;
};

const unreachable = (cause: unknown) =>
  new ComputeUnavailable({ message: "Could not reach the Compute API", cause });

const invalidResponse = (lost: boolean) => (cause: unknown) =>
  new InvalidComputeResponse({ message: "Invalid Compute API response", lost, cause });

/** How long a whole call may take, so an answer that stalls halfway ends too. */
const callLimit = Duration.seconds(30);

const decodeReason = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ error: Schema.String })),
);

/** Fails with the refusal. Its status stands even when its answer cannot be read in time. */
const failRefused = (
  path: string,
  response: HttpClientResponse.HttpClientResponse,
  timeLeft: Duration.Duration,
) =>
  response.text.pipe(
    Effect.timeout(timeLeft),
    Effect.map((answer) => ({ answer })),
    Effect.catchTags({
      HttpClientError: (cause) => Effect.succeed({ answer: "", cause }),
      TimeoutError: (cause) => Effect.succeed({ answer: "", cause }),
    }),
    Effect.flatMap(
      (read) =>
        new ComputeRefused({
          message: `Compute refused the request (HTTP ${response.status})`,
          path,
          status: response.status,
          reason: Option.getOrUndefined(decodeReason(read.answer))?.error,
          ...read,
        }),
    ),
  );

const request = <A, E, R>(
  config: ComputeConfig,
  { path, body }: ComputeRequest,
  read: (response: HttpClientResponse.HttpClientResponse) => Effect.Effect<A, E, R>,
) =>
  Effect.gen(function* () {
    const client = yield* HttpClient.HttpClient;
    const [elapsed, response] = yield* client
      .execute(
        HttpClientRequest.post(new URL(path, config.computeUrl)).pipe(
          HttpClientRequest.bearerToken(config.secret),
          HttpClientRequest.bodyJsonUnsafe(body),
        ),
      )
      .pipe(
        Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
        Effect.timeout(callLimit),
        Effect.mapError(unreachable),
        Effect.timed,
      );
    const timeLeft = Duration.subtract(callLimit, elapsed);
    if (response.status < 200 || response.status >= 300) {
      return yield* failRefused(path, response, timeLeft);
    }
    return yield* read(response).pipe(
      Effect.timeout(timeLeft),
      Effect.catchTag("TimeoutError", (cause) => Effect.fail(unreachable(cause))),
    );
  });

/** Has Compute carry out an operation whose success needs no answer. */
export const callCompute = (config: ComputeConfig, operation: ComputeRequest) =>
  request(config, operation, () => Effect.void);

/** Has Compute carry out an operation and reads its answer. */
export const askCompute = <A, I, RD, RE>(
  config: ComputeConfig,
  operation: ComputeRequest,
  answer: Schema.Codec<A, I, RD, RE>,
) =>
  request(config, operation, (response) =>
    response.text.pipe(
      Effect.mapError(invalidResponse(true)),
      Effect.andThen(
        HttpClientResponse.schemaBodyJson(answer)(response).pipe(
          Effect.mapError(invalidResponse(false)),
        ),
      ),
    ),
  );

/** Logs that Compute did not carry out an operation, and reports the API as unavailable. */
const computeUnavailable = (failure: ComputeUnavailable | ComputeRefused) =>
  Effect.logWarning("Compute did not carry out an operation").pipe(
    Effect.annotateLogs({
      event: "compute_unavailable",
      failure: failure._tag,
      ...(failure._tag === "ComputeRefused" ? { path: failure.path, status: failure.status } : {}),
    }),
    Effect.andThen(Effect.fail(new Unavailable())),
  );

/** Reads Compute's 404 as a resource that does not exist, and passes on any other refusal. */
export const missingOnCompute = (refusal: ComputeRefused) =>
  Effect.fail(refusal.status === 404 ? new NotFound() : refusal);

/** What the management API answers when Compute fails in a way the operation gave no meaning. */
export const computeErrors = {
  ComputeUnavailable: computeUnavailable,
  ComputeRefused: computeUnavailable,
  InvalidComputeResponse: operationFailed,
};

/** Serves the setup group, which the console's first-run setup calls. */

import { managementApi } from "@haku/contract/management-api";
import { Effect, type Option } from "effect";
import { HttpServerRequest } from "effect/http";
import { HttpApiBuilder } from "effect/http-api";

import { signIn } from "./auth";
import { requireSameOrigin } from "./caller";
import { type ComputeConfig, computeErrors } from "./compute";
import { operationFailed } from "./failures";
import { invalidDomain } from "./instances";
import { requireSetupToken, setUp } from "./setup";

/** Serves the setup group. `publicUrl` is the origin setup may be completed from. */
export const setupHandlers = (config: ComputeConfig, publicUrl: Option.Option<URL>) =>
  HttpApiBuilder.group(managementApi, "setup", (handlers) =>
    handlers
      .handle("lookUp", ({ payload }) =>
        requireSetupToken(payload.token).pipe(
          Effect.catchTag("EffectDrizzleQueryError", operationFailed),
        ),
      )
      .handle("complete", ({ payload: { token, ...answers } }) =>
        Effect.gen(function* () {
          const request = yield* Effect.orDie(
            HttpServerRequest.toWeb(yield* HttpServerRequest.HttpServerRequest),
          );
          yield* requireSameOrigin(request, publicUrl);
          const { administratorId, organization, instance } = yield* setUp(config, answers, {
            token,
          });
          yield* signIn(request, {
            userId: administratorId,
            organizationId: organization.id,
          }).pipe(
            // Setup is done all the same, and the console leads its Administrator to sign-in.
            Effect.catchTag("AuthFailed", () =>
              Effect.logError("Could not sign the Administrator in after setup").pipe(
                Effect.annotateLogs({ event: "setup_sign_in_failed", user_id: administratorId }),
              ),
            ),
          );
          return instance;
        }).pipe(
          Effect.catchTags({
            InvalidDomainName: (failure) => Effect.fail(invalidDomain(failure.message)),
            ComputeUnavailable: computeErrors.ComputeUnavailable,
            InvalidComputeResponse: computeErrors.InvalidComputeResponse,
            AuthFailed: operationFailed,
            EffectDrizzleQueryError: operationFailed,
            SqlError: operationFailed,
            SchemaError: operationFailed,
          }),
        ),
      ),
  );

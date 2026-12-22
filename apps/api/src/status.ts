/** Tells a visitor without credentials what the console needs to know first. */

import { managementApi } from "@haku/contract/management-api";
import type { signInMethod } from "@haku/contract/status";
import { Effect } from "effect";
import { HttpApiBuilder } from "effect/http-api";

import { operationFailed } from "./failures";
import { isSetupComplete } from "./setup";

/** A way to sign in that the deployment has configured. */
export type SignInMethod = typeof signInMethod.Type;

/** Serves the status group. */
export const statusHandlers = (signInMethods: readonly SignInMethod[]) =>
  HttpApiBuilder.group(managementApi, "status", (handlers) =>
    handlers.handle("read", () =>
      isSetupComplete().pipe(
        Effect.map((setupComplete) => ({ setupComplete, signInMethods })),
        Effect.catchTag("EffectDrizzleQueryError", operationFailed),
      ),
    ),
  );

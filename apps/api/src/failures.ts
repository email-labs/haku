/** Reports unexpected failures of management API operations. */

import { ServerError } from "@haku/contract/problems";
import { Effect } from "effect";

/**
 * Logs an unexpected failure and answers without its cause. Only the failure's tag is logged:
 * drizzle's messages carry query text and parameters.
 */
export const operationFailed = (failure: { readonly _tag: string }) =>
  Effect.logError("Management API operation failed").pipe(
    Effect.annotateLogs({ event: "management_api_operation_failed", failure: failure._tag }),
    Effect.andThen(Effect.fail(new ServerError())),
  );

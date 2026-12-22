/** Runtime boundary for the control-plane commands. */

import { Effect, Logger } from "effect";

/**
 * Reports sanitized command errors and sets the process exit status. Logs go to stderr, which
 * leaves stdout to what a command prints.
 */
export async function runCommand(command: Effect.Effect<void, { message: string }>) {
  process.exitCode = await Effect.runPromise(
    command.pipe(
      Effect.matchEffect({
        onFailure: (failure) => Effect.logError(failure.message).pipe(Effect.as(1)),
        onSuccess: () => Effect.succeed(0),
      }),
      Effect.catchCause(() => Effect.logError("Control-plane command failed").pipe(Effect.as(1))),
      Effect.provideService(Logger.LogToStderr, true),
    ),
  );
}

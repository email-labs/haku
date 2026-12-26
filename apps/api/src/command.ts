/** Runtime boundary for the control-plane commands: reads their arguments and reports their failures. */

import { parseArgs, type ParseArgsConfig } from "node:util";
import { InstanceId } from "@haku/id";
import { Data, Effect, Logger, Schema } from "effect";

/** The arguments a command was given cannot be run. The message says what it accepts. */
export class InvalidArguments extends Data.TaggedError("InvalidArguments")<{
  message: string;
  cause?: unknown;
}> {}

/** Splits a command line into options and positionals, as `parseArgs` does, or fails without quoting it. */
export const parseArguments = <T extends ParseArgsConfig & { readonly args: readonly string[] }>(
  config: T,
) =>
  Effect.try({
    try: () => parseArgs(config),
    catch: (cause) => new InvalidArguments({ message: "Unknown or malformed option", cause }),
  });

/** Decodes one argument, or fails with the message that says what it must be. */
export const decodeArgument = <A>(
  schema: Schema.ConstraintDecoder<A>,
  value: unknown,
  message: string,
) =>
  Schema.decodeUnknownEffect(schema)(value).pipe(
    Effect.mapError((cause) => new InvalidArguments({ message, cause })),
  );

/** Decodes the `--instance` option, which has no default, or fails with `InvalidArguments`. */
export const decodeInstanceOption = (value: string | undefined) =>
  decodeArgument(InstanceId.schema, value, "--instance must be an Instance ID");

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

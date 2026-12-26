/** Gives an Administrator a fresh setup link without a restart. */

import { Data, Effect, Layer } from "effect";
import { SecureRandom } from "effect/crypto";

import { InvalidArguments } from "./command";
import { consoleOrigin, registryUrl } from "./config";
import { registryLayer } from "./database";
import { issueSetupLink } from "./setup";

class SetupLinkFailed extends Data.TaggedError("SetupLinkFailed")<{
  message: string;
  cause: unknown;
}> {}

/**
 * The `haku setup-link` Server Command. Prints a new setup link's URL, alone, to stdout, and is
 * refused once Haku is set up. Shell access to the container authorizes it.
 */
export const setupLinkCommand = (args: readonly string[]) =>
  Effect.gen(function* () {
    if (args.length > 0) {
      return yield* new InvalidArguments({ message: "Usage: haku setup-link" });
    }
    const registry = yield* registryUrl;
    const link = yield* issueSetupLink(yield* consoleOrigin).pipe(
      Effect.catchTags({
        Conflict: (cause) =>
          Effect.fail(new SetupLinkFailed({ message: cause.detail ?? cause.title, cause })),
        // Its own message can carry a query and its parameters.
        EffectDrizzleQueryError: (cause) =>
          Effect.fail(new SetupLinkFailed({ message: "Could not issue a setup link", cause })),
      }),
      Effect.provide(Layer.merge(registryLayer(registry), SecureRandom.layerWebCrypto)),
    );
    process.stdout.write(`${link.href}\n`);
  });

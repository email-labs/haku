/** Lets a User in from the server, such as an Administrator who is locked out. */

import { Data, DateTime, Effect, Layer, Option } from "effect";
import { FetchHttpClient } from "effect/http";

import { authLayer } from "./auth";
import { InvalidArguments } from "./command";
import { authSecretSetting, consoleOrigin, registryUrl } from "./config";
import { registryLayer } from "./database";
import { issueSignInLink } from "./sign-in-links";

class SignInLinkFailed extends Data.TaggedError("SignInLinkFailed")<{
  message: string;
  cause: unknown;
}> {}

/**
 * Issues a link and prints its URL, alone, to stdout, so that a script can read it. Everything
 * else goes to stderr.
 */
export const printSignInLink = Effect.fn("printSignInLink")(function* (email: string, origin: URL) {
  const { url, expiresAt } = yield* issueSignInLink({ email, origin, returnTo: undefined });
  process.stdout.write(`${url.href}\n`);
  process.stderr.write(`Expires ${DateTime.formatIso(expiresAt)}\n`);
});

/** Reports a failure without its own message, which can carry a query and its parameters. */
const issuingFailed = (cause: unknown) =>
  Effect.fail(new SignInLinkFailed({ message: "Could not issue a Sign-in Link", cause }));

/** The `haku sign-in-link` Server Command. Shell access to the container authorizes it. */
export const signInLinkCommand = (args: readonly string[]) =>
  Effect.gen(function* () {
    const [email, ...rest] = args;
    if (email === undefined || rest.length > 0) {
      return yield* new InvalidArguments({ message: "Usage: haku sign-in-link <email>" });
    }
    const url = yield* registryUrl;
    const secret = yield* authSecretSetting;
    const publicUrl = yield* consoleOrigin;
    yield* printSignInLink(email, publicUrl).pipe(
      Effect.catchTags({
        AuthFailed: issuingFailed,
        EffectDrizzleQueryError: issuingFailed,
      }),
      Effect.provide(
        Layer.mergeAll(
          registryLayer(url),
          authLayer({
            registryUrl: url,
            secret,
            publicUrl: Option.some(publicUrl),
            github: Option.none(),
          }).pipe(Layer.provide(FetchHttpClient.layer)),
        ),
      ),
    );
  });

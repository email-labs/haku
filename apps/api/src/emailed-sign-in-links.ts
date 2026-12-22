/** Emails a Sign-in Link to whoever asks for one on the sign-in page, if they are a User. */

import { isIP } from "node:net";
import { Clock, Duration, Effect } from "effect";

import { signInLinkLifetime } from "./auth";
import type { Email, Mailer } from "./mailer";
import { issueSignInLink } from "./sign-in-links";

const window = Duration.toMillis(Duration.hours(1));

/** How many keys one limit counts at once, which keeps it within a few tens of megabytes. */
const maxKeys = 50_000;

/** Allows each key `limit` requests in any hour. A refused request does not count. */
function limitPerHour(limit: number) {
  // A key moves to the end when it is counted, so the first is always the one idle for longest.
  const counted = new Map<string, readonly number[]>();
  return (key: string, now: number) => {
    const since = now - window;
    const recent = (counted.get(key) ?? []).filter((time) => time > since);
    if (recent.length >= limit) {
      return false;
    }
    counted.delete(key);
    for (const [idle, times] of counted) {
      if (counted.size < maxKeys && (times.at(-1) ?? 0) > since) {
        break;
      }
      counted.delete(idle);
    }
    counted.set(key, [...recent, now]);
    return true;
  };
}

/**
 * The client's address as the Administrator's proxy adds it, after any the client made up. Without
 * a proxy there is none, so all such requests count as one client's.
 */
function clientOf(forwardedFor: string | undefined) {
  const last = forwardedFor?.split(",").at(-1)?.trim() ?? "";
  return isIP(last) === 0 ? "unknown" : last;
}

/**
 * Makes the limits on asking for a link: 5 requests for an address and 20 from a client in an
 * hour, counted in this process. They count what was asked for and never look a User up, so a
 * refusal says nothing about who has an account.
 *
 * The client's limit comes first and counts requests, also ones then refused for their address. The
 * other way round, a client over its limit could still use up the limit of a User's address.
 */
export function makeRequestLimits() {
  const allowClient = limitPerHour(20);
  const allowAddress = limitPerHour(5);
  return {
    /** Counts a request with this `X-Forwarded-For` header and returns whether it may go on. */
    allow: (request: { readonly email: string; readonly forwardedFor: string | undefined }) =>
      Effect.map(
        Clock.currentTimeMillis,
        (now) =>
          allowClient(clientOf(request.forwardedFor), now) &&
          allowAddress(request.email.toLowerCase(), now),
      ),
  };
}

/** What sending Sign-in Links by email needs. */
export type EmailedLinks = {
  readonly send: Mailer;
  /**
   * The console's origin, from the settings. Never a request's own: whoever sends a request
   * chooses its `Host`, and would get the token of whoever opens the link.
   */
  readonly origin: URL;
};

/** Writes the email that carries a Sign-in Link. */
const signInEmail = (to: string, url: URL): Email => ({
  to,
  subject: "Sign in to Haku",
  text: `Open this link to sign in to the Haku console:

${url.href}

It works once, in the next ${Duration.toMinutes(signInLinkLifetime)} minutes. If you did not ask for it, ignore this email.
`,
});

/** Logs why no email was sent by the failure's name alone: its cause can hold the address. */
const notSent = (failure: string) =>
  Effect.logError("Could not email a Sign-in Link").pipe(
    Effect.annotateLogs({ event: "sign_in_link_email_failed", failure }),
  );

/**
 * Emails a Sign-in Link to the User with this address, if there is one. It never fails, because
 * whoever asked has had their answer by then: it logs what went wrong instead.
 */
export const emailSignInLink = (
  { send, origin }: EmailedLinks,
  { email, returnTo }: { readonly email: string; readonly returnTo?: string },
) =>
  issueSignInLink({ email, origin, returnTo }).pipe(
    Effect.flatMap(({ url, user }) => send(signInEmail(user.email, url))),
    Effect.catchTags({
      // Expected, and nobody may learn of it but whoever reads the log.
      UnknownUser: () =>
        Effect.logInfo("A Sign-in Link was asked for at an address of no User").pipe(
          Effect.annotateLogs({ event: "sign_in_link_user_unknown" }),
        ),
      EmailNotSent: ({ code }) => notSent(code),
      AuthFailed: ({ _tag }) => notSent(_tag),
      EffectDrizzleQueryError: ({ _tag }) => notSent(_tag),
    }),
  );

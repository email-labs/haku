/** Emails a Sign-in Link to whoever asks for one on the sign-in page, if they are a User. */

import { isIP } from "node:net";
import { Clock, Duration, Effect } from "effect";

import type { Email } from "./mailer";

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

/** Writes the email that carries a Sign-in Link. */
export const signInEmail = (to: string, url: URL, lifetime: Duration.Duration): Email => ({
  to,
  subject: "Sign in to Haku",
  text: `Open this link to sign in to the Haku console:

${url.href}

It works once, in the next ${Duration.toMinutes(lifetime)} minutes. If you did not ask for it, ignore this email.
`,
});

/** Stands in for GitHub: its token endpoint and the two API reads that sign-in makes. */

import { spyOn } from "bun:test";
import { Redacted } from "effect";

/** An email address as `GET /user/emails` lists it. */
type GitHubEmail = {
  readonly email: string;
  readonly verified: boolean;
  readonly primary: boolean;
};

/** A GitHub account, whose public address `GET /user` returns, or `null` when it has none. */
export type GitHubAccount = {
  readonly id: number;
  readonly publicEmail: string | null;
  readonly emails: readonly GitHubEmail[];
};

/** The OAuth app that the stand-in knows. */
export const gitHubApp = { clientId: "Iv1.test", clientSecret: Redacted.make("github-secret") };

/**
 * Answers every request to GitHub, whose addresses Better Auth fixes, and leaves the others alone.
 * `authorize` returns the code GitHub sends the browser back with once `account` allows the app.
 */
export function startGitHub() {
  const accounts = new Map<string, GitHubAccount | "unavailable">();
  const { fetch } = globalThis;

  const answer = async (request: Request) => {
    const { origin, pathname } = new URL(request.url);
    if (`${origin}${pathname}` === "https://github.com/login/oauth/access_token") {
      const form = new URLSearchParams(await request.text());
      const isKnown =
        form.get("client_id") === gitHubApp.clientId &&
        form.get("client_secret") === Redacted.value(gitHubApp.clientSecret) &&
        accounts.has(form.get("code") ?? "");
      // GitHub reports a refused exchange with a 200 too.
      return Response.json(
        isKnown
          ? {
              access_token: `gho_${form.get("code")}`,
              scope: "read:user,user:email",
              token_type: "bearer",
              // Sent when the app's tokens expire, as a GitHub App's do by default.
              expires_in: 28_800,
              refresh_token: `ghr_${form.get("code")}`,
              refresh_token_expires_in: 15_897_600,
            }
          : { error: "bad_verification_code" },
      );
    }
    const token = /^Bearer gho_(.+)$/i.exec(request.headers.get("authorization") ?? "")?.[1] ?? "";
    const account = accounts.get(token);
    if (account === undefined) {
      return Response.json({ message: "Bad credentials" }, { status: 401 });
    }
    if (account === "unavailable") {
      return Response.json({ message: "Service Unavailable" }, { status: 503 });
    }
    switch (`${origin}${pathname}`) {
      case "https://api.github.com/user":
        return Response.json({
          id: account.id,
          login: "octocat",
          name: null,
          email: account.publicEmail,
        });
      case "https://api.github.com/user/emails":
        return Response.json(account.emails);
      default:
        return Response.json({ message: "Not Found" }, { status: 404 });
    }
  };

  const stub = spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(
      (...input: Parameters<typeof fetch>) => {
        const request = new Request(...input);
        return /(?:^|\.)github\.com$/.test(new URL(request.url).hostname)
          ? answer(request)
          : fetch(...input);
      },
      { preconnect: fetch.preconnect },
    ),
  );
  return {
    authorize: (account: GitHubAccount | "unavailable") => {
      const code = crypto.randomUUID();
      accounts.set(code, account);
      return code;
    },
    stop: () => stub.mockRestore(),
  };
}

/** Signing in with GitHub: the button that leaves for it, and what the page says on return. */
import { UnavailableError } from "@haku/sdk/errors";
import { Alert, AlertDescription, AlertTitle } from "@haku/ui/components/alert";
import { Button } from "@haku/ui/components/button";
import { FieldError } from "@haku/ui/components/field";
import { useMutation } from "@tanstack/react-query";

import { auth } from "../api";

/**
 * Leaves for GitHub, which leads back to sign-in with or without a session. From there the User
 * goes on to `returnTo`, so a single page decides whether a return path is safe.
 */
export function GitHubSignIn({ returnTo, isMain }: { returnTo: string; isMain: boolean }) {
  const leave = useMutation({
    mutationFn: async () => {
      const back =
        returnTo === "/" ? "/sign-in" : `/sign-in?${new URLSearchParams({ returnTo }).toString()}`;
      const { error } = await auth.signIn.social({
        provider: "github",
        callbackURL: back,
        errorCallbackURL: back,
      });
      if (error) {
        throw new UnavailableError("Haku could not start GitHub sign-in");
      }
    },
  });
  return (
    <>
      <Button
        className="self-start"
        variant={isMain ? "default" : "outline"}
        disabled={leave.isPending}
        onClick={() => leave.mutate()}
      >
        Continue with GitHub
      </Button>
      {leave.isError && <FieldError>Haku could not start GitHub sign-in. Try again.</FieldError>}
    </>
  );
}

/** Says why GitHub signed nobody in, from the `error` that Better Auth adds to the address. */
export function GitHubRefusal({ error }: { error: string }) {
  const { title, description } = explain(error);
  return (
    <Alert variant="warning">
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription>{description}</AlertDescription>
    </Alert>
  );
}

function explain(error: string) {
  switch (error) {
    case "email_not_found":
    case "account_not_linked":
    case "signup_disabled":
      return {
        title: "This GitHub account cannot sign in",
        description:
          "Its verified email addresses must include the address of one Haku user, and only one. Check them in GitHub's settings, or sign in another way.",
      };
    case "access_denied":
      return {
        title: "GitHub sign-in was cancelled",
        description: "GitHub did not get your permission. You can try again.",
      };
    default:
      return {
        title: "GitHub sign-in did not finish",
        description: "Try again. If it keeps failing, tell whoever runs this server.",
      };
  }
}

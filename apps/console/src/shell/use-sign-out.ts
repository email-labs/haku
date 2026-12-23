/** Signing out, for every place that offers it. */
import { UnavailableError } from "@haku/sdk/errors";
import { useMutation } from "@tanstack/react-query";

import { auth } from "../api";

/** What to say when signing out failed. */
export const signOutFailure = "You are still signed in. Try again.";

/** Ends the session and leads to sign-in. */
export const useSignOut = () =>
  useMutation({
    mutationFn: async () => {
      const { error } = await auth.signOut();
      if (error) {
        throw new UnavailableError("Haku could not sign you out");
      }
    },
    // A new page, so nothing the User could see stays in memory.
    onSuccess: () => window.location.assign("/sign-in"),
  });

/** The console's two clients, for the management API and for Better Auth, on the page's origin. */
import { type managementClient, managementSessionClient } from "@haku/sdk/management";
import { createAuthClient } from "better-auth/client";
import { organizationClient } from "better-auth/client/plugins";

let client: ReturnType<typeof managementClient> | undefined;

/** The management API, called with the session cookie. Made on first use: the build has no page. */
export const management = () =>
  (client ??= managementSessionClient(new URL(window.location.origin)));

/** Better Auth's own client, for the session itself. */
export const auth = createAuthClient({ plugins: [organizationClient()] });

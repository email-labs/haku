/** The server state that more than one page reads, and how the console reacts to its failures. */
import { UnauthorizedError, UnavailableError } from "@haku/sdk/errors";
import { MutationCache, QueryCache, QueryClient, queryOptions } from "@tanstack/react-query";

import { auth, management } from "./api";

/** The browser's session with its User, or `null` when signed out. */
export const sessionQuery = queryOptions({
  queryKey: ["session"],
  queryFn: async () => {
    const { data, error } = await auth.getSession();
    if (error) {
      throw new UnavailableError("Haku could not read your session");
    }
    return data;
  },
});

/** Whether setup is complete and which sign-in methods are on, which needs no session. */
export const statusQuery = queryOptions({
  queryKey: ["status"],
  queryFn: () => management().status.read(),
});

/** Makes the console's query cache. A refused session is read again, which leads to sign-in. */
export function makeQueryClient() {
  const onError = (error: Error) => {
    if (error instanceof UnauthorizedError) {
      void client.invalidateQueries({ queryKey: sessionQuery.queryKey });
    }
  };
  const client: QueryClient = new QueryClient({
    queryCache: new QueryCache({ onError }),
    mutationCache: new MutationCache({ onError }),
    defaultOptions: {
      queries: { retry: (failures, error) => failures < 2 && error instanceof UnavailableError },
    },
  });
  return client;
}

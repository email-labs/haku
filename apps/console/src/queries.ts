/** The server state that more than one page reads, and how the console reacts to its failures. */
import type { DomainId } from "@haku/id";
import { UnauthorizedError, UnavailableError } from "@haku/sdk/errors";
import {
  MutationCache,
  QueryCache,
  QueryClient,
  queryOptions,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";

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

/** A Domain with its Required Records and their latest Record Checks. */
export const domainQuery = (domainId: DomainId) =>
  queryOptions({
    queryKey: ["domain", domainId],
    queryFn: () => management().domains.read({ params: { domainId } }),
  });

/** Runs a Domain's Record Checks, after which `domainQuery` has the results. */
export function useRecordChecks(domainId: DomainId) {
  const queryClient = useQueryClient();
  const { queryKey } = domainQuery(domainId);
  return useMutation({
    mutationFn: async () => {
      // An older read that ends after the checks would hide their results.
      await queryClient.cancelQueries({ queryKey });
      return management().domains.checkRecords({ params: { domainId } });
    },
    onSuccess: (domain) => queryClient.setQueryData(queryKey, domain),
  });
}

/** Makes the console's query cache. A refused session is read again, which leads to sign-in. */
export function makeQueryClient() {
  const onError = (error: Error) => {
    if (error instanceof UnauthorizedError) {
      // Not awaited: the session's own query says how the read went.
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

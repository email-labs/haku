/** The server state that more than one page reads, and how the console reacts to its failures. */
import type { DomainId, InstanceId, OrganizationId } from "@haku/id";
import { NotFoundError, UnauthorizedError, UnavailableError } from "@haku/sdk/errors";
import {
  MutationCache,
  QueryCache,
  QueryClient,
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useRouteContext } from "@tanstack/react-router";

import { auth, management } from "./api";

const sessionQuery = queryOptions({
  queryKey: ["session"],
  queryFn: async () => {
    const { data, error } = await auth.getSession();
    if (error) {
      throw new UnavailableError("Haku could not read your session");
    }
    return data;
  },
});

/**
 * The browser's session with its User, or `null` when signed out. Every page shares the one in the
 * console's outer cache: the signed-in pages have a cache of their own, for that User alone.
 */
export function useSession({ enabled = true }: { readonly enabled?: boolean } = {}) {
  const { outerQueryClient } = useRouteContext({ from: "__root__" });
  return useQuery({ ...sessionQuery, enabled }, outerQueryClient);
}

/** Whether setup is complete and which sign-in methods are on, which needs no session. */
export const statusQuery = queryOptions({
  queryKey: ["status"],
  queryFn: () => management().status.read(),
});

/** The most items that the management API puts on one page of a list. */
const largestPage = 100;

/** Reads a whole list, for one that is searched or shown in full in the browser. */
async function everyPage<Item>(
  readPage: (query: { readonly limit: number; readonly cursor?: string }) => Promise<{
    readonly data: readonly Item[];
    readonly nextCursor: string | null;
  }>,
): Promise<readonly Item[]> {
  const items: Item[] = [];
  let page = await readPage({ limit: largestPage });
  items.push(...page.data);
  while (page.nextCursor !== null) {
    page = await readPage({ limit: largestPage, cursor: page.nextCursor });
    items.push(...page.data);
  }
  return items;
}

/** An Organization that the User owns. */
export const organizationQuery = (organizationId: OrganizationId) =>
  queryOptions({
    queryKey: ["organization", organizationId],
    queryFn: () => management().organizations.read({ params: { organizationId } }),
  });

/** Every Instance of an Organization, oldest first. */
export const instancesQuery = (organizationId: OrganizationId) =>
  queryOptions({
    queryKey: ["instances", organizationId],
    queryFn: () =>
      everyPage((query) => management().instances.list({ params: { organizationId }, query })),
  });

/** Every Domain of an Instance, oldest first. */
export const domainsQuery = (instanceId: InstanceId) =>
  queryOptions({
    queryKey: ["domains", instanceId],
    queryFn: () =>
      everyPage((query) => management().domains.list({ params: { instanceId }, query })),
  });

/** A Domain with its Required Records and their latest Record Checks. */
export const domainQuery = (domainId: DomainId) =>
  queryOptions({
    queryKey: ["domain", domainId],
    queryFn: () => management().domains.read({ params: { domainId } }),
  });

/**
 * Runs a Domain's Record Checks, after which `domainQuery` has the results. When the Domain no
 * longer exists, `domainQuery` fails with the same `NotFoundError`.
 */
export function useRecordChecks(domainId: DomainId) {
  const queryClient = useQueryClient();
  const { queryKey } = domainQuery(domainId);
  /** Reads the lists that show the Domain's status again. They say themselves how that goes. */
  const refreshLists = () => {
    void queryClient.invalidateQueries({ queryKey: ["domains"] });
    void queryClient.invalidateQueries({ queryKey: ["instances"] });
  };
  return useMutation({
    mutationFn: async () => {
      // An older read that ends after the checks would hide their results.
      await queryClient.cancelQueries({ queryKey });
      return management().domains.checkRecords({ params: { domainId } });
    },
    onSuccess: async (domain) => {
      // So would one that began while they ran, as when the User came back to the tab.
      await queryClient.cancelQueries({ queryKey });
      queryClient.setQueryData(queryKey, domain);
      refreshLists();
    },
    onError: async (error) => {
      if (error instanceof NotFoundError) {
        refreshLists();
        await queryClient.invalidateQueries({ queryKey });
      }
    },
  });
}

/** Makes the console's outer cache, for the session and for the pages that need none. */
export function makeOuterQueryClient(): QueryClient {
  const client: QueryClient = makeQueryClient(() => client);
  return client;
}

/**
 * Makes the cache of one signed-in User. Each has their own, so an answer to an earlier User that
 * arrives late cannot reach the next one.
 */
export const makeUserQueryClient = (outer: QueryClient) => makeQueryClient(() => outer);

/** Makes a cache. A refused session is read again in the one that `outer` gives. */
function makeQueryClient(outer: () => QueryClient) {
  const onError = (error: Error) => {
    if (error instanceof UnauthorizedError) {
      // Not awaited: the session's own query says how the read went.
      void outer().invalidateQueries({ queryKey: sessionQuery.queryKey });
    }
  };
  return new QueryClient({
    queryCache: new QueryCache({ onError }),
    mutationCache: new MutationCache({ onError }),
    defaultOptions: {
      queries: { retry: (failures, error) => failures < 2 && error instanceof UnavailableError },
      // Offline, a change fails at once. By default it would wait, and then run by itself long
      // after the User asked for it.
      mutations: { networkMode: "always" },
    },
  });
}

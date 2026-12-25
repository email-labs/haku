/** The server state that more than one page reads, and how the console reacts to its failures. */
import type { DomainId, InstanceId, OrganizationId } from "@haku/id";
import {
  BadRequestError,
  NotFoundError,
  UnauthorizedError,
  UnavailableError,
} from "@haku/sdk/errors";
import type { Domain, Instance } from "@haku/sdk/management";
import {
  MutationCache,
  QueryCache,
  QueryClient,
  type QueryKey,
  type UseMutationOptions,
  type UseMutationResult,
  queryOptions,
  useIsMutating,
  useMutation,
  useMutationState,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useRouteContext } from "@tanstack/react-router";
import { useEffect } from "react";

import { auth, management } from "./api";
import { logDropped } from "./log";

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

/**
 * Makes an Organization the active one, which `/` and the User's next sign-in open, each time a
 * page of another is opened. `owned` tells that the API confirmed the User owns it. No page waits
 * for this, because what they show comes from the address alone.
 */
export function useOpenOrganization(organizationId: OrganizationId, owned: boolean) {
  const { outerQueryClient } = useRouteContext({ from: "__root__" });
  const { queryKey } = sessionQuery;
  const { mutate } = useMutation({
    // One at a time, so the Organization opened last is also the last that the API hears of.
    scope: { id: "active-organization" },
    // Never tried again: by then, another tab can have opened another Organization.
    retry: false,
    mutationFn: async (opened: OrganizationId) => {
      const session = outerQueryClient.getQueryData(queryKey)?.session.id;
      const { error } = await auth.organization.setActive({ organizationId: opened });
      switch (error?.status) {
        case undefined:
          break;
        case 401:
          throw new UnauthorizedError("The session has ended");
        case 404:
          throw new NotFoundError("The User does not own this Organization");
        default:
          throw new UnavailableError("Haku could not open the Organization");
      }
      return session;
    },
    onSuccess: (session, activeOrganizationId) => {
      outerQueryClient.setQueryData(queryKey, (current) =>
        current && current.session.id === session
          ? { ...current, session: { ...current.session, activeOrganizationId } }
          : current,
      );
      // Not awaited: a read that began earlier would undo this, so another replaces it.
      void outerQueryClient.invalidateQueries({ queryKey });
    },
    // Not shown: the page works all the same, and opening any Organization sets it again.
    onError: (error, organizationId) =>
      logDropped("active_organization_not_set", error, { organizationId }),
  });
  useEffect(() => {
    if (owned) {
      mutate(organizationId);
    }
  }, [organizationId, owned, mutate]);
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

/** Every Organization that the User owns, oldest first. */
export const organizationsQuery = queryOptions({
  queryKey: ["organizations"],
  queryFn: () => everyPage((query) => management().organizations.list({ query })),
});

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

const everyDomain = (instanceId: InstanceId) =>
  everyPage((query) => management().domains.list({ params: { instanceId }, query }));

/** Every Domain of an Instance, oldest first. */
export const domainsQuery = (instanceId: InstanceId) =>
  queryOptions({
    queryKey: ["domains", instanceId],
    queryFn: () => everyDomain(instanceId),
  });

/** A Domain with its Required Records and their latest Record Checks. */
export const domainQuery = (domainId: DomainId) =>
  queryOptions({
    queryKey: ["domain", domainId],
    queryFn: () => management().domains.read({ params: { domainId } }),
  });

/** What an Instance's mail takes up, its limit, and the default for its Mail Accounts. */
export const storageQuotaQuery = (instanceId: InstanceId) =>
  queryOptions({
    queryKey: ["storage-quota", instanceId],
    queryFn: () => management().storageQuotas.readInstance({ params: { instanceId } }),
  });

/** The lists that show a Domain's status: the Domains, and the Instances for their Primary Domain. */
const domainStatusLists: readonly QueryKey[] = [["domains"], ["instances"]];

/**
 * Writes the results of a Domain's Record Checks into the lists that have it. Only the results: a
 * change that ended while the checks ran can have made another Domain primary, or deleted this one.
 */
function showRecordChecks(cache: QueryClient, { id, instanceId, status, requiredRecords }: Domain) {
  cache.setQueryData(domainsQuery(instanceId).queryKey, (domains) =>
    domains?.map((domain) => (domain.id === id ? { ...domain, status, requiredRecords } : domain)),
  );
  cache.setQueriesData<readonly Instance[]>({ queryKey: ["instances"] }, (instances) =>
    instances?.map((instance) =>
      instance.primaryDomain.id === id
        ? { ...instance, primaryDomain: { ...instance.primaryDomain, status } }
        : instance,
    ),
  );
}

/**
 * Runs a Domain's Record Checks, after which `domainQuery` and the lists have the results. When the
 * Domain no longer exists, `domainQuery` fails with the same `NotFoundError`.
 */
export function useRecordChecks(domainId: DomainId) {
  const queryClient = useQueryClient();
  const { queryKey } = domainQuery(domainId);
  /** Reads the lists that show the Domain's status again. They say themselves how that goes. */
  const refreshLists = () => {
    for (const list of domainStatusLists) {
      void queryClient.invalidateQueries({ queryKey: list });
    }
  };
  return useMutation({
    mutationFn: async () => {
      // An older read that ends after the checks would hide their results.
      await queryClient.cancelQueries({ queryKey });
      return management().domains.checkRecords({ params: { domainId } });
    },
    onSuccess: async (domain) => {
      // So would one that began while they ran, as when the User came back to the tab.
      await Promise.all(
        [queryKey, ...domainStatusLists].map((shown) =>
          queryClient.cancelQueries({ queryKey: shown }),
        ),
      );
      queryClient.setQueryData(queryKey, domain);
      showRecordChecks(queryClient, domain);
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

/** A list with `item` in it: in place of the one with its ID, or else at the end. */
const withItem =
  <Item extends { readonly id: string }>(item: Item) =>
  (list: readonly Item[] | undefined) =>
    list?.some(({ id }) => id === item.id)
      ? list.map((other) => (other.id === item.id ? item : other))
      : list && [...list, item];

/**
 * Makes a change, then has every query that shows it say so. `show` writes what the API confirmed
 * into the cache, so the change is there when `mutate` reports success, with or without a
 * connection. The queries under `refresh` are then read again, which nothing waits for.
 * A `mutationKey` lets other components tell that the change is running.
 */
export function useChange<Input, Output>({
  change,
  show,
  refresh,
  ...options
}: Pick<UseMutationOptions, "mutationKey"> & {
  readonly change: (input: Input) => Promise<Output>;
  readonly show: (cache: QueryClient, confirmed: Output) => void;
  readonly refresh: readonly QueryKey[];
}) {
  const cache = useQueryClient();
  const readAgain = () => {
    for (const queryKey of refresh) {
      // Not awaited: each query says itself how that goes.
      void cache.invalidateQueries({ queryKey });
    }
  };
  return useMutation({
    ...options,
    mutationFn: change,
    onSuccess: async (confirmed) => {
      // An older read that ends later would hide the change.
      await Promise.all(refresh.map((queryKey) => cache.cancelQueries({ queryKey })));
      show(cache, confirmed);
      readAgain();
    },
    // The change can have been made and only its answer lost.
    onError: readAgain,
  });
}

/** Creates an Organization. */
export const useCreateOrganization = () =>
  useChange({
    change: (name: string) => management().organizations.create({ payload: { name } }),
    show: (cache, organization) => {
      cache.setQueryData(organizationQuery(organization.id).queryKey, organization);
      // A new one has none, so its page opens without a connection too.
      cache.setQueryData(instancesQuery(organization.id).queryKey, []);
      cache.setQueryData(organizationsQuery.queryKey, withItem(organization));
    },
    refresh: [["organizations"]],
  });

/** Adds a domain, which creates an Instance with it as the Primary Domain. */
export const useAddDomain = (organizationId: OrganizationId) =>
  useChange({
    change: (domain: string) =>
      management().instances.create({ params: { organizationId }, payload: { domain } }),
    show: (cache, instance) => {
      cache.setQueryData(instancesQuery(organizationId).queryKey, withItem(instance));
    },
    refresh: [["instances", organizationId]],
  });

/** Links another Domain to an Instance. */
export const useLinkDomain = (instanceId: InstanceId) =>
  useChange({
    change: (name: string) =>
      management().domains.create({ params: { instanceId }, payload: { name } }),
    show: (cache, domain) => {
      cache.setQueryData(domainQuery(domain.id).queryKey, domain);
      cache.setQueryData(domainsQuery(instanceId).queryKey, withItem(domain));
    },
    // The Instances too: when this one is gone, their list says so.
    refresh: [["domains", instanceId], ["instances"]],
  });

/** Gives an Organization another name. It does nothing while another name is being saved. */
export function useRenameOrganization(organizationId: OrganizationId) {
  const mutationKey = ["rename-organization", organizationId];
  return useOneAtATime(
    mutationKey,
    useChange({
      mutationKey,
      change: (name: string) =>
        management().organizations.update({ params: { organizationId }, payload: { name } }),
      show: (cache, organization) => {
        cache.setQueryData(organizationQuery(organizationId).queryKey, organization);
        cache.setQueryData(organizationsQuery.queryKey, withItem(organization));
      },
      refresh: [["organization", organizationId], organizationsQuery.queryKey],
    }),
  );
}

/**
 * Gives `mutation` a `mutate` that does nothing while a change under `mutationKey` runs. It asks
 * the cache, because a page hears of a running change only a moment later.
 */
export function useOneAtATime<Output, Input>(
  mutationKey: QueryKey,
  mutation: UseMutationResult<Output, Error, Input>,
) {
  const cache = useQueryClient();
  const mutate: typeof mutation.mutate = (...asked) => {
    if (cache.isMutating({ mutationKey }) === 0) {
      mutation.mutate(...asked);
    }
  };
  return { ...mutation, mutate };
}

/**
 * What the changes of an Instance's own Domains, and its deletion, have in common. Only one runs at
 * a time: of two answers, the older one could arrive last and hide the newer.
 */
const instanceChangeKey = (instanceId: InstanceId) => ["change-instance", instanceId];
const domainDeletionKey = (instanceId: InstanceId, domainId: DomainId) => [
  ...instanceChangeKey(instanceId),
  "delete-domain",
  domainId,
];
const instanceDeletionKey = (instanceId: InstanceId) => [
  ...instanceChangeKey(instanceId),
  "delete",
];

/** Whether one of those changes is running, wherever it began. Another must wait. */
export const useIsChangingInstance = (instanceId: InstanceId) =>
  useIsMutating({ mutationKey: instanceChangeKey(instanceId) }) > 0;

/** Makes another of an Instance's Domains its Primary Domain, by which every page names it. */
export function useMakePrimary(instanceId: InstanceId) {
  const makePrimary = useChange({
    mutationKey: [...instanceChangeKey(instanceId), "make-primary"],
    change: (primaryDomainId: DomainId) =>
      management().instances.update({ params: { instanceId }, payload: { primaryDomainId } }),
    show: (cache, instance) => {
      const marked = (domain: Domain) => ({
        ...domain,
        isPrimary: domain.id === instance.primaryDomain.id,
      });
      const { queryKey } = domainsQuery(instanceId);
      const domains = cache.getQueryData(queryKey) ?? [];
      cache.setQueryData(queryKey, (list) => list?.map(marked));
      for (const { id } of domains) {
        cache.setQueryData(domainQuery(id).queryKey, (domain) => domain && marked(domain));
      }
      cache.setQueryData(instancesQuery(instance.organizationId).queryKey, withItem(instance));
    },
    refresh: [["instances"], ["domains", instanceId], ["domain"]],
  });
  return useOneAtATime(instanceChangeKey(instanceId), makePrimary);
}

/** A list without the item that has this ID. */
const withoutItem =
  <Item extends { readonly id: string }>(id: Item["id"]) =>
  (list: readonly Item[] | undefined) =>
    list?.filter((item) => item.id !== id);

/** Runs a deletion. When there is nothing left to delete, an earlier one whose answer was lost did it. */
export async function deleted(deletion: Promise<unknown>) {
  try {
    await deletion;
  } catch (error) {
    if (!(error instanceof NotFoundError)) {
      throw error;
    }
  }
}

/** Deletes one of an Instance's Domains. */
export function useDeleteDomain({ id: domainId, instanceId }: Pick<Domain, "id" | "instanceId">) {
  const deletion = useChange({
    mutationKey: domainDeletionKey(instanceId, domainId),
    change: () => deleted(management().domains.delete({ params: { domainId } })),
    show: (cache) => {
      cache.setQueryData(domainsQuery(instanceId).queryKey, withoutItem(domainId));
    },
    refresh: [["domains", instanceId], ["instances"], ["domain", domainId]],
  });
  return useOneAtATime(instanceChangeKey(instanceId), deletion);
}

/** A deletion was not sent, because the Domains read right before did not confirm it. */
export class NotStartedError extends Error {
  override readonly name = "NotStartedError";
}

/** The API refused the name that the console had read, at `readAt`, as the Primary Domain's. */
export class NameRefusedError extends Error {
  override readonly name = "NameRefusedError";
  readonly readAt: number;
  constructor(readAt: number, cause: Error) {
    super("Another Domain is the primary one", { cause });
    this.readAt = readAt;
  }
}

/**
 * Deletes an Instance with everything in it, given the name of its Primary Domain. One that failed
 * halfway stays listed, and the same call finishes it.
 *
 * `onlyDomain` is the Domain that the User was told is the last one. The API cannot check that, so
 * the Domains are read right before: when it no longer holds, nothing is deleted and
 * `domainsQuery` has what they are now. One linked between that read and the deletion still goes.
 */
export function useDeleteInstance(
  { id: instanceId, organizationId }: Instance,
  onlyDomain?: DomainId,
) {
  const queryClient = useQueryClient();
  const { queryKey: namedBy } =
    onlyDomain === undefined ? instancesQuery(organizationId) : domainsQuery(instanceId);
  const change = async (confirm: string) => {
    if (onlyDomain !== undefined) {
      await expectOnlyDomain(queryClient, instanceId, onlyDomain);
    }
    try {
      await management().instances.delete({ params: { instanceId }, query: { confirm } });
    } catch (error) {
      if (error instanceof BadRequestError) {
        throw new NameRefusedError(queryClient.getQueryState(namedBy)?.dataUpdatedAt ?? 0, error);
      }
      throw error;
    }
  };
  const deletion = useChange({
    mutationKey: instanceDeletionKey(instanceId),
    change: (confirm: string) => deleted(change(confirm)),
    show: (cache) => {
      cache.setQueryData(instancesQuery(organizationId).queryKey, withoutItem(instanceId));
    },
    // Halfway, its Domains are no longer verified.
    refresh: [["instances", organizationId], ["domains", instanceId], ["domain"]],
  });
  return useOneAtATime(instanceChangeKey(instanceId), deletion);
}

/**
 * Reads an Instance's Domains, and fails unless this one is both the only one and primary. It asks
 * the API itself: a query could share a read that began earlier, or wait for a connection.
 */
async function expectOnlyDomain(cache: QueryClient, instanceId: InstanceId, domainId: DomainId) {
  const { queryKey } = domainsQuery(instanceId);
  // An older read that ends later would hide this one.
  await cache.cancelQueries({ queryKey });
  let domains: readonly Domain[];
  try {
    domains = await everyDomain(instanceId);
  } catch (error) {
    if (error instanceof UnauthorizedError || error instanceof NotFoundError) {
      throw error;
    }
    throw new NotStartedError("Haku could not read the Domains", { cause: error });
  }
  cache.setQueryData(queryKey, domains);
  const [only, ...others] = domains;
  if (only?.id !== domainId || !only.isPrimary || others.length > 0) {
    throw new NotStartedError("The Domain is not the only one");
  }
}

/**
 * How far this page's deletion of an Instance, or of one of its Domains, has come, or `undefined`
 * when it never asked for one. What is gone after that was deleted, and is not an unknown address.
 */
export function useDeletion(instanceId: InstanceId | undefined, domainId?: DomainId) {
  const mutationKey =
    instanceId &&
    (domainId === undefined
      ? instanceDeletionKey(instanceId)
      : domainDeletionKey(instanceId, domainId));
  return useMutationState({
    // Without a key, the filter would match every change.
    filters: { mutationKey: mutationKey ?? ["no-deletion"] },
    select: ({ state }) => state.status,
  }).at(-1);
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

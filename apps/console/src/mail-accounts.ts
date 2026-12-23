/** The Mail Accounts of an Instance: reading them a page at a time, and changing them. */
import { defaultPageSize } from "@haku/contract/lists";
import type { InstanceId, MailAccountId } from "@haku/id";
import { NotFoundError, ServerError, UnavailableError } from "@haku/sdk/errors";
import type { Domain, MailAccount, MailAccountStorageQuota } from "@haku/sdk/management";
import {
  type QueryClient,
  onlineManager,
  queryOptions,
  skipToken,
  useQueryClient,
} from "@tanstack/react-query";

import { management } from "./api";
import { mailHostnameOf } from "./mail-hostname";
import { deleted, storageQuotaQuery, useChange, useOneAtATime } from "./queries";

/** Which Mail Accounts to read. Without a cursor, it is the first page. */
export type MailAccountPageRequest = {
  /** What their addresses start with, if they are searched. */
  readonly prefix: string | undefined;
  readonly cursor: string | undefined;
};

/** One page of Mail Accounts, sorted by address. */
export type MailAccountPage = {
  readonly mailAccounts: readonly MailAccount[];
  readonly nextCursor: string | null;
  /** Those in `createdMailAccountsQuery` when the read began. Without them, it can be too old. */
  readonly readAfterCreating: readonly MailAccountId[];
};

/** What the queries of all pages of an Instance's Mail Accounts begin with. */
export const mailAccountsKey = (instanceId: InstanceId) => ["mail-accounts", instanceId];

/**
 * The Mail Accounts created here in an Instance, newest first. Only the API knows on which page one
 * belongs, so this has those that a page read earlier cannot show. Nothing reads it from the API.
 */
export const createdMailAccountsQuery = (instanceId: InstanceId) =>
  queryOptions<readonly MailAccount[]>({
    queryKey: ["created-mail-accounts", instanceId],
    queryFn: skipToken,
  });

/** One page of an Instance's Mail Accounts. It is empty only when no other page follows. */
export const mailAccountsQuery = (instanceId: InstanceId, request: MailAccountPageRequest) =>
  queryOptions({
    queryKey: [...mailAccountsKey(instanceId), request],
    queryFn: async ({ client }): Promise<MailAccountPage> => {
      const created = client.getQueryData(createdMailAccountsQuery(instanceId).queryKey) ?? [];
      const { prefix } = request;
      const read = (cursor: string | undefined) =>
        management().mailAccounts.list({
          params: { instanceId },
          query: {
            limit: defaultPageSize,
            ...(prefix !== undefined && { prefix }),
            ...(cursor !== undefined && { cursor }),
          },
        });
      let page = await read(request.cursor);
      // The API leaves out Mail Accounts whose deletion has not finished, which can be all of them.
      while (page.data.length === 0 && page.nextCursor !== null) {
        page = await read(page.nextCursor);
      }
      return {
        mailAccounts: page.data,
        nextCursor: page.nextCursor,
        readAfterCreating: created.map(({ id }) => id),
      };
    },
  });

/**
 * Ends the time that Mail Accounts are shown for having been created here, once the API has put
 * them on a page. From then on only the API says whether they exist.
 */
export const retireCreated = (cache: QueryClient, instanceId: InstanceId, page: MailAccountPage) =>
  cache.setQueryData(createdMailAccountsQuery(instanceId).queryKey, (created) =>
    created?.filter(({ address }) => !hasAddress(page, address)),
  );

/** Changes the Mail Accounts of an Instance everywhere in the cache. */
function rewrite(
  cache: QueryClient,
  instanceId: InstanceId,
  change: (mailAccounts: readonly MailAccount[]) => readonly MailAccount[],
) {
  cache.setQueryData(
    createdMailAccountsQuery(instanceId).queryKey,
    (created) => created && change(created),
  );
  cache.setQueriesData<MailAccountPage>(
    { queryKey: mailAccountsKey(instanceId) },
    (page) => page && { ...page, mailAccounts: change(page.mailAccounts) },
  );
}

/** Takes the Mail Accounts that no longer exist out of everything in the cache. */
const forget = (
  cache: QueryClient,
  instanceId: InstanceId,
  isGone: (mailAccount: MailAccount) => boolean,
) =>
  rewrite(cache, instanceId, (mailAccounts) =>
    mailAccounts.filter((mailAccount) => !isGone(mailAccount)),
  );

/** Shows a new default on the Mail Accounts of an Instance that have no limit of their own. */
export const showDefaultLimit = (
  cache: QueryClient,
  instanceId: InstanceId,
  defaultBytes: string | null,
) =>
  rewrite(cache, instanceId, (mailAccounts) =>
    mailAccounts.map((mailAccount) => ({
      ...mailAccount,
      storageQuota: {
        ...mailAccount.storageQuota,
        effectiveLimitBytes: mailAccount.storageQuota.limitBytes ?? defaultBytes,
      },
    })),
  );

/** The browser had no connection, so the request was never sent. */
export class OfflineError extends Error {
  override readonly name = "OfflineError";
}

/** Whether a failure leaves open if the API made the change: no usable answer came. */
export const isUnconfirmed = (error: unknown) =>
  error instanceof UnavailableError || error instanceof ServerError;

/**
 * Makes one change at a time to an Instance's Mail Accounts, as `useChange` does. `mutate` does
 * nothing while another runs. Offline, it fails with an `OfflineError` and sends nothing.
 */
function useMailAccountChange<Input, Output>(
  instanceId: InstanceId,
  {
    change,
    show,
  }: {
    readonly change: (input: Input) => Promise<Output>;
    readonly show: (cache: QueryClient, confirmed: Output) => void;
  },
) {
  const mutationKey = ["change-mail-account", instanceId];
  const mutation = useChange({
    mutationKey,
    change: async (input: Input) => {
      // Not even tried, as the console's reads are not: a failure could not tell whether it was sent.
      if (!onlineManager.isOnline()) {
        throw new OfflineError("The browser is offline");
      }
      return change(input);
    },
    show,
    // Deleting one frees storage of the Instance. The Instances too: when this one is gone, their
    // list says so.
    refresh: [mailAccountsKey(instanceId), storageQuotaQuery(instanceId).queryKey, ["instances"]],
  });
  return useOneAtATime(mutationKey, mutation);
}

/** No usable answer came, so the API may or may not have created the Mail Account. */
export class UnconfirmedCreationError extends Error {
  override readonly name = "UnconfirmedCreationError";
  /** Whether the address exists now, or undefined when that could not be read either. */
  readonly exists: boolean | undefined;
  constructor(exists: boolean | undefined, cause: unknown) {
    super("The creation of the Mail Account was not confirmed", { cause });
    this.exists = exists;
  }
}

/** Whether a page has a Mail Account with this address. */
export const hasAddress = (page: MailAccountPage, address: string) =>
  page.mailAccounts.some((mailAccount) => mailAccount.address === address);

/** Reads whether an Instance has a Mail Account with this address, if Haku answers. */
async function readExists(instanceId: InstanceId, address: string): Promise<boolean | undefined> {
  try {
    const { data } = await management().mailAccounts.list({
      params: { instanceId },
      query: { prefix: address },
    });
    return data.some((mailAccount) => mailAccount.address === address);
  } catch (error) {
    if (isUnconfirmed(error)) {
      return undefined;
    }
    throw error;
  }
}

/** The address of a Mail Account to create: the part before the @, and the Domain after it. */
type NewAddress = { readonly localPart: string; readonly domain: Domain };

/** A Mail Account to create. */
export type NewMailAccount = NewAddress & {
  /** Its own limit, or `null` for the Instance's default. */
  readonly storageLimitBytes: string | null;
};

/** The address that a new Mail Account would have. */
export const addressOf = ({ localPart, domain }: NewAddress) =>
  `${localPart.trim()}@${domain.name}`;

/**
 * A generated password with what a mail app needs beside it. Keep it only in the state of the
 * component that opens the dialog. A mutation must not return it, because the mutation cache keeps
 * what a mutation returns.
 */
export type NewPassword = {
  readonly address: string;
  readonly password: string;
  /** The server's name, which the Domain's MX record has. */
  readonly hostname: string | undefined;
};

/** Creates a Mail Account, and hands it with its password to `onCreated`. */
export const useCreateMailAccount = (
  instanceId: InstanceId,
  onCreated: (password: NewPassword, created: MailAccount) => void,
) =>
  useMailAccountChange(instanceId, {
    change: async (answers: NewMailAccount) => {
      const asked = addressOf(answers);
      const { password, ...created } = await management()
        .mailAccounts.create({
          params: { instanceId },
          payload: { address: asked, storageLimitBytes: answers.storageLimitBytes },
        })
        .catch(async (error: unknown) => {
          throw isUnconfirmed(error)
            ? new UnconfirmedCreationError(await readExists(instanceId, asked), error)
            : error;
        });
      const hostname = mailHostnameOf(answers.domain);
      onCreated({ address: created.address, password, hostname }, created);
      // Without the password: the caches keep what is returned.
      return created;
    },
    show: (cache, created) => {
      // One that had this address before was deleted elsewhere, or the API would have refused.
      forget(cache, instanceId, ({ address }) => address === created.address);
      cache.setQueryData(createdMailAccountsQuery(instanceId).queryKey, (earlier = []) => [
        created,
        ...earlier,
      ]);
    },
  });

/**
 * Has a request about a Mail Account take it out of the lists too, when the API answers that it no
 * longer exists.
 */
function useForgetWhenGone({ id, instanceId }: MailAccount) {
  const queryClient = useQueryClient();
  return async <Answer>(request: Promise<Answer>) => {
    try {
      return await request;
    } catch (error) {
      if (error instanceof NotFoundError) {
        // An older read that ends later would bring it back. The failure has the page read again.
        await queryClient.cancelQueries({ queryKey: mailAccountsKey(instanceId) });
        forget(queryClient, instanceId, (mailAccount) => mailAccount.id === id);
      }
      throw error;
    }
  };
}

/**
 * Gives a Mail Account a limit of its own, in bytes, or with `null` its Instance's default. When it
 * no longer exists, it also goes from the lists.
 */
export function useChangeMailAccountLimit(mailAccount: MailAccount) {
  const { id, instanceId } = mailAccount;
  const forgetWhenGone = useForgetWhenGone(mailAccount);
  return useMailAccountChange<string | null, MailAccountStorageQuota>(instanceId, {
    change: (limitBytes) =>
      forgetWhenGone(
        management().storageQuotas.updateMailAccount({
          params: { mailAccountId: id },
          payload: { limitBytes },
        }),
      ),
    show: (cache, storageQuota) =>
      rewrite(cache, instanceId, (mailAccounts) =>
        mailAccounts.map((other) => (other.id === id ? { ...other, storageQuota } : other)),
      ),
  });
}

/**
 * Replaces a Mail Account's password, and hands the new one to `onReset`. When the Mail Account no
 * longer exists, it also goes from the lists.
 */
export function useResetPassword(mailAccount: MailAccount, onReset: (password: string) => void) {
  const forgetWhenGone = useForgetWhenGone(mailAccount);
  return useMailAccountChange<void, void>(mailAccount.instanceId, {
    change: async () => {
      const { password } = await forgetWhenGone(
        management().mailAccounts.resetPassword({ params: { mailAccountId: mailAccount.id } }),
      );
      // Not returned: the caches keep what is.
      onReset(password);
    },
    // No list shows anything about a password.
    show: () => {},
  });
}

/** Deletes a Mail Account. One that no longer exists counts as deleted. */
export const useDeleteMailAccount = ({ id, instanceId }: MailAccount) =>
  useMailAccountChange<void, MailAccountId>(instanceId, {
    change: async () => {
      await deleted(management().mailAccounts.delete({ params: { mailAccountId: id } }));
      return id;
    },
    show: (cache, gone) => forget(cache, instanceId, (mailAccount) => mailAccount.id === gone),
  });

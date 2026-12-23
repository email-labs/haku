/** Changing the limits of an Instance: its own, and the default for its Mail Accounts. */
import type { InstanceId } from "@haku/id";
import { BillingManagedError } from "@haku/sdk/errors";
import type { InstanceStorageQuota, InstanceStorageQuotaSettings } from "@haku/sdk/management";
import { useQueryClient } from "@tanstack/react-query";

import { management } from "./api";
import { mailAccountsKey, showDefaultLimit } from "./mail-accounts";
import { storageQuotaQuery, useChange, useOneAtATime } from "./queries";

/**
 * Changes an Instance's limit, the default for its Mail Accounts, or both. It does nothing while
 * another such change runs.
 */
export function useUpdateStorageQuota(instanceId: InstanceId) {
  const queryClient = useQueryClient();
  const mutationKey = ["update-storage-quota", instanceId];
  const { queryKey } = storageQuotaQuery(instanceId);
  const update = useChange<InstanceStorageQuotaSettings, InstanceStorageQuota>({
    mutationKey,
    change: async (payload) => {
      try {
        return await management().storageQuotas.updateInstance({ params: { instanceId }, payload });
      } catch (error) {
        if (error instanceof BillingManagedError) {
          // Confirmed by the refusal, so it holds even if the limits cannot be read again.
          await queryClient.cancelQueries({ queryKey });
          queryClient.setQueryData(
            queryKey,
            (storageQuota) => storageQuota && { ...storageQuota, billingManaged: true },
          );
        }
        throw error;
      }
    },
    show: (cache, storageQuota) => {
      cache.setQueryData(queryKey, storageQuota);
      showDefaultLimit(cache, instanceId, storageQuota.mailAccountDefaultBytes);
    },
    // The Instances too: when this one is gone, their list says so.
    refresh: [queryKey, mailAccountsKey(instanceId), ["instances"]],
  });
  return useOneAtATime(mutationKey, update);
}

/** Effect client derived from the Storage Quota management API. */

import { Effect, Redacted } from "effect";
import { HttpApiClient, HttpApiMiddleware } from "effect/http-api";

import { overManagementTransport } from "./management-transport";
import {
  StorageQuotaAuthorization,
  instanceStorageQuotaUpdate,
  storageQuotaApi,
} from "@haku/contract/storage-quotas";

type InstanceUpdate = typeof instanceStorageQuotaUpdate.Type;
const makeClient = (origin: URL) => HttpApiClient.make(storageQuotaApi, { baseUrl: origin });
type Client = Effect.Success<ReturnType<typeof makeClient>>["storageQuotas"];

/** Creates the Effect operations for Storage Quota administration. */
export function storageQuotaEffects(origin: URL, token: Redacted.Redacted<string>) {
  const authorize = HttpApiMiddleware.layerClientSecurity(
    StorageQuotaAuthorization,
    "bearer",
    Effect.succeed(token),
  );

  function send<A, E>(operation: (client: Client) => Effect.Effect<A, E>) {
    return Effect.flatMap(makeClient(origin), (client) => operation(client.storageQuotas)).pipe(
      (call) => overManagementTransport(call, authorize),
    );
  }

  return {
    readInstance: (instanceId: string) =>
      send((client) => client.readInstance({ params: { instanceId } })),
    updateInstance: (instanceId: string, settings: InstanceUpdate) =>
      send((client) => client.updateInstance({ params: { instanceId }, payload: settings })),
    readMailAccount: (instanceId: string, address: string) =>
      send((client) => client.readMailAccount({ params: { instanceId, address } })),
    updateMailAccount: (instanceId: string, address: string, limitBytes: string | null) =>
      send((client) =>
        client.updateMailAccount({ params: { instanceId, address }, payload: { limitBytes } }),
      ),
  };
}

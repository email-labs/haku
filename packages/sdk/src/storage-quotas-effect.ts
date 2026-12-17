/** Effect client derived from the Storage Quota management API. */

import { Effect, Redacted, Schema } from "effect";
import { HttpApiClient, HttpApiMiddleware } from "effect/http-api";

import { overManagementTransport } from "./management-transport";
import {
  StorageQuotaAuthorization,
  instanceStorageQuota,
  instanceStorageQuotaUpdate,
  mailAccountStorageQuota,
  storageQuotaApi,
  storageQuotaRequest,
  storageQuotaUpdated,
} from "@haku/contract/storage-quotas";

type InstanceUpdate = typeof instanceStorageQuotaUpdate.Type;
type StorageQuotaRequest = typeof storageQuotaRequest.Type;

/** Creates the Effect operations for Storage Quota administration. */
export function storageQuotaEffects(origin: URL, token: Redacted.Redacted<string>) {
  const authorize = HttpApiMiddleware.layerClientSecurity(
    StorageQuotaAuthorization,
    "bearer",
    Effect.succeed(token),
  );

  function send<A>(payload: StorageQuotaRequest, schema: Schema.Codec<A, unknown>) {
    return Effect.gen(function* () {
      const client = yield* HttpApiClient.make(storageQuotaApi, { baseUrl: origin });
      const response = yield* client.storageQuotas.manage({ payload });
      return yield* Schema.decodeUnknownEffect(schema)(response);
    }).pipe((call) => overManagementTransport(call, authorize));
  }
  return {
    /** Reports Instance usage, the Instance limit and the Mail Account default. */
    readInstance: (instanceId: string) =>
      send({ action: "readInstance", instanceId }, instanceStorageQuota),
    /** Updates the supplied Instance settings. Null clears a limit. */
    updateInstance: (instanceId: string, settings: InstanceUpdate) =>
      send({ action: "updateInstance", instanceId, settings }, storageQuotaUpdated),
    /** Reports Mail Account usage, its override and its effective limit. */
    readMailAccount: (instanceId: string, address: string) =>
      send({ action: "readMailAccount", instanceId, address }, mailAccountStorageQuota),
    /** Sets a Mail Account override. Null restores the Instance default. */
    updateMailAccount: (instanceId: string, address: string, limitBytes: string | null) =>
      send({ action: "updateMailAccount", instanceId, address, limitBytes }, storageQuotaUpdated),
  };
}

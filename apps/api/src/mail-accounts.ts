/** Lists, creates, reads and deletes Mail Accounts for a caller, and resets their passwords. */

import type { listQuery } from "@haku/contract/lists";
import { mailAccountAddress, type mailAccountCreate } from "@haku/contract/mail-accounts";
import { managementApi } from "@haku/contract/management-api";
import { Conflict, NotFound, ServerError, Unavailable } from "@haku/contract/problems";
import { storageBytes } from "@haku/contract/storage-quotas";
import { type InstanceId, MailAccountId } from "@haku/id";
import { and, asc, eq, gt, sql } from "drizzle-orm";
import { Effect, Redacted, Schema } from "effect";
import { SecureRandom } from "effect/crypto";
import { Base64Url } from "effect/encoding";
import { FetchHttpClient, HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";
import { HttpApiBuilder } from "effect/http-api";

import { ownedByCaller } from "./caller";
import type { controlPlaneConfig } from "./config";
import { Registry } from "./database";
import { operationFailed } from "./failures";
import { page } from "./lists";
import { domains, instances, mailAccounts, mailAccountStorageLimits } from "./schema";
import { readStorageUsage } from "./storage-quotas";

type ComputeConfig = Effect.Success<typeof controlPlaneConfig>;

type MailAccountListQuery = Schema.Struct.Type<typeof listQuery> & {
  readonly prefix?: string;
};

type MailAccountCreatePayload = typeof mailAccountCreate.Type;

/** Random bytes in a generated Mail Account password (192 bits, 32 base64url chars). */
const generatedPasswordBytes = 24;

const domainNotAdmitted = () =>
  new Conflict({
    detail: "This Domain is not admitted to this Instance",
  });

const mailAccountAlreadyExists = (existingId: MailAccountId) =>
  new Conflict({
    detail: "This Instance already has a Mail Account with this address",
    existingId,
  });

const canonicalizeAddress = (rawAddress: string) => {
  const separator = rawAddress.lastIndexOf("@");
  const localPart = rawAddress.slice(0, separator);
  const domain = rawAddress.slice(separator + 1).toLowerCase();
  return { address: `${localPart}@${domain}`, domain };
};

const canonicalizePrefix = (rawPrefix: string) => {
  const separator = rawPrefix.lastIndexOf("@");
  if (separator === -1) {
    return rawPrefix;
  }
  return rawPrefix.slice(0, separator + 1) + rawPrefix.slice(separator + 1).toLowerCase();
};

const escapeLikePattern = (value: string) => value.replace(/[\\%_]/g, "\\$&");

const computeUnavailable = (failure: { readonly _tag: string }) =>
  Effect.logWarning("Compute was unavailable during Mail Account operation").pipe(
    Effect.annotateLogs({ event: "mail_account_compute_unavailable", failure: failure._tag }),
    Effect.andThen(Effect.fail(new Unavailable())),
  );

const provisionMailAccountOnCompute = Effect.fn("provisionMailAccountOnCompute")(function* (
  config: ComputeConfig,
  {
    instanceId,
    id,
    address,
    password,
    replacePassword,
  }: {
    readonly instanceId: InstanceId;
    readonly id: MailAccountId;
    readonly address: string;
    readonly password: Redacted.Redacted<string>;
    readonly replacePassword: boolean;
  },
) {
  const client = yield* HttpClient.HttpClient;
  const request = yield* HttpClientRequest.post(
    new URL("/internal/mail-accounts", config.computeUrl),
  ).pipe(
    HttpClientRequest.bearerToken(config.secret),
    HttpClientRequest.bodyJson({
      instance_id: instanceId,
      id,
      address,
      password: Redacted.value(password),
      replace_password: replacePassword,
    }),
  );
  const response = yield* client
    .execute(request)
    .pipe(
      Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
      Effect.timeout("30 seconds"),
    );
  if (response.status === 404 || response.status === 412) {
    return yield* domainNotAdmitted();
  }
  if (response.status !== 200 && response.status !== 201) {
    yield* Effect.logWarning("Compute refused to provision Mail Account").pipe(
      Effect.annotateLogs({
        event: "mail_account_provision_unavailable",
        status: response.status,
      }),
    );
    return yield* new Unavailable();
  }
  return yield* HttpClientResponse.schemaBodyJson(
    Schema.Struct({ created: Schema.Boolean, id: MailAccountId.schema }),
  )(response);
});

const resetMailAccountPasswordOnCompute = Effect.fn("resetMailAccountPasswordOnCompute")(function* (
  config: ComputeConfig,
  {
    instanceId,
    id,
    address,
    password,
  }: {
    readonly instanceId: InstanceId;
    readonly id: MailAccountId;
    readonly address: string;
    readonly password: Redacted.Redacted<string>;
  },
) {
  const client = yield* HttpClient.HttpClient;
  const request = yield* HttpClientRequest.post(
    new URL("/internal/mail-accounts/password-reset", config.computeUrl),
  ).pipe(
    HttpClientRequest.bearerToken(config.secret),
    HttpClientRequest.bodyJson({
      instance_id: instanceId,
      id,
      address,
      password: Redacted.value(password),
    }),
  );
  const response = yield* client
    .execute(request)
    .pipe(
      Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
      Effect.timeout("30 seconds"),
    );
  if (response.status === 404) {
    return yield* new NotFound();
  }
  if (response.status !== 204) {
    yield* Effect.logWarning("Compute refused to reset Mail Account password").pipe(
      Effect.annotateLogs({
        event: "mail_account_password_reset_unavailable",
        status: response.status,
      }),
    );
    return yield* new Unavailable();
  }
});

const removeMailAccountOnCompute = Effect.fn("removeMailAccountOnCompute")(function* (
  config: ComputeConfig,
  {
    instanceId,
    id,
    address,
  }: { readonly instanceId: InstanceId; readonly id: MailAccountId; readonly address: string },
) {
  const client = yield* HttpClient.HttpClient;
  const request = yield* HttpClientRequest.post(
    new URL("/internal/mail-accounts/remove", config.computeUrl),
  ).pipe(
    HttpClientRequest.bearerToken(config.secret),
    HttpClientRequest.bodyJson({ instance_id: instanceId, id, address }),
  );
  const response = yield* client
    .execute(request)
    .pipe(
      Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
      Effect.timeout("30 seconds"),
    );
  if (response.status !== 204) {
    yield* Effect.logWarning("Compute refused to remove Mail Account").pipe(
      Effect.annotateLogs({
        event: "mail_account_removal_unavailable",
        mail_account_id: id,
        status: response.status,
      }),
    );
    return yield* new Unavailable();
  }
});

const readMailAccountsStorageUsage = Effect.fn("readMailAccountsStorageUsage")(function* (
  config: ComputeConfig,
  instanceId: InstanceId,
  addresses: readonly string[],
) {
  if (addresses.length === 0) {
    return {} as Record<string, string>;
  }
  const client = yield* HttpClient.HttpClient;
  const request = yield* HttpClientRequest.post(
    new URL("/internal/storage-usage/mail-accounts", config.computeUrl),
  ).pipe(
    HttpClientRequest.bearerToken(config.secret),
    HttpClientRequest.bodyJson({ instance_id: instanceId, addresses }),
  );
  const response = yield* client
    .execute(request)
    .pipe(
      Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
      Effect.timeout("30 seconds"),
    );
  if (response.status === 404) {
    return yield* new NotFound();
  }
  if (response.status !== 200) {
    yield* Effect.logWarning("Compute refused to report Mail Accounts storage usage").pipe(
      Effect.annotateLogs({
        event: "mail_accounts_storage_usage_unavailable",
        status: response.status,
      }),
    );
    return yield* new Unavailable();
  }
  const body = yield* HttpClientResponse.schemaBodyJson(
    Schema.Struct({ usage_bytes: Schema.Record(Schema.String, storageBytes) }),
  )(response);
  return body.usage_bytes;
});

const readOwnedInstance = Effect.fn("readOwnedInstanceForMailAccounts")(function* (
  instanceId: InstanceId,
) {
  const registry = yield* Registry;
  const [found] = yield* registry
    .select({
      id: instances.id,
      mailAccountStorageDefaultBytes: instances.mailAccountStorageDefaultBytes,
    })
    .from(instances)
    .where(and(eq(instances.id, instanceId), yield* ownedByCaller(instances.organizationId)));
  if (found === undefined) {
    return yield* new NotFound();
  }
  return found;
});

const storageQuotaOf = (
  defaultBytes: bigint | null,
  overrideBytes: bigint | null,
  usageBytes: string,
) => {
  const limitBytes = overrideBytes?.toString() ?? null;
  return {
    limitBytes,
    effectiveLimitBytes: limitBytes ?? defaultBytes?.toString() ?? null,
    usageBytes,
  };
};

const findExistingMailAccount = Effect.fn("findExistingMailAccount")(function* (
  instanceId: InstanceId,
  address: string,
) {
  const registry = yield* Registry;
  const [existing] = yield* registry
    .select({ id: mailAccounts.id })
    .from(mailAccounts)
    .where(and(eq(mailAccounts.instanceId, instanceId), eq(mailAccounts.address, address)));
  return existing;
});

const commitMailAccount = Effect.fn("commitMailAccount")(function* ({
  id,
  instanceId,
  address,
  domain,
  storageLimitBytes,
}: {
  readonly id: MailAccountId;
  readonly instanceId: InstanceId;
  readonly address: string;
  readonly domain: string;
  readonly storageLimitBytes: string | null | undefined;
}) {
  const registry = yield* Registry;
  return yield* registry.transaction((transaction) =>
    Effect.gen(function* () {
      // Locked against deletion of the Domain, which is refused once this Mail Account exists.
      const [admitted] = yield* transaction
        .select({ name: domains.name })
        .from(domains)
        .where(and(eq(domains.name, domain), eq(domains.instanceId, instanceId)))
        .for("share");
      if (admitted === undefined) {
        return yield* domainNotAdmitted();
      }
      const [inserted] = yield* transaction
        .insert(mailAccounts)
        .values({ id, instanceId, address, domain })
        .onConflictDoNothing({ target: [mailAccounts.instanceId, mailAccounts.address] })
        .returning({ id: mailAccounts.id });
      if (inserted === undefined) {
        const [existing] = yield* transaction
          .select({ id: mailAccounts.id })
          .from(mailAccounts)
          .where(and(eq(mailAccounts.instanceId, instanceId), eq(mailAccounts.address, address)));
        if (existing !== undefined) {
          return yield* mailAccountAlreadyExists(existing.id);
        }
        return yield* new ServerError();
      }
      if (storageLimitBytes !== undefined && storageLimitBytes !== null) {
        const bytes = BigInt(storageLimitBytes);
        yield* transaction
          .insert(mailAccountStorageLimits)
          .values({ mailAccountId: inserted.id, bytes })
          .onConflictDoUpdate({
            target: mailAccountStorageLimits.mailAccountId,
            set: { bytes },
          });
      } else if (storageLimitBytes === null) {
        yield* transaction
          .delete(mailAccountStorageLimits)
          .where(eq(mailAccountStorageLimits.mailAccountId, inserted.id));
      }
      return inserted.id;
    }),
  );
});

/** Lists an Instance's Mail Accounts, ordered by address, with live storage usage from Compute. */
export const listMailAccounts = Effect.fn("listMailAccounts")(function* (
  config: ComputeConfig,
  instanceId: InstanceId,
  query: MailAccountListQuery,
) {
  const registry = yield* Registry;
  const instance = yield* readOwnedInstance(instanceId);
  const likePattern =
    query.prefix === undefined
      ? undefined
      : `${escapeLikePattern(canonicalizePrefix(query.prefix))}%`;

  const paged = yield* page(query, {
    key: mailAccountAddress,
    read: (after, count) =>
      registry
        .select({
          id: mailAccounts.id,
          instanceId: mailAccounts.instanceId,
          address: mailAccounts.address,
          overrideBytes: mailAccountStorageLimits.bytes,
        })
        .from(mailAccounts)
        .leftJoin(
          mailAccountStorageLimits,
          eq(mailAccountStorageLimits.mailAccountId, mailAccounts.id),
        )
        .where(
          and(
            eq(mailAccounts.instanceId, instanceId),
            after === undefined ? undefined : gt(mailAccounts.address, after),
            likePattern === undefined
              ? undefined
              : sql`${mailAccounts.address} LIKE ${likePattern} ESCAPE '\\'`,
          ),
        )
        .orderBy(asc(mailAccounts.address))
        .limit(count),
    keyOf: ({ address }) => address,
  });

  const usageByAddress = yield* readMailAccountsStorageUsage(
    config,
    instanceId,
    paged.data.map((row) => row.address),
  );

  const data = yield* Effect.forEach(paged.data, (row) =>
    Effect.gen(function* () {
      const usageBytes = usageByAddress[row.address];
      if (usageBytes === undefined) {
        // Its deletion is running or failed halfway, so the registry still has it but Compute not.
        yield* Effect.logWarning("Left out a Mail Account that Compute does not have").pipe(
          Effect.annotateLogs({
            event: "mail_account_missing_usage",
            mail_account_id: row.id,
          }),
        );
        return [];
      }
      return [
        {
          id: row.id,
          instanceId: row.instanceId,
          address: row.address,
          status: "active" as const,
          storageQuota: storageQuotaOf(
            instance.mailAccountStorageDefaultBytes,
            row.overrideBytes,
            usageBytes,
          ),
        },
      ];
    }),
  );

  return { data: data.flat(), nextCursor: paged.nextCursor };
});

/**
 * Creates a Mail Account on an admitted Domain of the Instance and returns its generated password
 * once. Provisions Compute before indexing in the registry so uncommitted accounts never appear
 * in lists, and retries after a half-failed create replace the unseen password on Compute.
 */
export const createMailAccount = Effect.fn("createMailAccount")(function* (
  config: ComputeConfig,
  instanceId: InstanceId,
  payload: MailAccountCreatePayload,
) {
  const registry = yield* Registry;
  const random = yield* SecureRandom.SecureRandom;
  const instance = yield* readOwnedInstance(instanceId);
  const { address, domain } = canonicalizeAddress(payload.address);

  const [admitted] = yield* registry
    .select({ name: domains.name })
    .from(domains)
    .where(and(eq(domains.name, domain), eq(domains.instanceId, instanceId)));
  if (admitted === undefined) {
    return yield* domainNotAdmitted();
  }

  const existing = yield* findExistingMailAccount(instanceId, address);
  if (existing !== undefined) {
    return yield* mailAccountAlreadyExists(existing.id);
  }

  const candidateId = yield* Effect.sync(MailAccountId.make);
  const password = Redacted.make(
    Base64Url.encode(yield* random.randomBytes(generatedPasswordBytes)),
  );

  let provisioned = yield* provisionMailAccountOnCompute(config, {
    instanceId,
    id: candidateId,
    address,
    password,
    replacePassword: false,
  });

  if (!provisioned.created) {
    const raced = yield* findExistingMailAccount(instanceId, address);
    if (raced !== undefined) {
      return yield* mailAccountAlreadyExists(raced.id);
    }
    // Compute has the account from an earlier attempt that failed before the registry committed,
    // so the caller never saw its password. Replace it with the password we are about to return.
    provisioned = yield* provisionMailAccountOnCompute(config, {
      instanceId,
      id: candidateId,
      address,
      password,
      replacePassword: true,
    });
  }

  const id = yield* commitMailAccount({
    id: provisioned.id,
    instanceId,
    address,
    domain,
    storageLimitBytes: payload.storageLimitBytes,
  });

  const overrideBytes =
    payload.storageLimitBytes === undefined || payload.storageLimitBytes === null
      ? null
      : BigInt(payload.storageLimitBytes);

  return {
    id,
    instanceId,
    address,
    status: "active" as const,
    storageQuota: storageQuotaOf(instance.mailAccountStorageDefaultBytes, overrideBytes, "0"),
    password: Redacted.value(password),
  };
});

/** Reads a Mail Account, its status and its Storage Quota usage and limits. */
export const readMailAccount = Effect.fn("readMailAccount")(function* (
  config: ComputeConfig,
  mailAccountId: MailAccountId,
) {
  const registry = yield* Registry;
  const [found] = yield* registry
    .select({
      id: mailAccounts.id,
      instanceId: mailAccounts.instanceId,
      address: mailAccounts.address,
      defaultBytes: instances.mailAccountStorageDefaultBytes,
      overrideBytes: mailAccountStorageLimits.bytes,
    })
    .from(mailAccounts)
    .innerJoin(instances, eq(mailAccounts.instanceId, instances.id))
    .leftJoin(mailAccountStorageLimits, eq(mailAccountStorageLimits.mailAccountId, mailAccounts.id))
    .where(and(eq(mailAccounts.id, mailAccountId), yield* ownedByCaller(instances.organizationId)));
  if (found === undefined) {
    return yield* new NotFound();
  }
  const usageBytes = yield* readStorageUsage(config, found.instanceId, found.address);
  return {
    id: found.id,
    instanceId: found.instanceId,
    address: found.address,
    status: "active" as const,
    storageQuota: storageQuotaOf(found.defaultBytes, found.overrideBytes, usageBytes),
  };
});

/** Generates a new password for a Mail Account, updates Compute, and returns the password once. */
export const resetMailAccountPassword = Effect.fn("resetMailAccountPassword")(function* (
  config: ComputeConfig,
  mailAccountId: MailAccountId,
) {
  const registry = yield* Registry;
  const random = yield* SecureRandom.SecureRandom;
  const [found] = yield* registry
    .select({
      instanceId: mailAccounts.instanceId,
      address: mailAccounts.address,
    })
    .from(mailAccounts)
    .innerJoin(instances, eq(mailAccounts.instanceId, instances.id))
    .where(and(eq(mailAccounts.id, mailAccountId), yield* ownedByCaller(instances.organizationId)));
  if (found === undefined) {
    return yield* new NotFound();
  }
  const password = Redacted.make(
    Base64Url.encode(yield* random.randomBytes(generatedPasswordBytes)),
  );
  yield* resetMailAccountPasswordOnCompute(config, {
    instanceId: found.instanceId,
    id: mailAccountId,
    address: found.address,
    password,
  });
  return { password: Redacted.value(password) };
});

/**
 * Deletes a Mail Account, its mail and its storage limit. Compute removes it before the registry
 * forgets it, so a request that fails halfway can be repeated to finish, and its address stays
 * taken until then.
 */
export const deleteMailAccount = Effect.fn("deleteMailAccount")(function* (
  config: ComputeConfig,
  mailAccountId: MailAccountId,
) {
  const registry = yield* Registry;
  const [found] = yield* registry
    .select({
      id: mailAccounts.id,
      instanceId: mailAccounts.instanceId,
      address: mailAccounts.address,
    })
    .from(mailAccounts)
    .innerJoin(instances, eq(mailAccounts.instanceId, instances.id))
    .where(and(eq(mailAccounts.id, mailAccountId), yield* ownedByCaller(instances.organizationId)));
  if (found === undefined) {
    return yield* new NotFound();
  }
  yield* removeMailAccountOnCompute(config, found);
  // Its storage limit goes with it.
  yield* registry.delete(mailAccounts).where(eq(mailAccounts.id, found.id));
});

const mailAccountErrors = {
  EffectDrizzleQueryError: operationFailed,
  HttpClientError: computeUnavailable,
  HttpBodyError: operationFailed,
  TimeoutError: computeUnavailable,
};

const mailAccountReadErrors = { ...mailAccountErrors, SchemaError: operationFailed };

const mailAccountCreateErrors = { ...mailAccountReadErrors, SqlError: operationFailed };

/** Implements the Mail Accounts endpoints. */
export function mailAccountHandlers(config: ComputeConfig) {
  return HttpApiBuilder.group(managementApi, "mailAccounts", (handlers) =>
    handlers
      .handle("list", ({ params, query }) =>
        listMailAccounts(config, params.instanceId, query).pipe(
          Effect.catchTags(mailAccountReadErrors),
        ),
      )
      .handle("create", ({ params, payload }) =>
        createMailAccount(config, params.instanceId, payload).pipe(
          Effect.catchTags(mailAccountCreateErrors),
        ),
      )
      .handle("read", ({ params }) =>
        readMailAccount(config, params.mailAccountId).pipe(Effect.catchTags(mailAccountReadErrors)),
      )
      .handle("resetPassword", ({ params }) =>
        resetMailAccountPassword(config, params.mailAccountId).pipe(
          Effect.catchTags(mailAccountErrors),
        ),
      )
      .handle("delete", ({ params }) =>
        deleteMailAccount(config, params.mailAccountId).pipe(Effect.catchTags(mailAccountErrors)),
      ),
  );
}

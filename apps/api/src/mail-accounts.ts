/** Lists, creates, reads and deletes Mail Accounts for a caller, and resets their passwords. */

import type { listQuery } from "@haku/contract/lists";
import { mailAccountAddress, type mailAccountCreate } from "@haku/contract/mail-accounts";
import { managementApi } from "@haku/contract/management-api";
import { Conflict, InstanceIsDeleting, NotFound, ServerError } from "@haku/contract/problems";
import { storageBytes } from "@haku/contract/storage-quotas";
import { type InstanceId, MailAccountId } from "@haku/id";
import { and, asc, eq, gt, sql } from "drizzle-orm";
import { type Context, Effect, Redacted, Schema } from "effect";
import { SecureRandom } from "effect/crypto";
import { Base64Url } from "effect/encoding";
import { HttpApiBuilder } from "effect/http-api";

import { canonicalizeAddress, canonicalizeAddressPrefix } from "./addresses";
import { ownedByCaller, readOwnedInstance } from "./caller";
import {
  askCompute,
  callCompute,
  type ComputeConfig,
  computeErrors,
  missingOnCompute,
} from "./compute";
import { Registry } from "./database";
import { readDeletion, refuseDeletion, requireNotDeleted } from "./domains";
import { operationFailed } from "./failures";
import { page } from "./lists";
import { domains, instances, mailAccounts, mailAccountStorageLimits } from "./schema";
import { mailAccountQuota, readStorageUsage } from "./storage-quotas";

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

/**
 * Fails when the Instance's deletion has started or finished. Read it after the route was found
 * missing: a deletion marks the Instance in the transaction that removes its routes.
 */
const requireInstanceKept = Effect.fn("requireInstanceKept")(function* (
  registry: Pick<Context.Service.Shape<typeof Registry>, "select">,
  instanceId: InstanceId,
) {
  yield* requireNotDeleted(instanceId, yield* readDeletion(registry, instanceId));
});

const escapeLikePattern = (value: string) => value.replace(/[\\%_]/g, "\\$&");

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
  const registry = yield* Registry;
  return yield* askCompute(
    config,
    {
      path: "/internal/mail-accounts",
      body: {
        instance_id: instanceId,
        id,
        address,
        password: Redacted.value(password),
        replace_password: replacePassword,
      },
    },
    Schema.Struct({ created: Schema.Boolean, id: MailAccountId.schema }),
  ).pipe(
    Effect.catchTag("ComputeRefused", (refusal) =>
      Effect.gen(function* () {
        // A deletion can be behind any refusal: Compute answers 500 when the Instance's data went
        // after it had looked the route up.
        yield* requireInstanceKept(registry, instanceId);
        return yield* refusal.status === 404 || refusal.status === 412
          ? domainNotAdmitted()
          : refusal;
      }),
    ),
  );
});

const readMailAccountsStorageUsage = Effect.fn("readMailAccountsStorageUsage")(function* (
  config: ComputeConfig,
  instanceId: InstanceId,
  addresses: readonly string[],
) {
  if (addresses.length === 0) {
    const none: Readonly<Record<string, string>> = {};
    return none;
  }
  const { usage_bytes: usage } = yield* askCompute(
    config,
    {
      path: "/internal/storage-usage/mail-accounts",
      body: { instance_id: instanceId, addresses },
    },
    Schema.Struct({ usage_bytes: Schema.Record(Schema.String, storageBytes) }),
  ).pipe(Effect.catchTag("ComputeRefused", missingOnCompute));
  return usage;
});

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

const commitMailAccount = Effect.fn("commitMailAccount")(function* <E, R>({
  id,
  instanceId,
  address,
  domain,
  storageLimitBytes,
  beforeCommit,
}: {
  readonly id: MailAccountId;
  readonly instanceId: InstanceId;
  readonly address: string;
  readonly domain: string;
  readonly storageLimitBytes: string | null | undefined;
  /** Runs while no other create can commit this address. Its failure leaves the address free. */
  readonly beforeCommit: Effect.Effect<unknown, E, R>;
}) {
  const registry = yield* Registry;
  yield* registry.transaction((transaction) =>
    Effect.gen(function* () {
      // The lock that the insert's foreign key takes, so that a deletion which has finished is
      // found here. It lets one start, which the route's lock below settles. A stronger lock would
      // make deletions wait for `beforeCommit`.
      yield* requireNotDeleted(
        instanceId,
        yield* readDeletion(transaction, instanceId).for("key share"),
      );
      // Reserves the address: another create's insert waits here until this one commits or fails.
      const [inserted] = yield* transaction
        .insert(mailAccounts)
        .values({ id, instanceId, address, domain })
        .onConflictDoNothing()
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
      yield* beforeCommit;
      // Locked against deletion of the Domain, which is refused once this Mail Account exists, and
      // against the start of the Instance's deletion, which removes the route.
      const [admitted] = yield* transaction
        .select({ name: domains.name })
        .from(domains)
        .where(and(eq(domains.name, domain), eq(domains.instanceId, instanceId)))
        .for("share");
      if (admitted === undefined) {
        yield* requireInstanceKept(transaction, instanceId);
        return yield* domainNotAdmitted();
      }
      if (storageLimitBytes !== undefined && storageLimitBytes !== null) {
        yield* transaction
          .insert(mailAccountStorageLimits)
          .values({ mailAccountId: id, bytes: BigInt(storageLimitBytes) });
      }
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
      : `${escapeLikePattern(canonicalizeAddressPrefix(query.prefix))}%`;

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
          storageQuota: mailAccountQuota(
            usageBytes,
            instance.mailAccountStorageDefaultBytes,
            row.overrideBytes?.toString() ?? null,
          ),
        },
      ];
    }),
  );

  return { data: data.flat(), nextCursor: paged.nextCursor };
});

/**
 * Creates a Mail Account on an admitted Domain of the Instance and returns its generated password
 * once. Provisions Compute before indexing in the registry, so a create that failed halfway is
 * never listed and can be repeated. Of overlapping creates for one address, only the one that
 * commits in the registry succeeds, and no other changes the password it returns.
 *
 * Fails with `InstanceDeletionStarted` once the Instance's deletion has started, before Compute is
 * asked, and with `InstanceNotFound` when the deletion finishes meanwhile. What Compute stored for a
 * create that lost to a deletion goes with the Instance's data.
 */
export const createMailAccount = Effect.fn("createMailAccount")(function* (
  config: ComputeConfig,
  instanceId: InstanceId,
  payload: MailAccountCreatePayload,
) {
  const registry = yield* Registry;
  const random = yield* SecureRandom.SecureRandom;
  const instance = yield* readOwnedInstance(instanceId);
  yield* refuseDeletion(instanceId, instance);
  const { address, domain } = canonicalizeAddress(payload.address);

  const [admitted] = yield* registry
    .select({ name: domains.name })
    .from(domains)
    .where(and(eq(domains.name, domain), eq(domains.instanceId, instanceId)));
  if (admitted === undefined) {
    yield* requireInstanceKept(registry, instanceId);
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

  const provision = (replacePassword: boolean) =>
    provisionMailAccountOnCompute(config, {
      instanceId,
      id: candidateId,
      address,
      password,
      replacePassword,
    });

  const { id, created } = yield* provision(false);
  yield* commitMailAccount({
    id,
    instanceId,
    address,
    domain,
    storageLimitBytes: payload.storageLimitBytes,
    // Compute already had it, from a create that failed halfway or one still running. Its password
    // may be replaced only while the address is reserved: otherwise the other create could still
    // commit and return a password that no longer works.
    beforeCommit: created ? Effect.void : provision(true),
  });

  return {
    id,
    instanceId,
    address,
    status: "active" as const,
    storageQuota: mailAccountQuota(
      "0",
      instance.mailAccountStorageDefaultBytes,
      payload.storageLimitBytes ?? null,
    ),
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
    storageQuota: mailAccountQuota(
      usageBytes,
      found.defaultBytes,
      found.overrideBytes?.toString() ?? null,
    ),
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
  yield* callCompute(config, {
    path: "/internal/mail-accounts/password-reset",
    body: {
      instance_id: found.instanceId,
      id: mailAccountId,
      address: found.address,
      password: Redacted.value(password),
    },
  }).pipe(Effect.catchTag("ComputeRefused", missingOnCompute));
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
  yield* callCompute(config, {
    path: "/internal/mail-accounts/remove",
    body: { instance_id: found.instanceId, id: found.id, address: found.address },
  });
  // Its storage limit goes with it.
  yield* registry.delete(mailAccounts).where(eq(mailAccounts.id, found.id));
});

const mailAccountErrors = {
  ComputeUnavailable: computeErrors.ComputeUnavailable,
  ComputeRefused: computeErrors.ComputeRefused,
  EffectDrizzleQueryError: operationFailed,
};

const mailAccountReadErrors = { ...computeErrors, EffectDrizzleQueryError: operationFailed };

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
          Effect.catchTags({
            ...mailAccountReadErrors,
            InstanceNotFound: () => Effect.fail(new NotFound()),
            InstanceDeletionStarted: () => Effect.fail(new InstanceIsDeleting()),
            SqlError: operationFailed,
          }),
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

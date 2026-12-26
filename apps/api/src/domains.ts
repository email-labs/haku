/** Adds Domains to Instances, runs Required Record checks through Compute and admits verified Domains. */

import {
  DomainHasMailAccounts,
  DomainIsLast,
  DomainIsPrimary,
  requiredRecordType,
} from "@haku/contract/domains";
import type { listQuery } from "@haku/contract/lists";
import { managementApi } from "@haku/contract/management-api";
import { Conflict, InstanceIsDeleting, NotFound } from "@haku/contract/problems";
import { DomainId, InstanceId } from "@haku/id";
import { and, asc, eq, gt, inArray, ne, sql } from "drizzle-orm";
import { Context, Data, Effect, Layer, Schema } from "effect";
import { SecureRandom } from "effect/crypto";
import { HttpClient } from "effect/http";
import { HttpApiBuilder, HttpApiError } from "effect/http-api";

import { ownedByCaller, readOwnedInstance } from "./caller";
import {
  askCompute,
  type ComputeConfig,
  computeErrors,
  ComputeUnavailable,
  InvalidComputeResponse,
} from "./compute";
import { Registry } from "./database";
import { operationFailed } from "./failures";
import { page } from "./lists";
import {
  domainClaims,
  domains,
  instances,
  mailAccounts,
  recordCheckPurpose,
  recordCheckResult,
  recordChecks,
} from "./schema";

/** Identifies a Domain, pending or admitted, of an Instance. */
export interface DomainTarget {
  readonly instanceId: InstanceId;
  readonly domain: string;
}

/** A Required Record lookup result returned by Compute and stored in the Platform Registry. */
export interface RecordCheck {
  readonly purpose: (typeof recordCheckPurpose.enumValues)[number];
  readonly type: "TXT" | "MX";
  readonly name: string;
  readonly expectedValue: string;
  readonly foundValue: string | null;
  readonly result: (typeof recordCheckResult.enumValues)[number];
  readonly checkedAt: Date;
}

/** The saved Record Checks and current admission state of a Domain for an Instance. */
export interface DomainCheckOutcome {
  readonly id: DomainId;
  readonly instanceId: InstanceId;
  readonly domain: string;
  readonly admitted: boolean;
  readonly records: readonly RecordCheck[];
}

/** The Domain is already admitted to a different Instance. Never names the owning Instance. */
export class DomainAlreadyOwned extends Data.TaggedError("DomainAlreadyOwned")<{
  readonly domain: string;
  readonly message: string;
}> {}

/** The Instance does not have this Domain, pending or admitted. */
export class DomainNotFound extends Data.TaggedError("DomainNotFound")<{
  readonly instanceId: InstanceId;
  readonly domain: string;
  readonly message: string;
}> {}

/** The Instance does not exist, or its deletion finished during the operation. */
export class InstanceNotFound extends Data.TaggedError("InstanceNotFound")<{
  readonly instanceId: InstanceId;
  readonly message: string;
}> {}

/**
 * The Instance's deletion has started, so no Domain can be added, checked or admitted, and no Mail
 * Account created.
 */
export class InstanceDeletionStarted extends Data.TaggedError("InstanceDeletionStarted")<{
  readonly instanceId: InstanceId;
  readonly message: string;
}> {}

/** A concurrent request saved another ownership token while Compute was checking records. */
export class DomainTokenChanged extends Data.TaggedError("DomainTokenChanged")<{
  readonly instanceId: InstanceId;
  readonly domain: string;
  readonly message: string;
}> {}

/** Compute refused the Domain name because it is invalid or exceeds DNS limits. */
export class InvalidDomainName extends Data.TaggedError("InvalidDomainName")<{
  readonly domain: string;
  readonly message: string;
}> {}

/** An unexpected Platform Registry failure interrupted the Domain operation. */
export class DomainOperationFailed extends Data.TaggedError("DomainOperationFailed")<{
  readonly message: string;
  readonly cause?: unknown;
}> {}

/** The Instance already has the Domain, pending or admitted. */
export class DomainAlreadyAdded extends Data.TaggedError("DomainAlreadyAdded")<{
  readonly id: DomainId;
  readonly domain: string;
  readonly message: string;
}> {}

/** Typed failures returned when adding a Domain. */
export type DomainAddError =
  | DomainAlreadyOwned
  | InstanceNotFound
  | InstanceDeletionStarted
  | DomainTokenChanged
  | InvalidDomainName
  | ComputeUnavailable
  | InvalidComputeResponse
  | DomainOperationFailed;

/** Typed failures returned when running Record Checks for a Domain the Instance has. */
export type DomainCheckError = DomainAddError | DomainNotFound;

/** The first Domain of an Instance that does not exist yet, checked but not written. */
export interface FirstDomain {
  readonly id: DomainId;
  readonly name: string;
  /**
   * Writes it as a Pending Domain, with its Record Checks, in the caller's `transaction`.
   *
   * The Instance's row must already be there. Fails with `Conflict` when the Domain was admitted to
   * another Instance since `prepareFirst`.
   */
  readonly insert: (
    transaction: Pick<Context.Service.Shape<typeof Registry>, "insert" | "select">,
  ) => Effect.Effect<void, Conflict | DomainOperationFailed>;
}

/** Typed failures returned when preparing an Instance's first Domain. */
export type FirstDomainError =
  | Conflict
  | InvalidDomainName
  | ComputeUnavailable
  | InvalidComputeResponse
  | DomainOperationFailed;

/** Shared control-plane operations for adding Domains and checking their Required Records. */
export interface DomainsService {
  /**
   * Checks the first Domain of a new Instance and returns it for the caller to write.
   *
   * Writes nothing itself, so no lock is held while Compute looks up the Required Records. Fails
   * with `Conflict` when another Instance holds the Domain.
   */
  readonly prepareFirst: (target: DomainTarget) => Effect.Effect<FirstDomain, FirstDomainError>;
  /**
   * Adds a Pending Domain to an Instance with its first Required Record checks,
   * or fails with `DomainAlreadyAdded`.
   */
  readonly add: (
    target: DomainTarget,
  ) => Effect.Effect<DomainCheckOutcome, DomainAddError | DomainAlreadyAdded>;
  /**
   * Adds a Domain like `add`, or runs and saves the Required Record checks of one the Instance
   * already has. Never admits the Domain.
   */
  readonly claim: (target: DomainTarget) => Effect.Effect<DomainCheckOutcome, DomainCheckError>;
  /**
   * Runs Required Record checks for a Domain the Instance has, saves the results
   * and admits the Domain to routing when the ownership TXT record passes.
   */
  readonly check: (target: DomainTarget) => Effect.Effect<DomainCheckOutcome, DomainCheckError>;
}

/** Effect service for adding Domains and running their Required Record checks. */
export class Domains extends Context.Service<Domains, DomainsService>()("haku/Domains") {}

const ComputeRecordChecks = Schema.Array(
  Schema.Struct({
    purpose: Schema.Literals(recordCheckPurpose.enumValues),
    type: Schema.Literals(["TXT", "MX"]),
    name: Schema.String,
    expected_value: Schema.String,
    found_value: Schema.NullOr(Schema.String),
    result: Schema.Literals(recordCheckResult.enumValues),
  }),
);

type ComputeRecordCheck = (typeof ComputeRecordChecks.Type)[number];

/** Lowercases only ASCII letters so non-ASCII labels remain intact for Compute to refuse. */
export const normalizeDomain = (domain: string) =>
  domain.replace(/[A-Z]/g, (letter) => letter.toLowerCase());

const normalizeTarget = ({ instanceId, domain }: DomainTarget): DomainTarget => ({
  instanceId,
  domain: normalizeDomain(domain),
});

/** Calls Compute to validate a Domain name and run its Required Record checks. */
const requestComputeRecordChecks = Effect.fn("requestComputeRecordChecks")(function* (
  config: ComputeConfig,
  target: DomainTarget,
  token: string,
) {
  const records = yield* askCompute(
    config,
    {
      path: "/internal/check-records",
      body: { instance_id: target.instanceId, domain: target.domain, token },
    },
    ComputeRecordChecks,
  ).pipe(
    Effect.catchTag("ComputeRefused", ({ status }) =>
      Effect.fail(
        status === 400
          ? new InvalidDomainName({
              domain: target.domain,
              message:
                "Compute refused the Domain name. Use a valid Domain whose ownership TXT name fits the DNS limit.",
            })
          : new ComputeUnavailable({
              status,
              message: `Compute refused the Record Check (HTTP ${status})`,
            }),
      ),
    ),
  );
  const [ownership, extraOwnership] = records.filter((record) => record.purpose === "ownership");
  const [mx, extraMx] = records.filter((record) => record.purpose === "mx");
  if (
    ownership === undefined ||
    extraOwnership !== undefined ||
    mx?.name !== target.domain ||
    extraMx !== undefined
  ) {
    return yield* new InvalidComputeResponse({
      message: "Invalid Compute API response for this Domain",
      lost: false,
    });
  }
  return { records, ownership };
});

/** Saves the first or replacing Record Checks of a Domain whose row exists in `transaction`. */
const insertRecordChecks = (
  transaction: Pick<Context.Service.Shape<typeof Registry>, "insert">,
  { domain, instanceId }: DomainTarget,
  records: readonly ComputeRecordCheck[],
) =>
  transaction
    .insert(recordChecks)
    .values(
      records.map((record) => ({
        domain,
        instanceId,
        purpose: record.purpose,
        recordType: record.type,
        recordName: record.name,
        expectedValue: record.expected_value,
        foundValue: record.found_value,
        result: record.result,
      })),
    )
    .returning({ checkedAt: recordChecks.checkedAt });

/**
 * The status of a Domain, to select in a query that reads `domainClaims`.
 *
 * It is admitted when the Instance that has the Domain also holds its route, and pending otherwise.
 */
export const domainStatus = sql<boolean>`exists (select 1 from ${domains} where ${and(
  eq(domains.name, domainClaims.domain),
  eq(domains.instanceId, domainClaims.instanceId),
)})`.mapWith((admitted) => (admitted ? ("admitted" as const) : ("pending" as const)));

type DeletionRow = Pick<typeof instances.$inferSelect, "deletionStartedAt">;

/** Selects when an Instance's deletion started, for `refuseDeletion`. */
export const readDeletion = (
  registry: Pick<Context.Service.Shape<typeof Registry>, "select">,
  instanceId: InstanceId,
) =>
  registry
    .select({ deletionStartedAt: instances.deletionStartedAt })
    .from(instances)
    .where(eq(instances.id, instanceId));

/**
 * Fails with `InstanceDeletionStarted` when `readDeletion` found a deletion. The answer holds until
 * the commit only when the row was read `for("no key update")`, the lock a deletion takes too.
 */
export const refuseDeletion = (instanceId: InstanceId, { deletionStartedAt }: DeletionRow) =>
  deletionStartedAt === null
    ? Effect.void
    : Effect.fail(
        new InstanceDeletionStarted({ instanceId, message: "The Instance is being deleted" }),
      );

/** Like `refuseDeletion`, and fails with `InstanceNotFound` when there is no Instance to read. */
export const requireNotDeleted = (
  instanceId: InstanceId,
  [instance]: readonly DeletionRow[],
): Effect.Effect<void, InstanceNotFound | InstanceDeletionStarted> =>
  instance === undefined
    ? Effect.fail(new InstanceNotFound({ instanceId, message: "The Instance does not exist" }))
    : refuseDeletion(instanceId, instance);

const claimFilter = ({ domain, instanceId }: DomainTarget) =>
  and(eq(domainClaims.domain, domain), eq(domainClaims.instanceId, instanceId));

const readAdmission = Effect.fn("readDomainAdmission")(function* (
  registry: Pick<Context.Service.Shape<typeof Registry>, "select">,
  { domain, instanceId }: DomainTarget,
) {
  const [owner] = yield* registry
    .select({ instanceId: domains.instanceId })
    .from(domains)
    .where(eq(domains.name, domain))
    .pipe(
      Effect.mapError(
        (cause) =>
          new DomainOperationFailed({ message: "Could not check Domain ownership", cause }),
      ),
    );
  if (owner !== undefined && owner.instanceId !== instanceId) {
    return yield* new DomainAlreadyOwned({
      domain,
      message: "The Domain already belongs to another Instance",
    });
  }
  return owner !== undefined;
});

const makeDomains = (config: ComputeConfig) =>
  Effect.gen(function* () {
    const registry = yield* Registry;
    const http = yield* HttpClient.HttpClient;
    const random = yield* SecureRandom.SecureRandom;

    const readClaim = Effect.fn("readDomainClaim")(function* (target: DomainTarget) {
      const [saved] = yield* registry
        .select({ id: domainClaims.id, token: domainClaims.token })
        .from(domainClaims)
        .where(claimFilter(target))
        .pipe(
          Effect.mapError(
            (cause) => new DomainOperationFailed({ message: "Could not read the Domain", cause }),
          ),
        );
      return saved;
    });

    const requestComputeChecks = (target: DomainTarget, token: string) =>
      requestComputeRecordChecks(config, target, token).pipe(
        Effect.provideService(HttpClient.HttpClient, http),
      );

    /** Checks a Domain the Instance does not have yet, with the ownership token it will get. */
    const checkNewDomain = Effect.fn("checkNewDomain")(function* (target: DomainTarget) {
      yield* readAdmission(registry, target);
      const token = yield* random.uuidV4();
      const { records } = yield* requestComputeChecks(target, token);
      return { token, records };
    });

    const prepareFirst = Effect.fn("prepareFirstDomain")(
      function* (rawTarget: DomainTarget) {
        const target = normalizeTarget(rawTarget);
        const { token, records } = yield* checkNewDomain(target);
        const id = yield* Effect.sync(DomainId.make);
        const insert: FirstDomain["insert"] = (transaction) =>
          Effect.gen(function* () {
            yield* readAdmission(transaction, target);
            yield* transaction.insert(domainClaims).values({ id, ...target, token });
            yield* insertRecordChecks(transaction, target, records);
          }).pipe(
            Effect.catchTags({
              DomainAlreadyOwned: () => Effect.fail(domainAlreadyAdmitted()),
              EffectDrizzleQueryError: (cause) =>
                Effect.fail(
                  new DomainOperationFailed({ message: "Could not save the Domain", cause }),
                ),
            }),
          );
        return { id, name: target.domain, insert } satisfies FirstDomain;
      },
      Effect.catchTag("DomainAlreadyOwned", () => Effect.fail(domainAlreadyAdmitted())),
    );

    const saveRecordChecks = Effect.fn("saveDomainRecordChecks")(function* (
      target: DomainTarget,
      token: string,
      records: readonly ComputeRecordCheck[],
      newClaim: boolean,
      admit: boolean,
    ) {
      return yield* registry
        .transaction((transaction) =>
          Effect.gen(function* () {
            // Deleting the Instance takes this lock too: it either sees this Domain and its route, or
            // has started, or even finished, and refuses them here.
            yield* requireNotDeleted(
              target.instanceId,
              yield* readDeletion(transaction, target.instanceId).for("no key update"),
            );
            if (newClaim) {
              const domainId = yield* Effect.sync(DomainId.make);
              yield* transaction
                .insert(domainClaims)
                .values({
                  id: domainId,
                  domain: target.domain,
                  instanceId: target.instanceId,
                  token,
                })
                .onConflictDoNothing({ target: [domainClaims.domain, domainClaims.instanceId] });
            }
            // Lock the claim to serialize replacements, even when it has no saved checks.
            const [current] = yield* transaction
              .select({ id: domainClaims.id, token: domainClaims.token })
              .from(domainClaims)
              .where(claimFilter(target))
              .for("update");
            if (current?.token !== token) {
              return yield* new DomainTokenChanged({
                instanceId: target.instanceId,
                domain: target.domain,
                message: "The Domain's ownership token changed during the check",
              });
            }
            yield* transaction
              .delete(recordChecks)
              .where(
                and(
                  eq(recordChecks.domain, target.domain),
                  eq(recordChecks.instanceId, target.instanceId),
                ),
              );
            const inserted = yield* insertRecordChecks(transaction, target, records);
            const checkedAt = inserted[0]?.checkedAt;
            if (checkedAt === undefined) {
              return yield* new DomainOperationFailed({
                message: "Could not save the Record Checks",
              });
            }
            if (admit) {
              yield* transaction
                .insert(domains)
                .values({ name: target.domain, instanceId: target.instanceId })
                .onConflictDoNothing();
            }
            const admitted = yield* readAdmission(transaction, target);
            return {
              id: current.id,
              instanceId: target.instanceId,
              domain: target.domain,
              admitted,
              records: records.map((record) => ({
                purpose: record.purpose,
                type: record.type,
                name: record.name,
                expectedValue: record.expected_value,
                foundValue: record.found_value,
                result: record.result,
                checkedAt,
              })),
            } satisfies DomainCheckOutcome;
          }),
        )
        .pipe(
          Effect.mapError((cause) =>
            cause instanceof DomainAlreadyOwned ||
            cause instanceof InstanceNotFound ||
            cause instanceof InstanceDeletionStarted ||
            cause instanceof DomainTokenChanged ||
            cause instanceof DomainOperationFailed
              ? cause
              : new DomainOperationFailed({ message: "Could not save the Record Checks", cause }),
          ),
        );
    });

    /** Refuses early, so that the answer is the same Conflict every time and Compute is not asked. */
    const requireNotDeleting = Effect.fn("requireInstanceNotDeleting")(function* (
      instanceId: InstanceId,
    ) {
      const found = yield* readDeletion(registry, instanceId).pipe(
        Effect.mapError(
          (cause) => new DomainOperationFailed({ message: "Could not read the Instance", cause }),
        ),
      );
      yield* requireNotDeleted(instanceId, found);
    });

    const addOnce = Effect.fn("addDomainOnce")(function* (target: DomainTarget) {
      yield* requireNotDeleting(target.instanceId);
      const saved = yield* readClaim(target);
      if (saved !== undefined) {
        return yield* new DomainAlreadyAdded({
          id: saved.id,
          domain: target.domain,
          message: "The Instance already has this Domain",
        });
      }
      const { token, records } = yield* checkNewDomain(target);
      return yield* saveRecordChecks(target, token, records, true, false);
    });

    const recheck = Effect.fn("recheckDomain")(function* (
      target: DomainTarget,
      admitIfOwned: boolean,
    ) {
      yield* requireNotDeleting(target.instanceId);
      yield* readAdmission(registry, target);
      const saved = yield* readClaim(target);
      if (saved === undefined) {
        return yield* new DomainNotFound({
          instanceId: target.instanceId,
          domain: target.domain,
          message: "No claim for this Domain and Instance",
        });
      }
      const { records, ownership } = yield* requestComputeChecks(target, saved.token);
      const admit = admitIfOwned && ownership.result === "passes";
      return yield* saveRecordChecks(target, saved.token, records, false, admit);
    });

    /** Starts again once when a concurrent request saved its token while Compute was checking. */
    const retryTokenChange = <A, E extends { readonly _tag: string }, R>(
      operation: Effect.Effect<A, E, R>,
    ) =>
      operation.pipe(
        Effect.retry({ times: 1, while: (failure) => failure._tag === "DomainTokenChanged" }),
      );

    return {
      prepareFirst,
      add: (target) => retryTokenChange(addOnce(normalizeTarget(target))),
      claim: (rawTarget) => {
        const target = normalizeTarget(rawTarget);
        return retryTokenChange(
          addOnce(target).pipe(Effect.catchTag("DomainAlreadyAdded", () => recheck(target, false))),
        );
      },
      check: (target) => retryTokenChange(recheck(normalizeTarget(target), true)),
    } satisfies DomainsService;
  });

/** Builds the Domains service layer from Compute settings and the ambient Registry and HTTP client. */
export const domainsLayer = (config: ComputeConfig) => Layer.effect(Domains, makeDomains(config));

type SavedCheckRow = {
  readonly purpose: (typeof recordCheckPurpose.enumValues)[number];
  readonly recordType: string;
  readonly recordName: string;
  readonly expectedValue: string;
  readonly foundValue: string | null;
  readonly result: (typeof recordCheckResult.enumValues)[number];
  readonly checkedAt: Date;
};

type DomainListQuery = Schema.Struct.Type<typeof listQuery> & {
  readonly name?: string;
};

const domainAlreadyOnInstance = (existingId: DomainId) =>
  new Conflict({
    detail: "This Instance already has this Domain",
    existingId,
  });

/** Refuses a Domain that another Instance holds. */
const domainAlreadyAdmitted = () =>
  new Conflict({
    detail: "This Domain is already admitted to another Instance",
  });

const invalidDomain = (message: string) =>
  new HttpApiError.BadRequestProblem({
    detail: "Request validation failed",
    errors: [{ path: ["payload", "name"], message }],
  });

const decodeRequiredRecords = (rows: readonly SavedCheckRow[]) =>
  Effect.forEach(rows, (row) =>
    Effect.map(Schema.decodeUnknownEffect(requiredRecordType)(row.recordType), (type) => ({
      purpose: row.purpose,
      type,
      name: row.recordName,
      expectedValue: row.expectedValue,
      check: {
        foundValue: row.foundValue,
        result: row.result,
        checkedAt: row.checkedAt.toISOString(),
      },
    })),
  );

/** Lists an Instance's Domains, oldest first, optionally filtered by exact Domain name. */
export const listDomains = Effect.fn("listDomains")(function* (
  instanceId: InstanceId,
  query: DomainListQuery,
) {
  const registry = yield* Registry;
  const owned = yield* readOwnedInstance(instanceId);
  const nameFilter = query.name === undefined ? undefined : normalizeDomain(query.name);
  return yield* page(query, {
    key: DomainId.schema,
    read: (after, count) =>
      Effect.gen(function* () {
        const rows = yield* registry
          .select({
            id: domainClaims.id,
            instanceId: domainClaims.instanceId,
            name: domainClaims.domain,
            status: domainStatus,
          })
          .from(domainClaims)
          .where(
            and(
              eq(domainClaims.instanceId, instanceId),
              nameFilter === undefined ? undefined : eq(domainClaims.domain, nameFilter),
              after === undefined ? undefined : gt(domainClaims.id, after),
            ),
          )
          .orderBy(asc(domainClaims.id))
          .limit(count);
        if (rows.length === 0) {
          return [];
        }
        const names = rows.map((row) => row.name);
        const checks = yield* registry
          .select({
            domain: recordChecks.domain,
            purpose: recordChecks.purpose,
            recordType: recordChecks.recordType,
            recordName: recordChecks.recordName,
            expectedValue: recordChecks.expectedValue,
            foundValue: recordChecks.foundValue,
            result: recordChecks.result,
            checkedAt: recordChecks.checkedAt,
          })
          .from(recordChecks)
          .where(and(eq(recordChecks.instanceId, instanceId), inArray(recordChecks.domain, names)))
          .orderBy(
            asc(recordChecks.purpose),
            asc(recordChecks.recordName),
            asc(recordChecks.recordType),
          );
        const checksByDomain = new Map<string, SavedCheckRow[]>();
        for (const check of checks) {
          const existing = checksByDomain.get(check.domain);
          if (existing === undefined) {
            checksByDomain.set(check.domain, [check]);
          } else {
            existing.push(check);
          }
        }
        return yield* Effect.forEach(rows, (row) =>
          Effect.map(
            decodeRequiredRecords(checksByDomain.get(row.name) ?? []),
            (requiredRecords) => ({
              id: row.id,
              instanceId: row.instanceId,
              name: row.name,
              status: row.status,
              isPrimary: owned.primaryDomainId === row.id,
              requiredRecords,
            }),
          ),
        );
      }),
    keyOf: ({ id }) => id,
  });
});

/** Adds a pending Domain to an Instance, runs its initial Required Record checks and returns it. */
export const addDomain = Effect.fn("addDomain")(function* (instanceId: InstanceId, name: string) {
  const service = yield* Domains;
  yield* readOwnedInstance(instanceId);
  const { id } = yield* service.add({ instanceId, domain: name });
  return yield* readDomain(id);
});

/** Reads a Domain and its Required Records with their latest Record Checks, or fails with `NotFound`. */
export const readDomain = Effect.fn("readDomain")(function* (id: DomainId) {
  const registry = yield* Registry;
  const [found] = yield* registry
    .select({
      id: domainClaims.id,
      instanceId: domainClaims.instanceId,
      name: domainClaims.domain,
      primaryDomainId: instances.primaryDomainId,
      status: domainStatus,
    })
    .from(domainClaims)
    .innerJoin(instances, eq(domainClaims.instanceId, instances.id))
    .where(and(eq(domainClaims.id, id), yield* ownedByCaller(instances.organizationId)));
  if (found === undefined) {
    return yield* new NotFound();
  }
  const savedChecks = yield* registry
    .select({
      purpose: recordChecks.purpose,
      recordType: recordChecks.recordType,
      recordName: recordChecks.recordName,
      expectedValue: recordChecks.expectedValue,
      foundValue: recordChecks.foundValue,
      result: recordChecks.result,
      checkedAt: recordChecks.checkedAt,
    })
    .from(recordChecks)
    .where(and(eq(recordChecks.domain, found.name), eq(recordChecks.instanceId, found.instanceId)))
    .orderBy(asc(recordChecks.purpose), asc(recordChecks.recordName), asc(recordChecks.recordType));
  const requiredRecords = yield* decodeRequiredRecords(savedChecks);
  return {
    id: found.id,
    instanceId: found.instanceId,
    name: found.name,
    status: found.status,
    isPrimary: found.primaryDomainId === found.id,
    requiredRecords,
  };
});

/** Runs Required Record checks for a Domain, admits it on passing ownership TXT and returns it. */
export const checkDomainRecords = Effect.fn("checkDomainRecords")(function* (id: DomainId) {
  const registry = yield* Registry;
  const service = yield* Domains;
  const [found] = yield* registry
    .select({
      id: domainClaims.id,
      instanceId: domainClaims.instanceId,
      name: domainClaims.domain,
    })
    .from(domainClaims)
    .innerJoin(instances, eq(domainClaims.instanceId, instances.id))
    .where(and(eq(domainClaims.id, id), yield* ownedByCaller(instances.organizationId)));
  if (found === undefined) {
    return yield* new NotFound();
  }
  yield* service.check({ instanceId: found.instanceId, domain: found.name });
  return yield* readDomain(id);
});

/**
 * Deletes a pending or admitted Domain, which stops its routing. Never deletes mail: it is refused
 * while the Domain has Mail Accounts, while it is primary beside others, and when it is the
 * Instance's last.
 */
export const deleteDomain = Effect.fn("deleteDomain")(function* (id: DomainId) {
  const registry = yield* Registry;
  const ownership = yield* ownedByCaller(instances.organizationId);
  yield* registry.transaction((transaction) =>
    Effect.gen(function* () {
      // The locks keep each rule true until the commit: the Instance's against another Primary
      // Domain or deletion, the claim's against admission, the route's against a new Mail Account.
      const [found] = yield* transaction
        .select({
          instanceId: instances.id,
          primaryDomainId: instances.primaryDomainId,
          name: domainClaims.domain,
        })
        .from(instances)
        .innerJoin(domainClaims, eq(domainClaims.instanceId, instances.id))
        .where(and(eq(domainClaims.id, id), ownership))
        .for("no key update", { of: instances });
      if (found === undefined) {
        return yield* new NotFound();
      }
      const [claim] = yield* transaction
        .select({ id: domainClaims.id })
        .from(domainClaims)
        .where(eq(domainClaims.id, id))
        .for("update");
      if (claim === undefined) {
        return yield* new NotFound();
      }
      const [other] = yield* transaction
        .select({ id: domainClaims.id })
        .from(domainClaims)
        .where(and(eq(domainClaims.instanceId, found.instanceId), ne(domainClaims.id, id)))
        .limit(1);
      if (other === undefined) {
        return yield* new DomainIsLast();
      }
      if (found.primaryDomainId === id) {
        return yield* new DomainIsPrimary();
      }
      const route = and(eq(domains.name, found.name), eq(domains.instanceId, found.instanceId));
      yield* transaction.select({ name: domains.name }).from(domains).where(route).for("update");
      const [mailAccount] = yield* transaction
        .select({ id: mailAccounts.id })
        .from(mailAccounts)
        .where(
          and(eq(mailAccounts.instanceId, found.instanceId), eq(mailAccounts.domain, found.name)),
        )
        .limit(1);
      if (mailAccount !== undefined) {
        return yield* new DomainHasMailAccounts();
      }
      yield* transaction.delete(domains).where(route);
      yield* transaction.delete(domainClaims).where(eq(domainClaims.id, id));
    }),
  );
});

/** Implements the Domains endpoints. */
export const domainHandlers = HttpApiBuilder.group(managementApi, "domains", (handlers) =>
  handlers
    .handle("list", ({ params, query }) =>
      listDomains(params.instanceId, query).pipe(
        Effect.catchTags({
          EffectDrizzleQueryError: operationFailed,
          SchemaError: operationFailed,
        }),
      ),
    )
    .handle("create", ({ params, payload }) =>
      addDomain(params.instanceId, payload.name).pipe(
        Effect.catchTags({
          DomainAlreadyAdded: ({ id }) => Effect.fail(domainAlreadyOnInstance(id)),
          DomainAlreadyOwned: () => Effect.fail(domainAlreadyAdmitted()),
          InstanceNotFound: () => Effect.fail(new NotFound()),
          InstanceDeletionStarted: () => Effect.fail(new InstanceIsDeleting()),
          DomainTokenChanged: operationFailed,
          InvalidDomainName: (failure) => Effect.fail(invalidDomain(failure.message)),
          ComputeUnavailable: computeErrors.ComputeUnavailable,
          InvalidComputeResponse: computeErrors.InvalidComputeResponse,
          DomainOperationFailed: operationFailed,
          EffectDrizzleQueryError: operationFailed,
          SchemaError: operationFailed,
        }),
      ),
    )
    .handle("read", ({ params }) =>
      readDomain(params.domainId).pipe(
        Effect.catchTags({
          EffectDrizzleQueryError: operationFailed,
          SchemaError: operationFailed,
        }),
      ),
    )
    .handle("checkRecords", ({ params }) =>
      checkDomainRecords(params.domainId).pipe(
        Effect.catchTags({
          DomainAlreadyOwned: () => Effect.fail(domainAlreadyAdmitted()),
          DomainNotFound: () => Effect.fail(new NotFound()),
          InstanceNotFound: () => Effect.fail(new NotFound()),
          InstanceDeletionStarted: () => Effect.fail(new InstanceIsDeleting()),
          DomainTokenChanged: operationFailed,
          InvalidDomainName: operationFailed,
          ComputeUnavailable: computeErrors.ComputeUnavailable,
          InvalidComputeResponse: computeErrors.InvalidComputeResponse,
          DomainOperationFailed: operationFailed,
          EffectDrizzleQueryError: operationFailed,
          SchemaError: operationFailed,
        }),
      ),
    )
    .handle("delete", ({ params }) =>
      deleteDomain(params.domainId).pipe(
        Effect.catchTags({
          EffectDrizzleQueryError: operationFailed,
          SqlError: operationFailed,
        }),
      ),
    ),
);

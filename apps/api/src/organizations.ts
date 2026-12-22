/** Creates, reads and renames Organizations for a caller. */

import { runWithTransaction } from "@better-auth/core/context";
import { CurrentCaller } from "@haku/contract/authorization";
import type { listQuery } from "@haku/contract/lists";
import { managementApi } from "@haku/contract/management-api";
import type { organizationCreate } from "@haku/contract/organizations";
import { Forbidden, NotFound } from "@haku/contract/problems";
import { MembershipId, OrganizationId, type UserId } from "@haku/id";
import { and, asc, eq, gt } from "drizzle-orm";
import { Effect, type Schema } from "effect";
import { HttpApiBuilder } from "effect/http-api";

import { callAuth } from "./auth";
import { ownedByCaller } from "./caller";
import { Registry } from "./database";
import { operationFailed } from "./failures";
import { page } from "./lists";
import { deploymentSettings, memberships, organizations, users } from "./schema";

const shown = { id: organizations.id, name: organizations.name };

/** Lists the Organizations the caller owns. IDs sort by creation time. */
export const listOrganizations = Effect.fn("listOrganizations")(function* (
  query: Schema.Struct.Type<typeof listQuery>,
) {
  const registry = yield* Registry;
  const owned = yield* ownedByCaller(organizations.id);
  return yield* page(query, {
    key: OrganizationId.schema,
    read: (after, count) =>
      registry
        .select(shown)
        .from(organizations)
        .where(and(owned, after === undefined ? undefined : gt(organizations.id, after)))
        .orderBy(asc(organizations.id))
        .limit(count),
    keyOf: ({ id }) => id,
  });
});

/** Reads an Organization, or fails with `NotFound` unless the caller owns it. */
export const readOrganization = Effect.fn("readOrganization")(function* (id: OrganizationId) {
  const registry = yield* Registry;
  const [found] = yield* registry
    .select(shown)
    .from(organizations)
    .where(and(eq(organizations.id, id), yield* ownedByCaller(organizations.id)));
  return found ?? (yield* new NotFound());
});

/**
 * Creates an Organization owned by an existing User and the Administrator, all or nothing.
 * Deciding who may create one, and for whom, is the caller's part.
 */
export const createOrganization = Effect.fn("createOrganization")(function* ({
  name,
  userId,
}: {
  readonly name: string;
  readonly userId: UserId;
}) {
  const id = yield* Effect.sync(OrganizationId.make);
  yield* callAuth(async (auth) => {
    const { adapter } = await auth.$context;
    // Without headers, Better Auth creates it for `userId` and needs no session.
    await runWithTransaction(adapter, () =>
      auth.api.createOrganization({ body: { name, slug: id, userId } }),
    );
  });
  return { id, name };
});

/** Makes a new Administrator an owner of every Organization that already exists. */
export const ownEveryOrganization = Effect.fn("ownEveryOrganization")(function* (userId: UserId) {
  const registry = yield* Registry;
  const existing = yield* registry.select({ organizationId: organizations.id }).from(organizations);
  for (const { organizationId } of existing) {
    const id = yield* Effect.sync(MembershipId.make);
    yield* registry.insert(memberships).values({ id, organizationId, userId, role: "owner" });
  }
});

/** Decides which User owns a new Organization, or refuses the caller. */
const ownerForCreation = Effect.fn("ownerForCreation")(function* (requestedUserId?: UserId) {
  const caller = yield* CurrentCaller;
  const registry = yield* Registry;
  switch (caller.kind) {
    case "user": {
      if (requestedUserId !== undefined) {
        if (!caller.isAdministrator) {
          return yield* new Forbidden();
        }
        const [target] = yield* registry
          .select({ id: users.id })
          .from(users)
          .where(eq(users.id, requestedUserId));
        if (target === undefined) {
          return yield* new NotFound();
        }
        return target.id;
      }
      if (!caller.isAdministrator) {
        const [settings] = yield* registry
          .select({ usersCanCreateOrganizations: deploymentSettings.usersCanCreateOrganizations })
          .from(deploymentSettings);
        if (settings?.usersCanCreateOrganizations === false) {
          return yield* new Forbidden();
        }
      }
      return caller.userId;
    }
  }
});

/** Creates an Organization for the caller, applying who may create and for whom. */
export const createOrganizationForCaller = Effect.fn("createOrganizationForCaller")(function* ({
  name,
  userId,
}: typeof organizationCreate.Type) {
  const ownerId = yield* ownerForCreation(userId);
  return yield* createOrganization({ name, userId: ownerId });
});

/** Renames an Organization the caller owns, keeping its ID and slug unchanged. */
export const renameOrganization = Effect.fn("renameOrganization")(function* (
  id: OrganizationId,
  name: string,
) {
  const registry = yield* Registry;
  const [updated] = yield* registry
    .update(organizations)
    .set({ name })
    .where(and(eq(organizations.id, id), yield* ownedByCaller(organizations.id)))
    .returning(shown);
  return updated ?? (yield* new NotFound());
});

/** Implements the Organizations endpoints. */
export const organizationHandlers = HttpApiBuilder.group(
  managementApi,
  "organizations",
  (handlers) =>
    handlers
      .handle("list", ({ query }) =>
        listOrganizations(query).pipe(Effect.catchTag("EffectDrizzleQueryError", operationFailed)),
      )
      .handle("create", ({ payload }) =>
        createOrganizationForCaller(payload).pipe(
          Effect.catchTags({
            AuthFailed: operationFailed,
            EffectDrizzleQueryError: operationFailed,
          }),
        ),
      )
      .handle("read", ({ params }) =>
        readOrganization(params.organizationId).pipe(
          Effect.catchTag("EffectDrizzleQueryError", operationFailed),
        ),
      )
      .handle("update", ({ params, payload }) =>
        renameOrganization(params.organizationId, payload.name).pipe(
          Effect.catchTag("EffectDrizzleQueryError", operationFailed),
        ),
      ),
);

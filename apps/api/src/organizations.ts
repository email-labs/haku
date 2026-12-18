/** Creates Organizations and reads the ones a caller owns. */

import { runWithTransaction } from "@better-auth/core/context";
import type { listQuery } from "@haku/contract/lists";
import { managementApi } from "@haku/contract/management-api";
import { NotFound } from "@haku/contract/problems";
import { OrganizationId, type UserId } from "@haku/id";
import { and, asc, eq, gt } from "drizzle-orm";
import { Effect, type Schema } from "effect";
import { HttpApiBuilder } from "effect/http-api";

import { callAuth } from "./auth";
import { ownedByCaller } from "./caller";
import { Registry } from "./database";
import { operationFailed } from "./failures";
import { page } from "./lists";
import { organizations } from "./schema";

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

/** Implements the Organizations endpoints. */
export const organizationHandlers = HttpApiBuilder.group(
  managementApi,
  "organizations",
  (handlers) =>
    handlers
      .handle("list", ({ query }) =>
        listOrganizations(query).pipe(Effect.catchTag("EffectDrizzleQueryError", operationFailed)),
      )
      .handle("read", ({ params }) =>
        readOrganization(params.organizationId).pipe(
          Effect.catchTag("EffectDrizzleQueryError", operationFailed),
        ),
      ),
);

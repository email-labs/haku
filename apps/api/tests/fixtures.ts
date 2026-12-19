/** Puts rows straight into the registry, for tests that need them without the API's checks. */

import { DomainId } from "@haku/id";
import { Effect } from "effect";

import { Registry } from "../src/database";
import { domainClaims, instances } from "../src/schema";

/** Inserts an Instance with a Pending Domain, its Primary Domain. */
export const insertInstance = Effect.fn("insertInstance")(function* (
  instance: Omit<typeof instances.$inferInsert, "primaryDomainId">,
) {
  const registry = yield* Registry;
  const primaryDomainId = yield* Effect.sync(DomainId.make);
  yield* registry.transaction((transaction) =>
    Effect.gen(function* () {
      yield* transaction.insert(instances).values({ ...instance, primaryDomainId });
      yield* transaction.insert(domainClaims).values({
        id: primaryDomainId,
        domain: `${instance.id.replace("_", "-")}.primary.example.test`,
        instanceId: instance.id,
        token: primaryDomainId,
      });
    }),
  );
});

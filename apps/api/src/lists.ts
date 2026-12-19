/** Pages every management API list the same way. */

import { defaultPageSize, type listQuery } from "@haku/contract/lists";
import { Effect, Schema } from "effect";
import { Base64Url } from "effect/encoding";
import { HttpApiError } from "effect/http-api";

type ListQuery = Schema.Struct.Type<typeof listQuery>;

const invalidCursor = () =>
  new HttpApiError.BadRequestProblem({
    detail: "Request validation failed",
    errors: [{ path: ["query", "cursor"], message: "Expected the nextCursor of a previous page" }],
  });

/**
 * One page of a list ordered by `key`, a text column that is unique in the list. `read` returns at
 * most `count` items whose key sorts after `after`, or the first ones without it. The cursor holds
 * the last item's key, so items added or removed between pages are neither repeated nor skipped.
 */
export const page = Effect.fn("page")(function* <Item, Key extends string, E, R>(
  { limit = defaultPageSize, cursor }: ListQuery,
  list: {
    readonly key: Schema.ConstraintCodec<Key, string>;
    readonly read: (after: Key | undefined, count: number) => Effect.Effect<readonly Item[], E, R>;
    readonly keyOf: (item: Item) => Key;
  },
) {
  const after =
    cursor === undefined
      ? undefined
      : yield* Effect.fromResult(Base64Url.decodeString(cursor)).pipe(
          Effect.flatMap(Schema.decodeUnknownEffect(list.key)),
          Effect.mapError(invalidCursor),
        );
  // One more than the page shows whether another follows.
  const items = yield* list.read(after, limit + 1);
  const data = items.slice(0, limit);
  const last = data.at(-1);
  return {
    data,
    nextCursor:
      items.length > limit && last !== undefined ? Base64Url.encode(list.keyOf(last)) : null,
  };
});

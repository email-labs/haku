/** The request and response shape every management API list shares. */

import { Schema } from "effect";

/** How many items a page holds when the request sets no `limit`. */
export const defaultPageSize = 50;
const maxPageSize = 100;

/** Query parameters of a list. Spread them beside a list's own filters. */
export const listQuery = {
  /** The most items to return. */
  limit: Schema.optionalKey(
    Schema.NumberFromString.check(
      Schema.isInt(),
      Schema.isBetween({ minimum: 1, maximum: maxPageSize }),
    ),
  ),
  cursor: Schema.optionalKey(
    Schema.String.annotate({ description: "The `nextCursor` of the previous page." }),
  ),
};

/** A page of items, with the cursor of the next page, or null on the last one. */
export const listOf = <Item extends Schema.Top>(item: Item) =>
  Schema.Struct({ data: Schema.Array(item), nextCursor: Schema.NullOr(Schema.String) });

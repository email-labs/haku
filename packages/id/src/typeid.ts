/**
 * The TypeID text form: a type prefix, `_`, and 128 bits in 26 base32 characters.
 * Mirrors `crates/id/src/typeid.rs`; both pass `crates/id/tests/vectors.json`.
 *
 * TypeID specification 0.3: https://github.com/jetify-com/typeid/tree/main/spec
 */

import { Schema } from "effect";

/** The base32 alphabet of a TypeID suffix: Crockford's, lowercase only. */
const alphabet = "0123456789abcdefghjkmnpqrstvwxyz";
/** Characters in a suffix: 128 bits with two leading zero bits, in 5-bit groups. */
const suffixLength = 26;
/** Bytes in the UUID a suffix encodes. */
const uuidLength = 16;
/** Bits each base32 character carries. */
const bitsPerCharacter = 5n;
/** A valid prefix: empty, or at most 63 of `[a-z_]` that start and end with a letter. */
const prefixPattern = /^(?:[a-z](?:[a-z_]{0,61}[a-z])?)?(?![\s\S])/;
/** A valid suffix. A first character above `7` would need more than 128 bits. */
const suffixPattern = /^[0-7][0-9a-hjkmnp-tv-z]{25}(?![\s\S])/;

/** A decoded TypeID: its prefix and the 16 bytes of its UUID. */
export interface TypeId {
  readonly prefix: string;
  readonly uuid: Uint8Array;
}

/** `uuid` (16 bytes) as a TypeID with `prefix`, or `undefined` when either is invalid. */
export function encode(prefix: string, uuid: Uint8Array): string | undefined {
  if (!prefixPattern.test(prefix) || uuid.length !== uuidLength) {
    return undefined;
  }
  const suffix = encodeSuffix(uuid);
  return prefix === "" ? suffix : `${prefix}_${suffix}`;
}

/** The 26-character suffix of 16 UUID bytes. */
function encodeSuffix(uuid: Uint8Array): string {
  let value = 0n;
  for (const byte of uuid) {
    value = (value << 8n) | BigInt(byte);
  }
  let suffix = "";
  for (let index = suffixLength - 1; index >= 0; index -= 1) {
    suffix += alphabet[Number((value >> (bitsPerCharacter * BigInt(index))) & 31n)];
  }
  return suffix;
}

/** Splits a TypeID into its prefix and UUID bytes, or `undefined` when it is not one. */
export function decode(text: string): TypeId | undefined {
  const separator = text.lastIndexOf("_");
  const prefix = separator === -1 ? "" : text.slice(0, separator);
  const suffix = text.slice(separator + 1);
  if (
    (separator !== -1 && prefix === "") ||
    !prefixPattern.test(prefix) ||
    !suffixPattern.test(suffix)
  ) {
    return undefined;
  }
  let value = 0n;
  for (const character of suffix) {
    value = (value << bitsPerCharacter) | BigInt(alphabet.indexOf(character));
  }
  const uuid = new Uint8Array(uuidLength);
  for (let index = uuidLength - 1; index >= 0; index -= 1) {
    uuid[index] = Number(value & 255n);
    value >>= 8n;
  }
  return { prefix, uuid };
}

/** Number of random bytes after the 48-bit timestamp of a UUIDv7. */
const randomLength = 10;

/**
 * A UUIDv7 (RFC 9562 section 5.7): 48 bits of `unixMillis`, the version, 74 of the 10
 * `random` bytes' bits and the variant.
 */
function uuidV7(unixMillis: number, random: Uint8Array): Uint8Array {
  if (!Number.isSafeInteger(unixMillis) || unixMillis < 0 || unixMillis >= 2 ** 48) {
    throw new RangeError("unixMillis must be a whole number of milliseconds below 2^48");
  }
  if (random.length !== randomLength) {
    throw new RangeError(`random must be ${randomLength} bytes`);
  }
  const uuid = new Uint8Array(uuidLength);
  uuid.set(random, uuidLength - randomLength);
  let time = unixMillis;
  for (let index = 5; index >= 0; index -= 1) {
    uuid[index] = time % 256;
    time = Math.floor(time / 256);
  }
  uuid[6] = 0x70 | ((uuid[6] ?? 0) & 0x0f);
  uuid[8] = 0x80 | ((uuid[8] ?? 0) & 0x3f);
  return uuid;
}

/**
 * Declares one type of ID: its prefix, an Effect Schema that accepts only IDs with that
 * prefix, and functions to mint and check one. The generated `ids.ts` calls this once
 * for each entry of the Rust registry.
 */
export function defineId<const Name extends string>(
  prefix: string,
  name: Name & Parameters<typeof Schema.brand<Name>>[0],
) {
  // JSON Schema patterns are Unicode, so only one with the `u` flag reaches an OpenAPI document.
  const pattern = new RegExp(`^${prefix}_${suffixPattern.source.slice(1)}`, "u");
  const schema = Schema.String.check(Schema.isPattern(pattern)).pipe(Schema.brand<Name>(name));
  const fromText = Schema.decodeUnknownSync(schema);
  /**
   * The ID minted at `unixMillis` milliseconds after the Unix epoch with `random` (10 bytes)
   * as its random bits. Throws a `RangeError` when either is out of range.
   */
  const fromParts = (unixMillis: number, random: Uint8Array) =>
    fromText(`${prefix}_${encodeSuffix(uuidV7(unixMillis, random))}`);
  return {
    /** The TypeID prefix of this type of ID, such as `msg`. */
    prefix,
    /** An Effect Schema of the branded ID: a string with this prefix and a valid suffix. */
    schema,
    fromParts,
    /**
     * A new ID, minted now from the clock and the platform's random source. IDs sort by
     * their millisecond; within one, in no order.
     */
    make: () => fromParts(Date.now(), crypto.getRandomValues(new Uint8Array(randomLength))),
    /** Whether `value` is an ID of this type. */
    is: Schema.is(schema),
  };
}

/** The branded string type of an ID declared with {@link defineId}. */
export type IdOf<Declared extends { readonly schema: Schema.Top }> = Declared["schema"]["Type"];

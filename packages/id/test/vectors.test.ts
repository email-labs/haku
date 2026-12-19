/** The shared cases in crates/id/tests/vectors.json, which haku-id runs too. */

import assert from "node:assert/strict";
import { test } from "node:test";
import { Schema } from "effect";

import vectors from "../../../crates/id/tests/vectors.json";
import * as ids from "../src/index";
import { decode, encode } from "../src/index";

const uuidBytes = (uuid: string) => Uint8Array.from(Buffer.from(uuid.replaceAll("-", ""), "hex"));

await test("valid TypeIDs decode and encode both ways", () => {
  for (const { name, typeid, prefix, uuid } of vectors.valid) {
    assert.deepEqual(decode(typeid), { prefix, uuid: uuidBytes(uuid) }, name);
    assert.equal(encode(prefix, uuidBytes(uuid)), typeid, name);
  }
});

await test("invalid TypeIDs are rejected", () => {
  for (const { name, typeid } of vectors.invalid) {
    assert.equal(decode(typeid), undefined, name);
  }
});

const declared = new Map<string, Schema.Top>();
for (const [name, value] of Object.entries(ids)) {
  if (typeof value === "object") {
    declared.set(name, value.schema);
  }
}

await test("typed IDs accept only their own prefix", () => {
  for (const name of declared.keys()) {
    assert.ok(
      vectors.typed.some(({ type, valid }) => valid && type === name),
      `vectors.json has no valid case for ${name}`,
    );
  }
  for (const { name, type, id, valid } of vectors.typed) {
    const schema = declared.get(type);
    assert.ok(schema, `vectors.json names ${type}, which @haku/id does not declare`);
    assert.equal(Schema.is(schema)(id), valid, name);
  }
});

const isUuidV7 = (id: string) => {
  const uuid = decode(id)?.uuid;
  assert.ok(uuid, id);
  assert.equal((uuid[6] ?? 0) >> 4, 7, "version 7");
  assert.equal((uuid[8] ?? 0) >> 6, 0b10, "RFC 9562 variant");
};

await test("IDs from parts are UUIDv7 and sort by millisecond", () => {
  const earlier = ids.MessageId.fromParts(1_700_000_000_000, new Uint8Array(10).fill(0xff));
  const later = ids.MessageId.fromParts(1_700_000_000_001, new Uint8Array(10));
  assert.ok(earlier < later);
  for (const id of [earlier, later]) {
    assert.ok(ids.MessageId.is(id));
    isUuidV7(id);
  }
});

await test("IDs from one millisecond differ by their random bits", () => {
  const first = ids.MessageId.fromParts(1_700_000_000_000, new Uint8Array(10).fill(1));
  const second = ids.MessageId.fromParts(1_700_000_000_000, new Uint8Array(10).fill(2));
  assert.notEqual(first, second);
  assert.ok(ids.MessageId.is(first) && ids.MessageId.is(second));
});

await test("fromParts rejects random bits of the wrong length", () => {
  assert.throws(() => ids.MessageId.fromParts(0, new Uint8Array(9)), RangeError);
});

await test("minted IDs are valid IDs of their type", () => {
  const id = ids.MessageId.make();
  assert.ok(ids.MessageId.is(id) && !ids.ThreadId.is(id));
  isUuidV7(id);
});

await test("one type of ID is not accepted where another is expected", () => {
  const message: ids.MessageId = ids.MessageId.make();
  // @ts-expect-error A MessageId is not a ThreadId.
  const thread: ids.ThreadId = message;
  // @ts-expect-error A plain string is not a MessageId.
  const text: ids.MessageId = "msg_01h455vb4pex5vsknk084sn02q";
  assert.ok(thread && text);
});

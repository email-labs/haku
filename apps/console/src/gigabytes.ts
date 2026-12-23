/** Storage as the console shows and asks for it, in gigabytes. The management API counts bytes. */
import { storageBytes } from "@haku/contract/storage-quotas";
import type { InstanceStorageQuota } from "@haku/sdk/management";
import { Schema } from "effect";

const bytesPerGigabyte = 1_000_000_000n;
const readable = new Intl.NumberFormat("en", { maximumFractionDigits: 2 });
const isBytes = Schema.is(storageBytes);

/**
 * A storage limit as typed. `none` stands for no size at all: unlimited, or for a Mail Account its
 * Instance's default. The size is kept meanwhile.
 */
export type Limit = { readonly none: boolean; readonly gigabytes: string };

/** A limit of the management API as its field shows it, down to the last byte. */
export function limitOfBytes(bytes: string | null): Limit {
  if (bytes === null) {
    return { none: true, gigabytes: "" };
  }
  const whole = BigInt(bytes) / bytesPerGigabyte;
  const rest = (BigInt(bytes) % bytesPerGigabyte).toString().padStart(9, "0").replace(/0+$/, "");
  return { none: false, gigabytes: rest === "" ? `${whole}` : `${whole}.${rest}` };
}

/** Whether a limit asks for a whole number of gigabytes above zero. */
const isWhole = ({ gigabytes }: Limit) => /^[1-9]\d*$/.test(gigabytes.trim());

/**
 * What the management API is sent for a limit as typed, or `undefined` when it is one that Haku
 * does not take. `stored` is the limit being edited, if there is one. Another client can have set
 * it to something else than whole gigabytes, and it stays to the byte while its text does.
 */
export function bytesOfLimit(limit: Limit, stored: string | null): string | null | undefined {
  const typed = limit.gigabytes.trim();
  if (limit.none) {
    return null;
  }
  if (stored !== null && typed === limitOfBytes(stored).gigabytes) {
    return stored;
  }
  const bytes = isWhole(limit) ? (BigInt(typed) * bytesPerGigabyte).toString() : "";
  return isBytes(bytes) ? bytes : undefined;
}

/** What to do about a limit that Haku does not take. `otherwise` names the field's switch. */
export const limitMistake = (limit: Limit, otherwise: string) =>
  `Enter ${isWhole(limit) ? "9,223,372,036 GB or less" : "a whole number of gigabytes"}, or turn on ${otherwise}.`;

/** Whether an Instance's mail has reached its limit, so that Haku refuses more. */
export const isFull = ({ usageBytes, limitBytes }: InstanceStorageQuota) =>
  limitBytes !== null && BigInt(usageBytes) >= BigInt(limitBytes);

/** A byte count of the management API as a fraction of another, from 0 to 1. */
export const shareOf = (bytes: string, limitBytes: string) =>
  limitBytes === "0" ? 1 : Math.min(1, Number(bytes) / Number(limitBytes));

/** A byte count of the management API in words, such as "1.5 GB". */
export function gigabytesText(bytes: string) {
  const gigabytes = Number(bytes) / Number(bytesPerGigabyte);
  // Rounded, a little mail would look like none.
  return gigabytes > 0 && gigabytes < 0.01 ? "Under 0.01 GB" : `${readable.format(gigabytes)} GB`;
}

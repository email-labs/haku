// PROTOTYPE (#273): deterministic mock helpers for shared pages. Throwaway; never merge to main.
/** Deterministic 32-bit FNV-1a hash so mock data is stable across SSR and client renders. */
export function hashString(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** Deterministic integer in [min, max] inclusive. */
export function seededInt(seed: string, min: number, max: number): number {
  if (max <= min) return min;
  return min + (hashString(seed) % (max - min + 1));
}

/** Deterministic element pick from a non-empty array. */
export function seededPick<T>(seed: string, items: readonly T[]): T {
  return items[hashString(seed) % items.length]!;
}

const NUMBER_FORMAT = new Intl.NumberFormat("en");

export function formatCount(value: number): string {
  return NUMBER_FORMAT.format(value);
}

/** The MB in a typed number of GB, or null when it is not a size of at least 0.1 GB. */
export function parseGigabytes(text: string): number | null {
  const gigabytes = Number(text.trim().replace(",", "."));
  return text.trim() && Number.isFinite(gigabytes) && gigabytes >= 0.1
    ? Math.round(gigabytes * 1024)
    : null;
}

/** The MB in a storage quota field that means "no limit" when it is blank, or null when it is not a size. */
export function parseLimit(text: string): number | null {
  return text.trim() ? parseGigabytes(text) : Infinity;
}

/** An amount of MB as a storage quota field takes it: a plain number of GB, or blank for no limit. */
export function toGigabytes(mb: number): string {
  if (mb === Infinity) return "";
  return String(Number((mb / 1024).toFixed(2)));
}

/** How much is stored: in GB, or in MB while it is less than one. A quota is always in GB. */
export function formatStored(mb: number): string {
  return mb >= 1024 ? `${toGigabytes(mb)} GB` : `${mb} MB`;
}

/** A storage quota in words. */
export function formatQuota(mb: number): string {
  return mb === Infinity ? "Unlimited" : `${toGigabytes(mb)} GB`;
}

/** How much of a storage quota is used. */
export function formatUsage(usedMb: number, quotaMb: number): string {
  return quotaMb === Infinity
    ? `${formatStored(usedMb)}, unlimited`
    : `${formatStored(usedMb)} of ${formatQuota(quotaMb)}`;
}

/** Deterministic hexadecimal token fragment of given length. */
export function seededHex(seed: string, length: number): string {
  let out = "";
  let step = 0;
  while (out.length < length) {
    out += hashString(`${seed}:${step}`).toString(16).padStart(8, "0");
    step += 1;
  }
  return out.slice(0, length);
}

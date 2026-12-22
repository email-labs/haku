// PROTOTYPE (#273): deterministic mock helpers for shared pages. Throwaway; never merge to main.
import type { PageDomain } from "./types";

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

/** Stable scope key used to reset in-memory UI state when switching Organizations or domains. */
export function domainsScopeKey(domains: readonly PageDomain[], prefix = ""): string {
  const names = domains.map((d) => d.primaryDomain).join(",");
  return prefix ? `${prefix}::${names}` : names;
}

const NUMBER_FORMAT = new Intl.NumberFormat("en");

export function formatCount(value: number): string {
  return NUMBER_FORMAT.format(value);
}

export function formatStorageMb(mb: number): string {
  if (mb >= 1024) {
    return `${(mb / 1024).toFixed(1)} GB`;
  }
  return `${Math.round(mb)} MB`;
}

export function formatStorageGb(gb: number): string {
  if (gb < 1) {
    return `${Math.round(gb * 1024)} MB`;
  }
  return `${gb.toFixed(1)} GB`;
}

export function slugifyName(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || "org";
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

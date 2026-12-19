/** The canonical form of Mail Account addresses, in which the registry and Compute store them. */

/** Lowercases the Domain of a valid address and keeps the local part, which is case-sensitive. */
export function canonicalizeAddress(address: string) {
  const separator = address.lastIndexOf("@") + 1;
  const domain = address.slice(separator).toLowerCase();
  return { address: address.slice(0, separator) + domain, domain };
}

/** Puts the start of an address in canonical form. Without an `@` it is all local part. */
export const canonicalizeAddressPrefix = (prefix: string) =>
  prefix.includes("@") ? canonicalizeAddress(prefix).address : prefix;

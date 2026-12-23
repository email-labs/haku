import type { Domain } from "@haku/sdk/management";

/**
 * The name of the server that mail apps and other mail servers connect to. Every Domain's MX
 * record names it, and it has no operation of its own.
 */
export const mailHostnameOf = ({ requiredRecords }: Domain) =>
  requiredRecords.find(({ purpose }) => purpose === "mx")?.expectedValue;

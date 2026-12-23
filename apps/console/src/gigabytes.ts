/** Storage as the console shows and asks for it, in gigabytes. The management API counts bytes. */

const bytesPerGigabyte = 1_000_000_000n;
const readable = new Intl.NumberFormat("en", { maximumFractionDigits: 2 });

/** The bytes in a whole number of gigabytes, as the management API takes them. */
export const bytesOfGigabytes = (gigabytes: string) =>
  (BigInt(gigabytes) * bytesPerGigabyte).toString();

/** A byte count of the management API as a fraction of another, from 0 to 1. */
export const shareOf = (bytes: string, limitBytes: string) =>
  limitBytes === "0" ? 1 : Math.min(1, Number(bytes) / Number(limitBytes));

/** A byte count of the management API in words, such as "1.5 GB". */
export function gigabytesText(bytes: string) {
  const gigabytes = Number(bytes) / Number(bytesPerGigabyte);
  // Rounded, a little mail would look like none.
  return gigabytes > 0 && gigabytes < 0.01 ? "Under 0.01 GB" : `${readable.format(gigabytes)} GB`;
}

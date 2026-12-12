import { createHmac, timingSafeEqual } from "node:crypto";

export const WAKE_TIMESTAMP_HEADER = "x-haku-wake-timestamp";
export const WAKE_SIGNATURE_HEADER = "x-haku-wake-signature";
export const DEFAULT_MAX_SKEW_SECONDS = 300;

const SIGNATURE_PREFIX = "v1=";
const HEX_64_PATTERN = /^[0-9a-f]{64}$/;

function canonicalPayload({ method, pathname, timestampSeconds, body }) {
  return `${timestampSeconds}.${method.toUpperCase()}.${pathname}.${body}`;
}

function computeDigestHex(secret, payload) {
  return createHmac("sha256", secret).update(payload).digest("hex");
}

/**
 * Signs a Compute -> Worker wake request with HMAC-SHA256 over timestamp, method, path and body.
 */
export function signWakeRequest({ secret, method = "POST", pathname = "/wake", body = "", timestampSeconds }) {
  if (!secret) {
    throw new Error("Wake signing requires a non-empty secret");
  }
  const ts = String(Math.trunc(timestampSeconds));
  const digest = computeDigestHex(secret, canonicalPayload({ method, pathname, timestampSeconds: ts, body }));
  return {
    [WAKE_TIMESTAMP_HEADER]: ts,
    [WAKE_SIGNATURE_HEADER]: `${SIGNATURE_PREFIX}${digest}`,
  };
}

/**
 * Verifies an incoming wake request in constant time and enforces a bounded replay window.
 */
export function verifyWakeRequest({
  secret,
  method,
  pathname,
  body,
  timestampHeader,
  signatureHeader,
  nowSeconds,
  maxSkewSeconds = DEFAULT_MAX_SKEW_SECONDS,
}) {
  if (!secret) {
    return { ok: false, status: 500, reason: "wake_secret_unconfigured" };
  }
  if (!timestampHeader || !signatureHeader) {
    return { ok: false, status: 401, reason: "missing_auth_headers" };
  }
  if (!/^\d+$/.test(timestampHeader)) {
    return { ok: false, status: 401, reason: "invalid_timestamp" };
  }

  const timestampSeconds = Number(timestampHeader);
  if (!Number.isSafeInteger(timestampSeconds) || Math.abs(nowSeconds - timestampSeconds) > maxSkewSeconds) {
    return { ok: false, status: 401, reason: "timestamp_out_of_window" };
  }

  if (!signatureHeader.startsWith(SIGNATURE_PREFIX)) {
    return { ok: false, status: 401, reason: "malformed_signature" };
  }
  const providedHex = signatureHeader.slice(SIGNATURE_PREFIX.length);
  if (!HEX_64_PATTERN.test(providedHex)) {
    return { ok: false, status: 401, reason: "malformed_signature" };
  }

  const expectedHex = computeDigestHex(
    secret,
    canonicalPayload({ method, pathname, timestampSeconds: timestampHeader, body }),
  );
  const provided = Buffer.from(providedHex, "hex");
  const expected = Buffer.from(expectedHex, "hex");

  if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
    return { ok: false, status: 401, reason: "invalid_signature" };
  }

  return { ok: true, status: 200, reason: "verified" };
}

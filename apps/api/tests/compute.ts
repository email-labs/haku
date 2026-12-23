/** Stands in for Compute's internal API in tests, behind the control-plane secret. */

import { Redacted, Schema } from "effect";

import { deploymentSecret } from "./management";

/** Answers one of Compute's operations from the JSON body of its request. */
type Operation = (body: unknown) => Response | Promise<Response>;

/** A response without a body, which is how Compute refuses and acknowledges. */
export const answer = (status: number) => new Response(null, { status });

/** Starts a Compute that has only the given operations, by path, and refuses any other secret. */
export const startCompute = (operations: Readonly<Record<string, Operation>>) =>
  Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    // Bun drops a quiet connection after 10 seconds, which would hide an answer that stalls.
    idleTimeout: 0,
    async fetch(request) {
      if (request.headers.get("Authorization") !== `Bearer ${Redacted.value(deploymentSecret)}`) {
        return answer(401);
      }
      const operation = operations[new URL(request.url).pathname];
      return request.method === "POST" && operation !== undefined
        ? operation(await request.json())
        : answer(404);
    },
  });

const recordChecksRequest = Schema.Struct({
  instance_id: Schema.String,
  domain: Schema.String,
  token: Schema.String,
});

/** Reads what the control plane sends to have a Domain's Required Records checked. */
export const decodeRecordChecksRequest = Schema.decodeUnknownSync(recordChecksRequest);

/** The host that Required MX records name. */
export const edgeHostname = "mx.example.test";

type Result = "passes" | "missing" | "mismatched" | "unknown";

const found = (result: Result, values: { readonly passes: string; readonly mismatched: string }) =>
  result === "passes" || result === "mismatched" ? values[result] : null;

/** The Record Checks of a Domain's ownership and MX records with these results. */
export const recordChecksOf = (
  { domain, token }: typeof recordChecksRequest.Type,
  { ownership, mx }: { readonly ownership: Result; readonly mx: Result },
) => [
  {
    purpose: "ownership",
    type: "TXT",
    name: `_haku.${domain}`,
    expected_value: token,
    found_value: found(ownership, { passes: token, mismatched: "other-proof" }),
    result: ownership,
  },
  {
    purpose: "mx",
    type: "MX",
    name: domain,
    expected_value: edgeHostname,
    found_value: found(mx, { passes: "Mx.Example.Test.", mismatched: "mail.other.test." }),
    result: mx,
  },
];

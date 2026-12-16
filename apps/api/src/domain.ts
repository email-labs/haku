/** Claims a Domain for an Instance and checks its Required Records. */

import { parseArgs } from "node:util";
import { and, eq, ne } from "drizzle-orm";
import { Context, Data, Effect, Schema } from "effect";
import { SecureRandom } from "effect/crypto";
import { FetchHttpClient, HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";

import { runCommand } from "./command";
import { controlPlaneConfig, domainName, registryUrl } from "./config";
import { Registry, registryLayer } from "./database";
import { domainClaims, domains, recordCheckResult, recordChecks } from "./schema";

class InvalidArguments extends Data.TaggedError("InvalidArguments")<{ message: string }> {}

class DomainClaimUnavailable extends Data.TaggedError("DomainClaimUnavailable")<{
  message: string;
  cause?: unknown;
}> {}

class ComputeRequestFailed extends Data.TaggedError("ComputeRequestFailed")<{
  message: string;
  cause?: unknown;
}> {}

const instanceUuid = Schema.String.check(Schema.isUUID());
const ownershipLabel = "_haku.";
// RFC 1035's DNS name limit includes the labels added for the ownership record.
const claimableDomain = domainName.check(Schema.isMaxLength(253 - ownershipLabel.length));

const recordCheckFields = {
  name: Schema.String,
  expected_value: Schema.String,
  found_value: Schema.NullOr(Schema.String),
  result: Schema.Literals(recordCheckResult.enumValues),
};
const TxtRecordCheck = Schema.Struct({ type: Schema.Literal("TXT"), ...recordCheckFields });
const MxRecordCheck = Schema.Struct({ type: Schema.Literal("MX"), ...recordCheckFields });
const RecordChecks = Schema.TupleWithRest(Schema.Tuple([TxtRecordCheck, MxRecordCheck]), [
  TxtRecordCheck,
]);

const parseCommand = Effect.fn("parseDomainCommand")(function* (args: readonly string[]) {
  const parsed = yield* Effect.try({
    try: () =>
      parseArgs({
        args: [...args],
        allowPositionals: true,
        strict: true,
        options: { instance: { type: "string" }, domain: { type: "string" } },
      }),
    catch: () => new InvalidArguments({ message: "Unknown or malformed option" }),
  });
  const [action] = parsed.positionals;
  if (parsed.positionals.length !== 1 || (action !== "claim" && action !== "check")) {
    return yield* new InvalidArguments({ message: "The action must be claim or check" });
  }
  const instanceId = yield* Schema.decodeUnknownEffect(instanceUuid)(parsed.values.instance).pipe(
    Effect.mapError(() => new InvalidArguments({ message: "--instance must be a UUID" })),
  );
  const domain = yield* Schema.decodeUnknownEffect(claimableDomain)(parsed.values.domain).pipe(
    Effect.mapError(
      () =>
        new InvalidArguments({
          message: "--domain must be a domain name that fits the ownership TXT name",
        }),
    ),
  );
  return { action, claim: { instanceId: instanceId.toLowerCase(), domain: domain.toLowerCase() } };
});

type Claim = Effect.Success<ReturnType<typeof parseCommand>>["claim"];

const claimFilter = ({ domain, instanceId }: Claim) =>
  and(eq(domainClaims.domain, domain), eq(domainClaims.instanceId, instanceId));

const refuseHeldDomain = Effect.fn("refuseHeldDomain")(function* (
  registry: Pick<Context.Service.Shape<typeof Registry>, "select">,
  { domain, instanceId }: Claim,
) {
  const [held] = yield* registry
    .select({ name: domains.name })
    .from(domains)
    .where(and(eq(domains.name, domain), ne(domains.instanceId, instanceId)))
    .pipe(
      Effect.mapError(
        (cause) =>
          new DomainClaimUnavailable({ message: "Could not check Domain ownership", cause }),
      ),
    );
  if (held !== undefined) {
    return yield* new DomainClaimUnavailable({
      message: "The Domain already belongs to another Instance",
    });
  }
});

const registerClaim = Effect.fn("registerDomainClaim")(function* (claim: Claim) {
  const registry = yield* Registry;
  yield* refuseHeldDomain(registry, claim);
  const token = yield* SecureRandom.SecureRandom.use((random) => random.uuidV4());
  yield* registry
    .insert(domainClaims)
    .values({ ...claim, token })
    .onConflictDoNothing({ target: [domainClaims.domain, domainClaims.instanceId] })
    .pipe(
      Effect.mapError(
        (cause) =>
          new DomainClaimUnavailable({ message: "Could not save the Domain claim", cause }),
      ),
    );
});

const claimToken = Effect.fn("domainClaimToken")(function* (claim: Claim) {
  const registry = yield* Registry;
  const [saved] = yield* registry
    .select({ token: domainClaims.token })
    .from(domainClaims)
    .where(claimFilter(claim))
    .pipe(
      Effect.mapError(
        (cause) =>
          new DomainClaimUnavailable({ message: "Could not read the Domain claim", cause }),
      ),
    );
  if (saved === undefined) {
    return yield* new DomainClaimUnavailable({ message: "No claim for this Domain and Instance" });
  }
  return saved.token;
});

const saveRecordChecks = Effect.fn("saveRecordChecks")(function* (
  claim: Claim,
  token: string,
  records: typeof RecordChecks.Type,
  action: Effect.Success<ReturnType<typeof parseCommand>>["action"],
) {
  const registry = yield* Registry;
  const [ownership, mx] = records;
  const savedRecords = action === "claim" ? [mx] : records;
  yield* registry
    .transaction((transaction) =>
      Effect.gen(function* () {
        // A claim can have no saved checks yet, so lock the claim to serialize replacements.
        const [current] = yield* transaction
          .select({ token: domainClaims.token })
          .from(domainClaims)
          .where(claimFilter(claim))
          .for("update");
        if (current?.token !== token) {
          return yield* new DomainClaimUnavailable({
            message: "The Domain claim changed during the check",
          });
        }
        yield* transaction
          .delete(recordChecks)
          .where(
            and(
              eq(recordChecks.domain, claim.domain),
              eq(recordChecks.instanceId, claim.instanceId),
              action === "claim" ? eq(recordChecks.recordType, "MX") : undefined,
            ),
          );
        yield* transaction.insert(recordChecks).values(
          savedRecords.map((record) => ({
            ...claim,
            recordType: record.type,
            recordName: record.name,
            expectedValue: record.expected_value,
            foundValue: record.found_value,
            result: record.result,
          })),
        );
        if (action === "check" && ownership.result === "passes") {
          yield* transaction
            .insert(domains)
            .values({ name: claim.domain, instanceId: claim.instanceId })
            .onConflictDoNothing();
          yield* refuseHeldDomain(transaction, claim);
        }
      }),
    )
    .pipe(
      Effect.mapError((cause) =>
        cause instanceof DomainClaimUnavailable
          ? cause
          : new DomainClaimUnavailable({ message: "Could not save the Record Checks", cause }),
      ),
    );
});

const checkRecords = Effect.fn("checkRecords")(function* (
  config: Effect.Success<typeof controlPlaneConfig>,
  claim: Claim,
  token: string,
) {
  const client = yield* HttpClient.HttpClient;
  const request = yield* HttpClientRequest.post(
    new URL("/internal/check-records", config.computeUrl),
  ).pipe(
    HttpClientRequest.bearerToken(config.secret),
    HttpClientRequest.bodyJson({ instance_id: claim.instanceId, domain: claim.domain, token }),
    Effect.mapError(
      (cause) =>
        new ComputeRequestFailed({ message: "Could not encode the Compute request", cause }),
    ),
  );
  const response = yield* client.execute(request).pipe(
    Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
    Effect.timeout("30 seconds"),
    Effect.mapError(
      (cause) => new ComputeRequestFailed({ message: "Could not reach the Compute API", cause }),
    ),
  );
  if (response.status !== 200) {
    return yield* new ComputeRequestFailed({
      message: `Compute refused the Record Check (HTTP ${response.status})`,
    });
  }
  const records = yield* HttpClientResponse.schemaBodyJson(RecordChecks)(response).pipe(
    Effect.timeout("30 seconds"),
    Effect.mapError(
      (cause) => new ComputeRequestFailed({ message: "Invalid Compute API response", cause }),
    ),
  );
  const [ownership, mx] = records;
  if (
    ownership.name !== `${ownershipLabel}${claim.domain}` ||
    ownership.expected_value !== `haku-verification=${token}` ||
    (ownership.result === "passes" && ownership.found_value !== ownership.expected_value) ||
    mx.name !== claim.domain
  ) {
    return yield* new ComputeRequestFailed({
      message: "Invalid Compute API response for this Domain claim",
    });
  }
  return records;
});

await runCommand(
  Effect.gen(function* () {
    const { action, claim } = yield* parseCommand(process.argv.slice(2));
    const url = yield* registryUrl;
    const config = yield* controlPlaneConfig;
    const records = yield* Effect.gen(function* () {
      if (action === "claim") yield* registerClaim(claim);
      const token = yield* claimToken(claim);
      const records = yield* checkRecords(config, claim, token);
      yield* saveRecordChecks(claim, token, records, action);
      if (action === "check") return records;
      return records.map((record) => {
        if (record.type === "MX") return record;
        const { type, name, expected_value } = record;
        return { type, name, expected_value };
      });
    }).pipe(Effect.provide(registryLayer(url)));
    process.stdout.write(`${JSON.stringify(records, null, 2)}\n`);
  }).pipe(Effect.provide([FetchHttpClient.layer, SecureRandom.layerWebCrypto])),
);

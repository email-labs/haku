/** Claims a Domain for an Instance and checks its Required Records. */

import { parseArgs } from "node:util";
import { and, eq, ne } from "drizzle-orm";
import { Context, Data, Effect, Schema } from "effect";
import { SecureRandom } from "effect/crypto";
import { FetchHttpClient, HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";

import { runCommand } from "./command";
import { controlPlaneConfig, registryUrl } from "./config";
import { Registry, registryLayer } from "./database";
import {
  domainClaims,
  domains,
  recordCheckPurpose,
  recordCheckResult,
  recordChecks,
} from "./schema";

class InvalidArguments extends Data.TaggedError("InvalidArguments")<{ message: string }> {}

class DomainClaimUnavailable extends Data.TaggedError("DomainClaimUnavailable")<{
  message: string;
  cause?: unknown;
}> {}

class DomainClaimChanged extends Data.TaggedError("DomainClaimChanged")<{
  message: string;
}> {}

class ComputeRequestFailed extends Data.TaggedError("ComputeRequestFailed")<{
  message: string;
  cause?: unknown;
}> {}

const instanceUuid = Schema.String.check(Schema.isUUID());
const RecordChecks = Schema.Array(
  Schema.Struct({
    purpose: Schema.Literals(recordCheckPurpose.enumValues),
    type: Schema.Literals(["TXT", "MX"]),
    name: Schema.String,
    expected_value: Schema.String,
    found_value: Schema.NullOr(Schema.String),
    result: Schema.Literals(recordCheckResult.enumValues),
  }),
);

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
  const domain = yield* Schema.decodeUnknownEffect(Schema.NonEmptyString)(
    parsed.values.domain,
  ).pipe(Effect.mapError(() => new InvalidArguments({ message: "--domain must be provided" })));
  return {
    action,
    claim: {
      instanceId: instanceId.toLowerCase(),
      domain: domain.replace(/[A-Z]/g, (letter) => letter.toLowerCase()),
    },
  };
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
  return saved?.token;
});

const saveRecordChecks = Effect.fn("saveRecordChecks")(function* (
  claim: Claim,
  token: string,
  records: typeof RecordChecks.Type,
  newClaim: boolean,
  admit: boolean,
) {
  const registry = yield* Registry;
  yield* registry
    .transaction((transaction) =>
      Effect.gen(function* () {
        if (newClaim) {
          yield* transaction
            .insert(domainClaims)
            .values({ ...claim, token })
            .onConflictDoNothing({ target: [domainClaims.domain, domainClaims.instanceId] });
        }
        // Lock the claim to serialize replacements, even when it has no saved checks.
        const [current] = yield* transaction
          .select({ token: domainClaims.token })
          .from(domainClaims)
          .where(claimFilter(claim))
          .for("update");
        if (current?.token !== token) {
          return yield* new DomainClaimChanged({
            message: "The Domain claim changed during the check",
          });
        }
        yield* transaction
          .delete(recordChecks)
          .where(
            and(
              eq(recordChecks.domain, claim.domain),
              eq(recordChecks.instanceId, claim.instanceId),
            ),
          );
        yield* transaction.insert(recordChecks).values(
          records.map((record) => ({
            ...claim,
            purpose: record.purpose,
            recordType: record.type,
            recordName: record.name,
            expectedValue: record.expected_value,
            foundValue: record.found_value,
            result: record.result,
          })),
        );
        if (admit) {
          yield* transaction
            .insert(domains)
            .values({ name: claim.domain, instanceId: claim.instanceId })
            .onConflictDoNothing();
        }
        yield* refuseHeldDomain(transaction, claim);
      }),
    )
    .pipe(
      Effect.mapError((cause) =>
        cause instanceof DomainClaimUnavailable || cause instanceof DomainClaimChanged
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
  if (response.status === 400) {
    return yield* new ComputeRequestFailed({
      message:
        "Compute refused the Domain name. Use a valid Domain whose ownership TXT name fits the DNS limit.",
    });
  }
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
  const [ownership, extraOwnership] = records.filter((record) => record.purpose === "ownership");
  const [mx, extraMx] = records.filter((record) => record.purpose === "mx");
  if (
    ownership === undefined ||
    extraOwnership !== undefined ||
    mx?.name !== claim.domain ||
    extraMx !== undefined
  ) {
    return yield* new ComputeRequestFailed({
      message: "Invalid Compute API response for this Domain claim",
    });
  }
  return { records, ownership };
});

await runCommand(
  Effect.gen(function* () {
    const { action, claim } = yield* parseCommand(process.argv.slice(2));
    const url = yield* registryUrl;
    const config = yield* controlPlaneConfig;
    const records = yield* Effect.gen(function* () {
      const registry = yield* Registry;
      yield* refuseHeldDomain(registry, claim);
      const savedToken = yield* claimToken(claim);
      if (savedToken === undefined && action === "check") {
        return yield* new DomainClaimUnavailable({
          message: "No claim for this Domain and Instance",
        });
      }
      const token =
        savedToken ?? (yield* SecureRandom.SecureRandom.use((random) => random.uuidV4()));
      const { records, ownership } = yield* checkRecords(config, claim, token);
      yield* saveRecordChecks(
        claim,
        token,
        records,
        savedToken === undefined,
        action === "check" && ownership.result === "passes",
      );
      return records;
    }).pipe(
      // A concurrent first claim may have saved its token while Compute was checking ours.
      Effect.retry({ times: 1, while: (failure) => failure._tag === "DomainClaimChanged" }),
      Effect.provide(registryLayer(url)),
    );
    process.stdout.write(`${JSON.stringify(records, null, 2)}\n`);
  }).pipe(Effect.provide([FetchHttpClient.layer, SecureRandom.layerWebCrypto])),
);

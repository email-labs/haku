/** Generates or verifies the committed management API OpenAPI document. */

import { readFile, writeFile } from "node:fs/promises";
import { OpenApi } from "effect/http-api";

import { storageQuotaApi } from "../src/storage-quotas";

const snapshot = new URL("../openapi.json", import.meta.url);
const document = JSON.stringify(OpenApi.fromApi(storageQuotaApi), null, 2) + "\n";

if (process.argv.includes("--check")) {
  if ((await readFile(snapshot, "utf8")) !== document) {
    throw new Error(
      "OpenAPI snapshot is stale. Run bun run --filter @haku/contract openapi:generate.",
    );
  }
} else {
  await writeFile(snapshot, document);
}

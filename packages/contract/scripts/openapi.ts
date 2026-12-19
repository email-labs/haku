/** Generates or verifies the committed management API OpenAPI document. */

import { readFile, writeFile } from "node:fs/promises";
import { OpenApi } from "effect/http-api";

import { managementApi } from "../src/management-api";

const snapshot = new URL("../openapi.json", import.meta.url);
const document = JSON.stringify(OpenApi.fromApi(managementApi), null, 2) + "\n";

if (process.argv.includes("--check")) {
  if ((await readFile(snapshot, "utf8")) !== document) {
    throw new Error(
      "OpenAPI snapshot is stale. Run bun run --filter @haku/contract openapi:generate.",
    );
  }
} else {
  await writeFile(snapshot, document);
}

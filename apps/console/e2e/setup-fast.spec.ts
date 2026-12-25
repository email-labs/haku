import { domain } from "@haku/contract/domains";
import { instance } from "@haku/contract/instances";
import { expect } from "@playwright/test";
import { Schema } from "effect";

import { administrator, apiLog, publish, test } from "./install";

const decodeInstance = Schema.decodeUnknownSync(instance);
const decodeDomain = Schema.decodeUnknownSync(domain);

test("fast-setup prepares the Administrator and verified Primary Domain via API", async ({
  request,
}) => {
  const link = /^http:\S+\/setup#token=(\S+)$/m.exec(await apiLog());
  expect(link, "setup link in api log").not.toBeNull();
  const token = link?.[1] ?? "";
  const origin = `http://localhost:${process.env["HAKU_CONSOLE_PORT"] ?? "8090"}`;

  const created = await request.post("/v1/setup", {
    headers: { origin },
    data: {
      token,
      administrator: { name: administrator.name, email: administrator.email },
      organizationName: administrator.organization,
      instanceLimitBytes: null,
      mailAccountDefaultBytes: "10000000000",
      domain: "example.test",
    },
  });
  expect(created.status()).toBe(201);
  const { primaryDomain } = decodeInstance(await created.json());

  const read = await request.get(`/v1/domains/${primaryDomain.id}`);
  expect(read.status()).toBe(200);
  const primary = decodeDomain(await read.json());
  const ownership = primary.requiredRecords.find(
    (item) => item.purpose === "ownership" && item.type === "TXT",
  );
  expect(ownership).toBeDefined();

  await publish({
    "_haku.example.test.": [[ownership?.expectedValue ?? ""]],
    "example.test.": ["mx.example.test."],
  });

  const checked = await request.post(`/v1/domains/${primaryDomain.id}/record-checks`, {
    headers: { origin },
  });
  expect(checked.status()).toBe(200);
  const verified = decodeDomain(await checked.json());
  expect(verified.status).toBe("admitted");
});

/** The access rules every management API endpoint follows, as tests any endpoint can be added to. */

import { DomainId, InstanceId, MailAccountId, OrganizationId } from "@haku/id";
import { describe, expect, test } from "bun:test";
import { Redacted } from "effect";

import {
  deploymentSecret,
  expectProblem,
  type ManagementRequest,
  type TestManagementApi,
  type TestUser,
} from "./management";

const resourceIds = [OrganizationId, InstanceId, DomainId, MailAccountId];

/** The same request for a resource that does not exist: every ID in its path is a new one. */
const forNothing = (request: ManagementRequest): ManagementRequest => ({
  ...request,
  path: resourceIds.reduce(
    (path, type) => path.replace(new RegExp(`${type.prefix}_[0-9a-z]{26}`, "g"), type.make),
    request.path,
  ),
});

/**
 * Tests who may call an endpoint. `prepare` makes a resource that `owner` owns and returns a
 * request for it that succeeds; it runs again for every test, so the request may consume it.
 *
 * ```ts
 * accessTests(api, "GET /v1/organizations/{id}", async (owner) => ({
 *   path: `/v1/organizations/${await api.createOrganization(owner)}`,
 * }));
 * ```
 *
 * Set `anyCaller` on an endpoint with no ID in its path, which every User may call for themselves.
 * Its answer to another User must not name any of the owner's Organizations.
 */
export function accessTests(
  api: TestManagementApi,
  endpoint: string,
  prepare: (owner: TestUser) => Promise<ManagementRequest>,
  { anyCaller = false }: { readonly anyCaller?: boolean } = {},
) {
  const setUp = async () => {
    const owner = await api.createUser();
    const request = await prepare(owner);
    const changes = (request.method ?? (request.payload === undefined ? "GET" : "POST")) !== "GET";
    return { owner, request, changes };
  };

  describe(`access to ${endpoint}`, () => {
    test("its owner is accepted with a session and with a full key", async () => {
      for (const credential of ["session", "fullKey"] as const) {
        const { owner, request } = await setUp();
        expect((await api.request(request, owner[credential])).ok).toBe(true);
      }
    });

    test("no credentials, unknown ones and the deployment secret are refused", async () => {
      const { request } = await setUp();
      for (const credentials of [
        {},
        { authorization: "Bearer unknown" },
        { authorization: `Bearer ${Redacted.value(deploymentSecret)}` },
        { cookie: "better-auth.session_token=forged.signature" },
      ]) {
        await expectProblem(await api.request(request, credentials), 401, "unauthorized");
      }
    });

    test("another User learns nothing", async () => {
      const { owner, request } = await setUp();
      const other = await api.createUser();
      for (const credentials of [other.session, other.fullKey]) {
        const response = await api.request(request, credentials);
        if (anyCaller) {
          expect(response.ok).toBe(true);
          const owned = await api.request({ path: "/v1/organizations" }, owner.session);
          const body = await response.text();
          for (const id of (await owned.text()).match(/org_[0-9a-z]{26}/g) ?? []) {
            expect(body).not.toContain(id);
          }
        } else {
          const missing = await api.request(forNothing(request), credentials);
          expect(await response.clone().text()).toBe(await missing.text());
          await expectProblem(response, 404, "not-found");
        }
      }
    });

    test("a read key reads and is refused a change", async () => {
      const { owner, request, changes } = await setUp();
      const response = await api.request(request, owner.readKey);
      if (changes) {
        await expectProblem(response, 403, "forbidden");
      } else {
        expect(response.ok).toBe(true);
      }
    });

    test("the Administrator is accepted", async () => {
      const { request } = await setUp();
      expect((await api.request(request, api.administrator.session)).ok).toBe(true);
    });

    test("a session from another origin is refused a change", async () => {
      const { owner, request, changes } = await setUp();
      const { cookie = "" } = owner.session;
      for (const headers of [{ cookie }, { cookie, origin: "https://evil.example" }]) {
        const response = await api.request(request, headers);
        if (changes) {
          await expectProblem(response, 403, "forbidden");
        } else {
          expect(response.ok).toBe(true);
        }
      }
    });
  });
}

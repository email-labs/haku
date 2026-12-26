/** The storage limits in Settings, and the alert on every page of a domain that is full. */
import { DomainId } from "@haku/id";
import type { InstanceStorageQuota } from "@haku/sdk/management";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { expect, test, vi } from "vitest";

import {
  type Answer,
  answers,
  drops,
  first,
  goOffline,
  goOnline,
  instance,
  instanceStorageQuota,
  open,
  organizationId,
  problem,
  readStorageQuota,
  serve,
  serveUntilDropped,
} from "./signed-in";

const settings = `/${organizationId}/${first.id}/settings`;
const update = `PATCH /v1/instances/${first.id}/storage-quota`;
const gives = (more?: Partial<InstanceStorageQuota>) => () =>
  Response.json(instanceStorageQuota(more));
const fullAlert = () => screen.findByText("example.test has no storage left");

const field = (name: string) => screen.findByRole<HTMLInputElement>("textbox", { name });
const all = () => field("All mail together");
const each = () => field("Each mail account");
const type = (input: HTMLElement, value: string) => fireEvent.change(input, { target: { value } });
const toggle = (name: string) => screen.getByRole("switch", { name: `Unlimited ${name}` });
const save = () => screen.getByRole("button", { name: "Save limits" });
const isDisabled = (element: HTMLElement) => element.getAttribute("aria-disabled") === "true";

/** Answers a change as the API does, and records what each asked for. */
function taking(asked: unknown[], stored: InstanceStorageQuota): Answer {
  return async (_, request) => {
    const body: unknown = await request.json();
    asked.push(body);
    const changed = { ...stored, ...(typeof body === "object" ? body : {}) };
    answers[readStorageQuota] = () => Response.json(changed);
    return Response.json(changed);
  };
}

test("Settings show what a domain uses against its limits", async () => {
  serve({});
  open(settings);
  expect((await all()).value).toBe("10");
  expect((await each()).value).toBe("5");
  screen.getByText("2 GB of 10 GB");
  expect(isDisabled(save())).toBe(true);
});

test("each limit changes by itself, in GB or to unlimited", async () => {
  const asked: unknown[] = [];
  serve({ [update]: taking(asked, instanceStorageQuota()) });
  open(settings);
  type(await all(), " 25 ");
  fireEvent.click(save());
  await screen.findByText("2 GB of 25 GB");
  await waitFor(async () => expect((await all()).value).toBe("25"));
  fireEvent.click(toggle("Each mail account"));
  fireEvent.click(save());
  await waitFor(() => expect(asked).toHaveLength(2));
  expect(asked).toEqual([{ limitBytes: "25000000000" }, { mailAccountDefaultBytes: null }]);
});

test.each([
  ["1.5", /whole number of gigabytes, or turn on Unlimited/],
  ["1,5", /whole number of gigabytes/],
  ["0", /whole number of gigabytes/],
  ["-1", /whole number of gigabytes/],
  ["", /whole number of gigabytes/],
  ["9223372037", /9,223,372,036 GB or less/],
  ["9".repeat(60), /9,223,372,036 GB or less/],
])("a limit of “%s” is marked beside its field and kept", async (typed, mistake) => {
  const change = vi.fn();
  serve({ [update]: change });
  open(settings);
  const input = await each();
  type(input, typed);
  fireEvent.click(save());
  await screen.findByText(mistake);
  expect(input.value).toBe(typed);
  expect(input.getAttribute("aria-invalid")).toBe("true");
  expect(document.activeElement).toBe(input);
  expect(change).not.toHaveBeenCalled();
});

test("the largest limit that Haku takes is saved to the byte", async () => {
  const asked: unknown[] = [];
  serve({ [update]: taking(asked, instanceStorageQuota()) });
  open(settings);
  type(await all(), "9223372036");
  fireEvent.click(save());
  await screen.findByText("2 GB of 9,223,372,036 GB");
  expect(asked).toEqual([{ limitBytes: "9223372036000000000" }]);
});

test.each([
  ["1073741824", "1.073741824"],
  ["1", "0.000000001"],
  ["0", "0"],
  ["9223372036854775807", "9223372036.854775807"],
])("a stored limit of %s bytes does not change by saving another", async (stored, shown) => {
  const asked: unknown[] = [];
  const storageQuota = instanceStorageQuota({ limitBytes: stored });
  serve({
    [readStorageQuota]: () => Response.json(storageQuota),
    [update]: taking(asked, storageQuota),
  });
  open(settings);
  const input = await all();
  expect(input.value).toBe(shown);
  // Edited and put back, it is still the same limit.
  type(input, "7");
  type(input, shown);
  expect(isDisabled(save())).toBe(true);
  type(await each(), "6");
  fireEvent.click(save());
  await waitFor(() => expect(asked).toEqual([{ mailAccountDefaultBytes: "6000000000" }]));
});

test("a limit that a billing plan sets is read-only and says why", async () => {
  const asked: unknown[] = [];
  const storageQuota = instanceStorageQuota({ billingManaged: true });
  serve({
    [readStorageQuota]: () => Response.json(storageQuota),
    [update]: taking(asked, storageQuota),
  });
  open(settings);
  type(await each(), "6");
  screen.getByText("Your billing plan sets this limit, so it cannot be changed here.");
  screen.getByText("2 GB of 10 GB");
  expect(screen.queryByRole("textbox", { name: "All mail together" })).toBeNull();
  fireEvent.click(save());
  await waitFor(() => expect(asked).toEqual([{ mailAccountDefaultBytes: "6000000000" }]));
});

test("a limit that a billing plan took over is refused, and the other stays typed", async () => {
  serve({
    [update]: () => {
      answers[readStorageQuota] = gives({ billingManaged: true });
      return problem(403, "billing-managed");
    },
  });
  open(settings);
  type(await all(), "25");
  type(await each(), "6");
  fireEvent.click(save());
  await screen.findByText(/Your billing plan now sets the limit of all mail together/);
  await screen.findByText("Your billing plan sets this limit, so it cannot be changed here.");
  expect((await each()).value).toBe("6");
  expect(isDisabled(save())).toBe(false);
});

test.each(drops)("new limits show when the connection drops %s", async (drop) => {
  serve({});
  const changed = instanceStorageQuota({ limitBytes: "25000000000" });
  const reconnect = serveUntilDropped(drop, update, changed, {
    [readStorageQuota]: () => Response.json(changed),
  });
  open(settings);
  type(await all(), "25");
  fireEvent.click(save());
  await screen.findByText("2 GB of 25 GB");
  await waitFor(() => expect(isDisabled(save())).toBe(true));
  expect((await all()).value).toBe("25");
  await reconnect();
});

test("limits whose answer was lost are unconfirmed until they are seen", async () => {
  serve({ [update]: () => problem(503, "unavailable") });
  open(settings);
  type(await all(), "25");
  fireEvent.click(save());
  await screen.findByText(/Haku did not confirm the new limits/);
  expect((await all()).value).toBe("25");
  expect(isDisabled(save())).toBe(false);

  answers[readStorageQuota] = gives({ limitBytes: "25000000000" });
  fireEvent(window, new Event("visibilitychange"));
  await screen.findByText("2 GB of 25 GB");
  await waitFor(() => expect(screen.queryByText(/did not confirm/)).toBeNull());
  // It is not being edited any more, so it follows what others set.
  answers[readStorageQuota] = gives({ limitBytes: "30000000000" });
  fireEvent(window, new Event("visibilitychange"));
  await waitFor(async () => expect((await all()).value).toBe("30"));
});

test("limits saved offline are unconfirmed, and can be saved again", async () => {
  const asked: unknown[] = [];
  serve({});
  open(settings);
  type(await all(), "25");
  goOffline();
  answers[update] = () => Promise.reject(new TypeError("Failed to fetch"));
  fireEvent.click(save());
  await screen.findByText(/Haku did not confirm the new limits/);
  expect((await all()).value).toBe("25");
  goOnline();
  answers[update] = taking(asked, instanceStorageQuota());
  fireEvent.click(save());
  await screen.findByText("2 GB of 25 GB");
  expect(asked).toHaveLength(1);
});

test("what is typed stays when others change the limits meanwhile", async () => {
  serve({});
  open(settings);
  type(await all(), "25");
  answers[readStorageQuota] = gives({
    limitBytes: "7000000000",
    mailAccountDefaultBytes: "3000000000",
  });
  fireEvent(window, new Event("visibilitychange"));
  await screen.findByText("2 GB of 7 GB");
  expect((await each()).value).toBe("3");
  expect((await all()).value).toBe("25");
});

test("limits saved twice at once send one request", async () => {
  const change = vi.fn(() => new Promise<Response>(() => {}));
  serve({ [update]: change });
  open(settings);
  type(await all(), "25");
  const button = save();
  button.click();
  button.click();
  await screen.findByRole("button", { name: "Saving limits" });
  expect(change).toHaveBeenCalledOnce();
});

test("Settings work without knowing the storage, which can be read again", async () => {
  serve({ [readStorageQuota]: () => problem(503, "unavailable") });
  open(settings);
  const alert = await screen.findByRole("alert", undefined, { timeout: 6000 });
  expect(alert.textContent).toContain("Haku did not answer");
  screen.getByRole("textbox", { name: "Name" });
  screen.getByRole("button", { name: "Delete everything" });
  answers[readStorageQuota] = gives();
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  await screen.findByText("2 GB of 10 GB");
}, 12_000);

test("every page of a full domain says so and leads to its Settings", async () => {
  const domain = {
    ...first.primaryDomain,
    instanceId: first.id,
    isPrimary: true,
    requiredRecords: [],
  };
  serve({
    [readStorageQuota]: gives({ usageBytes: "10000000000" }),
    [`GET /v1/instances/${first.id}/domains`]: () =>
      Response.json({ data: [domain], nextCursor: null }),
    [`GET /v1/instances/${first.id}/mail-accounts`]: () =>
      Response.json({ data: [], nextCursor: null }),
    [`GET /v1/domains/${domain.id}`]: () => Response.json(domain),
    [`POST /v1/domains/${domain.id}/record-checks`]: () => Response.json(domain),
  });
  const router = open(`/${organizationId}/${first.id}/mail-accounts`);
  for (const page of ["domains", `domains/${domain.id}`, "settings", "mail-accounts"]) {
    // oxlint-disable-next-line no-await-in-loop -- each page has the alert before the next one is opened
    await router.navigate({ to: `/${organizationId}/${first.id}/${page}` });
    // oxlint-disable-next-line no-await-in-loop -- each page has the alert before the next one is opened
    await fullAlert();
  }
  fireEvent.click(screen.getByRole("link", { name: "Open Settings" }));
  await screen.findByRole("heading", { name: "Settings", level: 1 });
  expect(router.history.location.pathname).toBe(settings);
});

test.each([
  ["one byte is left", { usageBytes: "9223372036854775806", limitBytes: "9223372036854775807" }],
  ["there is no limit", { usageBytes: "9223372036854775807", limitBytes: null }],
])("a domain is not full while %s", async (_, storageQuota) => {
  serve({ [readStorageQuota]: gives(storageQuota) });
  open(settings);
  await all();
  expect(screen.queryByText(/no storage left/)).toBeNull();
});

test("a domain whose limit is below its usage is full, until the limit is raised", async () => {
  serve({
    [readStorageQuota]: gives({ limitBytes: "1000000000" }),
    [update]: taking([], instanceStorageQuota({ limitBytes: "1000000000" })),
  });
  open(settings);
  await fullAlert();
  type(await all(), "3");
  fireEvent.click(save());
  await screen.findByText("2 GB of 3 GB");
  expect(screen.queryByText(/no storage left/)).toBeNull();
});

test("a full domain under a billing plan points to the plan", async () => {
  serve({ [readStorageQuota]: gives({ usageBytes: "10000000000", billingManaged: true }) });
  open(settings);
  await fullAlert();
  screen.getByText(/or your billing plan gives it more storage/);
});

test("another domain has its own storage", async () => {
  const second = {
    ...instance("other.test"),
    primaryDomain: { ...first.primaryDomain, id: DomainId.make(), name: "other.test" },
  };
  serve({
    [readStorageQuota]: gives({ usageBytes: "10000000000" }),
    [`GET /v1/organizations/${organizationId}/instances`]: () =>
      Response.json({ data: [first, second], nextCursor: null }),
    [`GET /v1/instances/${second.id}/storage-quota`]: gives({ usageBytes: "0" }),
  });
  open(settings);
  await fullAlert();
  type(await all(), "25");
  const [selector] = screen.getAllByRole("combobox", { name: /^Domain:/ });
  if (selector) {
    fireEvent.click(selector);
  }
  fireEvent.click(await screen.findByRole("option", { name: /other\.test/ }));
  await screen.findByText("0 GB of 10 GB");
  expect(screen.queryByText(/no storage left/)).toBeNull();
  expect((await all()).value).toBe("10");
});

test("a limit put back is no edit, so it follows what others set and is not sent", async () => {
  const asked: unknown[] = [];
  serve({ [update]: taking(asked, instanceStorageQuota({ limitBytes: "15000000000" })) });
  open(settings);
  type(await all(), "20");
  type(await all(), "10");
  answers[readStorageQuota] = gives({ limitBytes: "15000000000" });
  fireEvent(window, new Event("visibilitychange"));
  await screen.findByText("2 GB of 15 GB");
  expect((await all()).value).toBe("15");
  expect(isDisabled(save())).toBe(true);
  type(await each(), "6");
  fireEvent.click(save());
  await waitFor(() => expect(asked).toEqual([{ mailAccountDefaultBytes: "6000000000" }]));
});

test("a limit that others set to what is typed is no edit any more", async () => {
  serve({});
  open(settings);
  type(await all(), "20");
  for (const limit of ["20", "15"]) {
    answers[readStorageQuota] = gives({ limitBytes: `${limit}000000000` });
    fireEvent(window, new Event("visibilitychange"));
    // oxlint-disable-next-line no-await-in-loop -- the second change comes after the first is shown
    await screen.findByText(`2 GB of ${limit} GB`);
  }
  expect((await all()).value).toBe("15");
});

test("a billing refusal holds until the limits are read again", async () => {
  const asked: unknown[] = [];
  serve({
    [update]: () => {
      answers[readStorageQuota] = () => problem(503, "unavailable");
      return problem(403, "billing-managed");
    },
  });
  const router = open(settings);
  type(await all(), "25");
  type(await each(), "6");
  fireEvent.click(save());
  await screen.findByText("Your billing plan sets this limit, so it cannot be changed here.");
  expect(screen.queryByRole("textbox", { name: "All mail together" })).toBeNull();

  answers[update] = async (_, request) => {
    asked.push(await request.json());
    return problem(503, "unavailable");
  };
  fireEvent.click(save());
  await waitFor(() => expect(asked).toEqual([{ mailAccountDefaultBytes: "6000000000" }]));

  // Also on coming back to the page.
  await router.navigate({ to: `/${organizationId}/${first.id}/domains` });
  await router.navigate({ to: settings });
  await screen.findByText("Your billing plan sets this limit, so it cannot be changed here.");

  answers[readStorageQuota] = gives({ limitBytes: "30000000000" });
  fireEvent(window, new Event("visibilitychange"));
  await waitFor(async () => expect((await all()).value).toBe("30"));
});

test("storage that fills up shows on the next page of the domain", async () => {
  const domain = {
    ...first.primaryDomain,
    instanceId: first.id,
    isPrimary: true,
    requiredRecords: [],
  };
  serve({
    [`GET /v1/instances/${first.id}/domains`]: () =>
      Response.json({ data: [domain], nextCursor: null }),
    [`GET /v1/instances/${first.id}/mail-accounts`]: () =>
      Response.json({ data: [], nextCursor: null }),
  });
  const read = vi.fn(gives());
  answers[readStorageQuota] = read;
  const router = open(`/${organizationId}/${first.id}/domains`);
  await screen.findByRole("heading", { name: "Domains", level: 1 });
  await waitFor(() => expect(read).toHaveBeenCalledOnce());
  expect(screen.queryByText(/no storage left/)).toBeNull();

  answers[readStorageQuota] = gives({ usageBytes: "10000000000" });
  await router.navigate({ to: `/${organizationId}/${first.id}/mail-accounts` });
  await fullAlert();
});

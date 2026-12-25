/** The API process rejects bad deployment settings before opening connections. */
import { expect, test } from "bun:test";

const settings = {
  HAKU_COMPUTE_URL: "http://compute:8081",
  HAKU_CONTROL_PLANE_SECRET: "a".repeat(64),
  HAKU_AUTH_SECRET: "b".repeat(64),
  HAKU_REGISTRY_URL: "postgres://localhost/haku",
  HAKU_EDGE_HOSTNAME: "mx.example.test",
};

const maxConcurrentSpawns = 4;
let activeSpawns = 0;
const waitingSpawns: (() => void)[] = [];

async function withSpawnSlot<T>(work: () => Promise<T>): Promise<T> {
  if (activeSpawns >= maxConcurrentSpawns) {
    await new Promise<void>((resolve) => {
      waitingSpawns.push(resolve);
    });
  }
  activeSpawns += 1;
  try {
    return await work();
  } finally {
    activeSpawns -= 1;
    waitingSpawns.shift()?.();
  }
}

async function rejects(name: string, changes: Record<string, string>) {
  return withSpawnSlot(async () => {
    const proc = Bun.spawn([process.execPath, import.meta.dir + "/../src/server.ts"], {
      env: { ...settings, ...changes },
      stdout: "pipe",
      stderr: "pipe",
    });
    const timer = setTimeout(() => proc.kill(), 15_000);
    try {
      const [exitCode, stdout, stderr] = await Promise.all([
        proc.exited,
        new Response(proc.stdout).text(),
        new Response(proc.stderr).text(),
      ]);
      expect(exitCode).toBe(1);
      const output = stdout + stderr;
      expect(output).toContain(`Missing or invalid setting ${name}`);
      expect(output).not.toContain("sentinel");
    } finally {
      clearTimeout(timer);
    }
  });
}

const testTimeout = 15_000;

test.concurrent(
  "a partial SMTP configuration names the missing sender",
  () => rejects("HAKU_SMTP_FROM", { HAKU_SMTP_URL: "smtp://sentinel.test" }),
  testTimeout,
);

// Some mail libraries read options from the URL, among them ones that turn TLS off.
for (const [flaw, value] of Object.entries({
  "options in it": "smtp://sentinel.test/?ignoreTLS=true",
  "a path": "smtp://sentinel.test/path",
  "a user without a password": "smtp://sentinel@sentinel.test",
  "a password without a user": "smtp://:sentinel@sentinel.test",
  "a password that is not percent-encoded": "smtp://user:sentinel%@sentinel.test",
})) {
  test.concurrent(
    `rejects an SMTP URL with ${flaw}`,
    () => rejects("HAKU_SMTP_URL", { HAKU_SMTP_URL: value, HAKU_SMTP_FROM: "haku@example.test" }),
    testTimeout,
  );
}

for (const name of Object.keys(settings)) {
  test.concurrent(`requires ${name}`, () => rejects(name, { [name]: "" }), testTimeout);
}

for (const [name, value] of Object.entries({
  HAKU_API_BIND: "http://sentinel.test:1234/path",
  HAKU_REGISTRY_URL: "postgres://sentinel:invalid",
  HAKU_COMPUTE_URL: "https://sentinel.test/path",
  HAKU_EDGE_HOSTNAME: "sentinel test",
  HAKU_AUTH_SECRET: settings.HAKU_CONTROL_PLANE_SECRET,
  HAKU_BILLING_SECRET: settings.HAKU_AUTH_SECRET,
  HAKU_PUBLIC_URL: "https://sentinel.test/path",
  HAKU_CONSOLE_PORT: "65536",
  HAKU_SMTP_URL: "https://sentinel.test",
  HAKU_SMTP_FROM: "sentinel",
  HAKU_GITHUB_CLIENT_ID: "sentinel id",
  HAKU_GITHUB_CLIENT_SECRET: "sentinel secret",
})) {
  test.concurrent(`rejects invalid ${name}`, () => rejects(name, { [name]: value }), testTimeout);
}

test.concurrent(
  "a sender needs an SMTP server",
  () => rejects("HAKU_SMTP_URL", { HAKU_SMTP_FROM: "Haku <sentinel@example.test>" }),
  testTimeout,
);

test.concurrent(
  "GitHub needs both credentials",
  async () => {
    await Promise.all([
      rejects("HAKU_GITHUB_CLIENT_ID", { HAKU_GITHUB_CLIENT_SECRET: "sentinel" }),
      rejects("HAKU_GITHUB_CLIENT_SECRET", { HAKU_GITHUB_CLIENT_ID: "sentinel" }),
    ]);
  },
  testTimeout,
);

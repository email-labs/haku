/** Runs `haku` as a process of its own, as an Administrator does, against a stand-in for Compute. */

import { expect } from "bun:test";
import { Redacted } from "effect";

import { deploymentSecret } from "./management";

const secret = Redacted.value(deploymentSecret);

/** Runs a Server Command to its end and checks that it never prints the control-plane secret. */
export async function runHaku(
  args: readonly string[],
  computeUrl: string,
  extraEnv: Readonly<Record<string, string>> = {},
) {
  const command = Bun.spawn([process.execPath, `${import.meta.dir}/../src/haku.ts`, ...args], {
    env: {
      ...process.env,
      HAKU_COMPUTE_URL: computeUrl,
      HAKU_CONTROL_PLANE_SECRET: secret,
      ...extraEnv,
    },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [code, stdout, stderr] = await Promise.all([
    command.exited,
    new Response(command.stdout).text(),
    new Response(command.stderr).text(),
  ]);
  expect(stdout + stderr).not.toContain(secret);
  return { code, stdout, stderr };
}

/** Expects a command that printed no result and failed with this message. */
export function expectFailure(
  { code, stdout, stderr }: Awaited<ReturnType<typeof runHaku>>,
  message: string,
) {
  expect(stderr).toContain(message);
  expect(stdout).toBe("");
  expect(code).toBe(1);
}

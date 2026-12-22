/** Runs the `haku` entry point as the `api` image does. */
import { expect, test } from "bun:test";

for (const args of [[], ["reset"]]) {
  test(`haku ${args.join(" ") || "without a command"} lists the commands and fails`, () => {
    const { exitCode, stdout, stderr } = Bun.spawnSync([
      process.execPath,
      `${import.meta.dir}/../src/haku.ts`,
      ...args,
    ]);
    expect(exitCode).toBe(1);
    expect(stdout.toString()).toBe("");
    for (const command of [
      "setup",
      "setup-link",
      "sign-in-link",
      "storage-quota",
      "domain",
      "sending",
      "dkim",
    ]) {
      expect(stderr.toString()).toMatch(new RegExp(`[ ,]${command}(?:,|\\s)`));
    }
  });
}

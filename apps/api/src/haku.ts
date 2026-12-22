#!/usr/bin/env bun
/** The `haku` entry point of the `api` image, which runs the Server Command its first argument names. */

import { runCommand } from "./command";
import { dkimCommand } from "./dkim";
import { domainCommand } from "./domain";
import { sendingCommand } from "./sending";
import { setupCommand } from "./setup-command";
import { setupLinkCommand } from "./setup-link-command";
import { signInLinkCommand } from "./sign-in-link-command";
import { storageQuotaCommand } from "./storage-quota-command";

type Command = (args: readonly string[]) => Parameters<typeof runCommand>[0];

const commands = new Map<string, Command>([
  ["setup", setupCommand],
  ["setup-link", setupLinkCommand],
  ["sign-in-link", signInLinkCommand],
  ["storage-quota", storageQuotaCommand],
  ["domain", domainCommand],
  ["sending", sendingCommand],
  ["dkim", dkimCommand],
]);

const [name, ...args] = process.argv.slice(2);
const command = commands.get(name ?? "");
if (command) {
  await runCommand(command(args));
} else {
  process.stderr.write(`Usage: haku <command>\nCommands: ${[...commands.keys()].join(", ")}\n`);
  process.exitCode = 1;
}

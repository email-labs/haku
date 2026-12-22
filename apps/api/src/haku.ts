#!/usr/bin/env bun
import { runCommand } from "./command";
import { dkimCommand } from "./dkim";
import { domainCommand } from "./domain";
import { sendingCommand } from "./sending";
import { storageQuotaCommand } from "./storage-quota-command";

type Command = (args: readonly string[]) => Parameters<typeof runCommand>[0];

const commands = new Map<string, Command>([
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

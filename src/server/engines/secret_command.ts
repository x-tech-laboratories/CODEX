// A plugin's API key: read from the file this computer's configuration names, else printed by the command its settings
// name, through X-App's secret command reader in CODEX's words.

// ── Imports ──────────────────────────────────────────────────────────────────

import { secret_command_reader, secret_from_command, type SecretCommandWords, type SecretReader } from "@x-tech-laboratories/x-app/server/config";

import { declared_plugin, read_declared_secret } from "../../shared/declared/current.ts";

// ── Keys ─────────────────────────────────────────────────────────────────────

export type { SecretReader };

export const key_words: SecretCommandWords = { what: "API key command", secret: "key" };

// Runs the API key command and refuses in words that call it that.
export const read_secret: SecretReader = secret_command_reader(key_words);

// A key file this computer's configuration names that could not be read.
export class DeclaredKeyFailure extends Error {}

// The key for a plugin: read from the file this computer's configuration names for it, else printed by its command.
export async function plugin_key(plugin_id: string, command_line: string, read: SecretReader = read_secret): Promise<string> {
  const key_file = declared_plugin(plugin_id)?.key_file;
  if (!key_file) return secret_from_command(command_line, read, key_words);
  const found = read_declared_secret(key_file);
  if ("problem" in found) throw new DeclaredKeyFailure(found.problem);
  return found.secret;
}

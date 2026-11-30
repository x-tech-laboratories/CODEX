// How History keeps the guidance held in settings: the plugins' and apps' guidance and the linking guidance, each a
// settings row by its key, so a change made at the page, by the assistant or by an approval can be restored. Context
// notes are kept with their contexts.

// ── Imports ──────────────────────────────────────────────────────────────────

import type { HistoryWatch } from "@x-tech-laboratories/x-app/history";
import type { SqlDatabase } from "@x-tech-laboratories/x-app/sql";

import { guidance_by_source, guidance_setting, linking_in, linking_setting } from "./model.ts";

// ── Kind ─────────────────────────────────────────────────────────────────────

type Row = Record<string, unknown>;
type Snapshot = Record<string, Row[]>;

const kept_keys: readonly string[] = [guidance_setting, linking_setting];

const names: Record<string, string> = { [guidance_setting]: "Guidance for apps and plugins", [linking_setting]: "Guidance on linking" };

function stored_value(snapshot: Snapshot): unknown {
  try {
    return JSON.parse(String(snapshot.settings?.[0]?.value ?? "null"));
  } catch {
    return null;
  }
}

export const guidance_history = {
  kind: "guidance",
  label: "Guidance",
  item_table: "settings",
  item_key: "key",
  // Only the guidance rows are noted; every other setting leaves no version.
  watches: [{ table: "settings", item_lookup: (row: "NEW" | "OLD") => `CASE WHEN ${row}.key IN (${kept_keys.map((key) => `'${key}'`).join(", ")}) THEN ${row}.key END` }] as HistoryWatch[],
  read: (database: SqlDatabase, key: string): Snapshot | null => {
    if (!kept_keys.includes(key)) return null;
    const row = database.prepare("SELECT * FROM settings WHERE key = ?").get(key) as Row | undefined;
    return row ? { settings: [{ ...row }] } : null;
  },
  apply: (database: SqlDatabase, key: string, snapshot: Snapshot): void => {
    if (!kept_keys.includes(key)) return;
    const value = snapshot.settings?.[0]?.value;
    if (typeof value === "string") database.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").run(key, value);
    else database.prepare("DELETE FROM settings WHERE key = ?").run(key);
  },
  name_of: (snapshot: Snapshot): string => names[String(snapshot.settings?.[0]?.key ?? "")] ?? "Guidance",
  summary: (snapshot: Snapshot): string => {
    const key = String(snapshot.settings?.[0]?.key ?? "");
    const value = stored_value(snapshot);
    if (key === linking_setting) return `${linking_in(value).length.toLocaleString("en")} characters`;
    const sources = Object.keys(guidance_by_source(value)).length;
    return `${sources} ${sources === 1 ? "source" : "sources"}`;
  },
};

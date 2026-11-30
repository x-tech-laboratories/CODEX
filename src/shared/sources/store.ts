// The items connections bring through the standard item calls: this device's cursors and change stamps for each, and the
// older item_sources setting, kept so the apps it held are read as connections until those are next written. The
// connections themselves, and their calls, are the mcp feature's.

// ── Imports ──────────────────────────────────────────────────────────────────

import { define_feature } from "../feature.ts";
import { migrations } from "./migrations/index.ts";
import { item_sources_setting } from "./model.ts";
import { hide_tokens, keep_tokens } from "./records.ts";

// ── Feature ──────────────────────────────────────────────────────────────────

export const sources_feature = define_feature({
  id: "sources",
  migrations: migrations.map((migration) => migration.statements),
  // The cursors are how far this device has read; the connections themselves are a synced setting.
  tables: [],
  methods: {},
  api: {},
  settings: { [item_sources_setting]: { default: [], user_only: true, hide: hide_tokens, keep: keep_tokens } },
});

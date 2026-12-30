// Settings every device shares, such as how often items are refreshed, kept as JSON values by key in the X-App
// settings store, each feature declaring its own keys with who may write them and how their secrets are hidden.

// ── Imports ──────────────────────────────────────────────────────────────────

import { hide_secrets, keep_secrets, type PluginRecords } from "@x-tech-laboratories/x-app/plugins";
import { settings_of, type SettingSpec } from "@x-tech-laboratories/x-app/settings";

import { plugins_setting } from "./collectors/collector.ts";
import { bundled_manifests } from "./collectors/manifests.ts";

// ── Settings ─────────────────────────────────────────────────────────────────

export { read_setting, settings_of, shown, write_setting, type SettingSpec, type Settings } from "@x-tech-laboratories/x-app/settings";

export const common_setting_defaults = {
  // How many minutes apart the daemon asks each collector what became of its items.
  refresh_minutes: 30,
};

function records_of(value: unknown): PluginRecords {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as PluginRecords) : {};
}

export const common_settings: Record<string, SettingSpec> = {
  ...settings_of(common_setting_defaults),
  // Every collector and engine plugin's on or off and settings, its keys hidden.
  [plugins_setting]: {
    user_only: true,
    hide: (value) => hide_secrets(bundled_manifests, records_of(value)),
    keep: (stored, incoming) => keep_secrets(bundled_manifests, records_of(stored), records_of(incoming)),
  },
};

// The switches a computer keeps for its own desktop app, beside the base app's.
export const desktop_settings = {
  notify_inbox: { default: true, label: "Notify about what waits in the Inbox", hint: "When a background job proposes changes, fails or stops at a limit while the window is not in front." },
  notify_missing: { default: true, label: "Notify about items gone from their apps", hint: "When a refresh finds items their apps no longer have." },
};

// ── Calls ────────────────────────────────────────────────────────────────────

// How get_settings and set_setting are described to other programs.
export const settings_descriptions = {
  get_settings:
    "Every setting by key, the ones never set at their defaults. refresh_minutes is how often the daemon asks each collector what became of its items, plugins holds each collector and engine plugin's on or off and settings, with its keys hidden, engine names the engine that answers the conversations, keep_thinking whether each reply keeps its model's thinking (on unless false), auto_open_pages whether the main view automatically opens the page CODEX is discussing or changing (on unless false), fold_at_percent and fold_to_percent how full a conversation's replayed history may get, as a percentage of the room its engine has for it, before its oldest turns are folded into its summary (70) and how far down a fold takes it (40), action_policy the level of each change the assistant could make, source_marks each collector plugin's marks for hosted engines and trust, hosted_log.keep_days how long the log of what hosted engines were sent is kept, history_days how many days of changes History keeps, and mcp_servers the connections, one per app, with their tokens hidden (item_sources, the apps read over REST before connections, is taken into mcp_servers when that is next written).",
  set_setting:
    "Sets one setting by key to any JSON value. The settings that keep the user in charge (action_policy, source_marks, engine, embedder, hosted_log.keep_days, plugins, mcp_servers and item_sources) can be changed only by the user at CODEX's own page; tokens and MCP clients are refused.",
};

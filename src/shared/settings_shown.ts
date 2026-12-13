// How Settings shows CODEX's general settings rows: each one's label, hint, control and default, drawn by X-App's SettingRows.

import { default_keep_days } from "./history/model.ts";
import { common_setting_defaults, shown, type SettingSpec } from "./settings.ts";

export const general_shown: Record<string, SettingSpec> = {
  refresh_minutes: { default: common_setting_defaults.refresh_minutes, ...shown("Refresh every", { kind: "number", min: 0, unit: "minutes" }, "0 refreshes only when you ask.") },
  history_days: { default: default_keep_days, ...shown("Keep changes for", { kind: "number", min: 1, unit: "days" }, "Older changes are pruned; each context always keeps its latest.") },
};

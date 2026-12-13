// How Settings shows the hosted engines' log's settings row: its label, hint, control and default, drawn by X-App's
// SettingRows.

import { shown, type SettingSpec } from "../settings.ts";

import { default_keep_days, keep_days_setting } from "./model.ts";

export const privacy_shown: Record<string, SettingSpec> = {
  [keep_days_setting]: { default: default_keep_days, ...shown("Keep the log for", { kind: "number", min: 1, unit: "days" }, "Older entries are let go as new ones are written.") },
};

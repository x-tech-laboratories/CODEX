// How Settings shows the mood's plain settings row: its label, hint, control and default, drawn by X-App's SettingRows.

import { shown, type SettingSpec } from "../settings.ts";

import { mood_defaults, mood_settings } from "./model.ts";

export const mood_shown: Record<string, SettingSpec> = {
  [mood_settings.enabled]: { default: mood_defaults[mood_settings.enabled], ...shown("Mood", { kind: "switch" }, "Off, the face stays neutral, showing only when the assistant is thinking.") },
};

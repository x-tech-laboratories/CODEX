// How Settings shows the mood's plain settings rows: its label, hint, control and default, drawn by X-App's SettingRows.

import { shown, type SettingSpec } from "../settings.ts";

import { mood_defaults, mood_settings } from "./model.ts";

export const mood_shown: Record<string, SettingSpec> = {
  [mood_settings.enabled]: { default: mood_defaults[mood_settings.enabled], ...shown("Mood", { kind: "switch" }, "Off, the face stays neutral, showing only when the assistant is thinking.") },
  [mood_settings.tone]: {
    default: mood_defaults[mood_settings.tone],
    ...shown("Mood colours the tone of replies", { kind: "switch" }, "On, the assistant is told its mood and why, to colour its tone only; never a fact, an assessment or what it may do.", { enabled_when: { key: mood_settings.enabled } }),
  },
};

// How Settings shows background work's plain settings rows: each one's label, hint, control and default, drawn by
// X-App's SettingRows.

import { shown, type SettingSpec } from "../settings.ts";

import { background_defaults, background_settings } from "./model.ts";

export const background_shown: Record<string, SettingSpec> = {
  [background_settings.daily_runs]: {
    default: background_defaults[background_settings.daily_runs],
    ...shown("Runs a day", { kind: "number", min: 0 }, "The assistant's jobs together, on every device."),
  },
  [background_settings.daily_tokens]: {
    default: background_defaults[background_settings.daily_tokens],
    ...shown("Tokens a day", { kind: "number", min: 0, step: 1000 }, "Read and written by the assistant's jobs' runs together."),
  },
  [background_settings.paused]: {
    default: background_defaults[background_settings.paused],
    ...shown("Pause background work", { kind: "switch" }, "Stops the maintenance jobs and the assistant's jobs at their next safe point, on every device, until you turn it off."),
  },
  [background_settings.tick_minutes]: {
    default: background_defaults[background_settings.tick_minutes],
    ...shown("Look for work every", { kind: "number", min: 5, max: 1440, unit: "minutes" }, "Each look asks every job whether anything changed, without calling a model or any app, and runs only those with work."),
  },
  [background_settings.hosted]: {
    default: background_defaults[background_settings.hosted],
    ...shown(
      "Background work may use a hosted engine",
      { kind: "switch" },
      "Off, background work uses only an engine on this computer or your own network, and research waits, saying why, when there is none. On, the per-source marks and the log of what hosted engines were sent still apply.",
    ),
  },
  [background_settings.enabled]: {
    default: background_defaults[background_settings.enabled],
    ...shown("The assistant's jobs", { kind: "switch" }, "Lets the jobs the assistant made with you run on their schedules with nobody present. Off, none of them runs."),
  },
};

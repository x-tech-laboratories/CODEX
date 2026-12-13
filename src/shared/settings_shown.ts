// How Settings shows CODEX's general settings rows: each one's label, hint, control and default, drawn by X-App's SettingRows.

import { default_keep_days } from "./history/model.ts";
import { common_setting_defaults, shown, type SettingSpec } from "./settings.ts";

export const general_shown: Record<string, SettingSpec> = {
  refresh_minutes: { default: common_setting_defaults.refresh_minutes, ...shown("Refresh every", { kind: "number", min: 0, unit: "minutes" }, "0 refreshes only when you ask.") },
  // Their choices are the engines and embedders running, which the page works out as it draws.
  engine: { default: "", ...shown("Answering", { kind: "select", choices: [{ value: "", label: "None" }] }, "The engine that writes the assistant's replies. Each engine's model, address and key command are set in its own row below.") },
  embedder: {
    default: "",
    ...shown(
      "Embedder",
      { kind: "select", choices: [{ value: "", label: "None: words only" }] },
      "Turns text into vectors so search also finds by meaning. Its vectors stay in the index on this device; changing it or its model embeds everything again.",
    ),
  },
  history_days: { default: default_keep_days, ...shown("Keep changes for", { kind: "number", min: 1, unit: "days" }, "Older changes are pruned; each context always keeps its latest.") },
};

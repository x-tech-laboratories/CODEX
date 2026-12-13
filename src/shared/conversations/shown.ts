// How Settings shows the conversations' settings rows under Engine: each one's label, hint, control and default, drawn
// by X-App's SettingRows.

import { shown, type SettingSpec } from "../settings.ts";

import { auto_open_pages_setting, conversation_setting_defaults, fold_at_setting, fold_to_setting, keep_thinking_setting } from "./model.ts";

export const conversations_shown: Record<string, SettingSpec> = {
  [keep_thinking_setting]: {
    default: conversation_setting_defaults[keep_thinking_setting],
    ...shown(
      "Keep thinking",
      { kind: "switch" },
      "Keeps a reasoning model's thinking with each reply, folded under Thinking where it happened, and syncs it with the conversation. It is never sent back to the model. Off, the thinking shows only while the reply is written.",
    ),
  },
  [auto_open_pages_setting]: {
    default: conversation_setting_defaults[auto_open_pages_setting],
    ...shown(
      "Auto-open pages",
      { kind: "switch" },
      "Automatically opens the relevant node, inbox, or page in the main view as the assistant answers, while keeping your conversation open in the side pane. Off, each reply still shows a clickable link to open the page.",
    ),
  },
  [fold_at_setting]: {
    default: conversation_setting_defaults[fold_at_setting],
    ...shown(
      "Summarise history at",
      { kind: "number", min: 10, max: 100, unit: "%" },
      "When the conversation a reply would send takes more than this share of the room the engine has for it, once its instructions, tools and a reply are counted, its oldest turns are folded into a summary the engine reads in their place, by the same engine. Between folds the conversation sent only grows at its end, so a model that keeps what it read before reads it again from its cache. The messages stay in the conversation, and the assistant can read them again. 100% folds only when nothing else fits.",
    ),
  },
  [fold_to_setting]: {
    default: conversation_setting_defaults[fold_to_setting],
    ...shown("Summarise down to", { kind: "number", min: 5, max: 95, unit: "%" }, "How much of that room the conversation takes after a fold, summary included; at least five points under the share above."),
  },
};

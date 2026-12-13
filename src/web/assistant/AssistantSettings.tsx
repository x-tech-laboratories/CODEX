// The assistant's settings: which engine answers, each engine's own settings, and how freely it may change things.

// ── Imports ──────────────────────────────────────────────────────────────────

import { Select } from "@x-tech-laboratories/x-app/web/react/controls";
import { SettingRow, type SettingsSection } from "@x-tech-laboratories/x-app/web/react/layout";
import { SettingRows, type LiveShow } from "@x-tech-laboratories/x-app/web/react/setting_rows";
import { Loaded } from "@x-tech-laboratories/x-app/web/react/states";

import { auto_open_pages_setting, fold_at_setting, fold_to_setting, keep_thinking_setting } from "../../shared/conversations/model.ts";
import { conversations_shown } from "../../shared/conversations/shown.ts";
import { general_shown } from "../../shared/settings_shown.ts";
import type { PolicyEntry, PolicyLevel } from "../../shared/policy/model.ts";
import { attempt, calls, set_setting, use_data } from "../api.ts";
import { use_declared } from "../declared/declared.tsx";
import { EngineRows } from "../plugins/plugins.tsx";
import { PluginToolLevels } from "../tools/ToolSettings.tsx";

// ── Engine ───────────────────────────────────────────────────────────────────

// The engine chosen here, else the one this computer's configuration starts with; either can be changed at any time.
function EngineChoice({ settings }: { settings: Record<string, unknown> }) {
  const engines = use_data((api) => api.get_assistant_status()).data?.engines ?? [];
  const declared = use_declared().engine;
  const derive = {
    engine: (now: Record<string, unknown>): LiveShow => {
      const stored = String(now.engine ?? "");
      const chosen = stored || (declared ?? "");
      const answering = engines.find((engine) => engine.id === chosen);
      const where = answering ? (answering.is_local ? " It is local: it is sent every source's items." : " It is hosted: it is sent only the items of sources marked “May be sent to a hosted engine” under Plugins.") : "";
      const starting = declared && !stored ? " This computer's configuration starts with it; choosing another here holds over it." : "";
      const choices = [{ value: "", label: "None" }, ...engines.map((engine) => ({ value: engine.id, label: engine.label }))];
      // A chosen engine that is not running stays listed, so the choice is not lost while its plugin is off.
      if (chosen && !answering) choices.push({ value: chosen, label: `${chosen} (not running)` });
      return { choices, default: declared ?? "", hint: `The engine that writes the assistant's replies. Each engine's model, address and key command are set in its own row below.${where}${starting}` };
    },
  };
  return <SettingRows specs={general_shown} keys={["engine"]} settings={stored_or_declared(settings, "engine")} set_setting={set_setting} derive={derive} />;
}

// The settings with a key left empty taken as unset, so the configuration's choice shows in its place.
function stored_or_declared(settings: Record<string, unknown>, key: string): Record<string, unknown> {
  if (settings[key] !== "") return settings;
  const { [key]: _empty, ...rest } = settings;
  return rest;
}

export function engine_section(settings: Record<string, unknown>, save_setting: (key: string, value: unknown) => Promise<void>): SettingsSection {
  return {
    id: "engine",
    heading: "Engine",
    hint: "The assistant answers with a model through an engine. Its key is read from a command each time it answers, and never stored.",
    content: (
      <>
        <EngineChoice settings={settings} />
        <SettingRows specs={conversations_shown} keys={[keep_thinking_setting, auto_open_pages_setting, fold_at_setting, fold_to_setting]} settings={settings} set_setting={save_setting} />
        <EngineRows />
      </>
    ),
  };
}

// ── Action policy ────────────────────────────────────────────────────────────

export const level_words: Record<PolicyLevel, string> = {
  restricted: "Never",
  proposal: "Ask me first",
  auto: "Allowed while I'm in the conversation",
  background: "Allowed, even in the background",
};

// The two levels that let the assistant change things without asking.
const riskier: Partial<Record<PolicyLevel, string>> = { auto: "warn", background: "bad" };

// A call's name in words, such as "Rename context" for rename_context, or "Add entry (note)" for add_entry:note.
export function call_words(method: string): string {
  const words = method.replace(/:(.+)$/, " ($1)").replaceAll("_", " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function PolicyRow({ entry }: { entry: PolicyEntry }) {
  const tone = riskier[entry.level];
  const label = call_words(entry.method);
  return (
    <SettingRow
      label={
        <span className="policy-label">
          {label}
          {entry.destructive && <span className="badge tone-none">deletes</span>}
          {tone && <span className={`badge tone-${tone}`}>{entry.level === "background" ? "most risky" : "risky"}</span>}
        </span>
      }
      hint={entry.description}
    >
      <Select
        label={label}
        bare
        options={(Object.keys(level_words) as PolicyLevel[]).map((level): [PolicyLevel, string] => [level, level_words[level]])}
        value={entry.level}
        on_change={(level) => void attempt(() => calls().set_action_level(entry.method, level))}
      />
    </SettingRow>
  );
}

function PolicyRows() {
  const policy = use_data((api) => api.get_action_policy());
  return (
    <>
      <Loaded resource={policy}>{(entries) => entries.map((entry) => <PolicyRow key={entry.method} entry={entry} />)}</Loaded>
      <PluginToolLevels />
    </>
  );
}

export const policy_section: SettingsSection = {
  id: "action-policy",
  heading: "Action policy",
  hint: "How freely the assistant may make each kind of change. Ask me first keeps the change in the conversation until you approve it. Once a reply has read text from another app, such as a search or an item's title, every change it asks for waits for you, whatever its level. Tools from plugins that change something are listed after CODEX's own; one that only reads runs at once.",
  content: <PolicyRows />,
};

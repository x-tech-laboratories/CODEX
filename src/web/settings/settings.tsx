// CODEX's settings in the base app's Settings: how often items refresh, history, the collector plugins, the search
// index, import and export, and the assistant's engine, action policy, mood, interests, background work and log.

// ── Imports ──────────────────────────────────────────────────────────────────

import { useRef, type ChangeEvent } from "react";

import type { PageSettingsProps } from "@x-tech-laboratories/x-app/app/web/settings_page";
import { read_picked, save_text } from "@x-tech-laboratories/x-app/web/files";
import { NumberField } from "@x-tech-laboratories/x-app/web/react/controls";
import { SettingRow, type SettingsCategory, type SettingsSection } from "@x-tech-laboratories/x-app/web/react/layout";
import { toast } from "@x-tech-laboratories/x-app/web/react/toasts";

import { attempt, calls } from "../api.ts";
import { engine_section, policy_section } from "../assistant/AssistantSettings.tsx";
import { interests_section } from "../interests/InterestSettings.tsx";
import { mood_section } from "../mood/MoodSettings.tsx";
import { assistant_jobs_section, background_section, maintenance_section } from "../jobs/BackgroundSettings.tsx";
import { CollectorRows } from "../plugins/plugins.tsx";
import { hosted_log_section } from "../privacy/PrivacySettings.tsx";
import { index_section } from "../search/IndexSettings.tsx";

// ── General ──────────────────────────────────────────────────────────────────

function general_section(settings: Record<string, unknown>, set_setting: (key: string, value: unknown) => Promise<void>): SettingsSection {
  return {
    id: "general",
    heading: "Refreshing",
    hint: "CODEX asks each collector what became of its items, so titles and states stay current and items gone from their apps are marked missing.",
    content: (
      <SettingRow label="Refresh every" hint="0 refreshes only when you ask.">
        <NumberField label="Refresh every" bare unit="minutes" min={0} value={Number(settings.refresh_minutes)} on_change={(minutes) => void set_setting("refresh_minutes", minutes ?? 30)} />
      </SettingRow>
    ),
  };
}

// ── History ──────────────────────────────────────────────────────────────────

function history_section(settings: Record<string, unknown>, set_setting: (key: string, value: unknown) => Promise<void>): SettingsSection {
  return {
    id: "history",
    heading: "History",
    hint: "Every change to a context, its name, its guidance and the items it holds, is kept, to look back on or restore under History.",
    content: (
      <SettingRow label="Keep changes for" hint="Older changes are pruned; each context always keeps its latest.">
        <NumberField label="Keep changes for" bare unit="days" min={1} value={Number(settings.history_days)} on_change={(days) => void set_setting("history_days", days ?? 180)} />
      </SettingRow>
    ),
  };
}

// ── Collectors ───────────────────────────────────────────────────────────────

const collectors_section: SettingsSection = {
  id: "plugins",
  heading: "Plugins",
  hint: "Collectors bring items from other apps. Each keeps only a pointer and what it last saw; the item stays in its own app. Each also says whether its items may be sent to a hosted engine, and whether they are trusted. Tool plugins, such as Web, give the assistant tools beside CODEX's own, each turned on or off on its own.",
  content: <CollectorRows />,
};

// ── Import and export ────────────────────────────────────────────────────────

// The settings an imported file may set; anything else in it is ignored.

function TransferRows() {
  const contexts_picker = useRef<HTMLInputElement>(null);
  const settings_picker = useRef<HTMLInputElement>(null);
  const stamp = () => new Date().toISOString().slice(0, 10);

  const import_contexts = async (event: ChangeEvent<HTMLInputElement>) => {
    const text = await read_picked(event);
    if (text === null) return;
    const done = await attempt(() => calls().import_contexts(text));
    if (done) toast(`Imported ${done.contexts} contexts and ${done.items} items.`, { tone: "good" });
  };
  const import_settings = async (event: ChangeEvent<HTMLInputElement>) => {
    const text = await read_picked(event);
    if (text === null) return;
    const done = await attempt(() => calls().import_settings(text));
    if (done) toast(`Imported settings: ${done.changed} changed.`, { tone: "good" });
  };
  const save_contexts = () => attempt(async () => save_text(`codex-contexts-${stamp()}.json`, JSON.stringify(await calls().export_contexts(), null, 2)));
  const save_settings = () =>
    attempt(async () => save_text(`codex-settings-${stamp()}.json`, JSON.stringify(await calls().export_settings(), null, 2)));

  return (
    <>
      <SettingRow label="Contexts" hint="Every context, the items it holds and the notes on them, as one JSON file.">
        <button type="button" onClick={() => void save_contexts()}>Export</button>
        <button type="button" onClick={() => contexts_picker.current?.click()}>Import</button>
        <input ref={contexts_picker} type="file" accept=".json,application/json" hidden onChange={(event) => void import_contexts(event)} />
      </SettingRow>
      <SettingRow label="Settings" hint="Every setting as one JSON file, with the plugins' keys and the apps' tokens left out.">
        <button type="button" onClick={() => void save_settings()}>Export</button>
        <button type="button" onClick={() => settings_picker.current?.click()}>Import</button>
        <input ref={settings_picker} type="file" accept=".json,application/json" hidden onChange={(event) => void import_settings(event)} />
      </SettingRow>
    </>
  );
}

const transfer_section: SettingsSection = { id: "transfer", heading: "Import and export", content: <TransferRows /> };

// ── Settings ─────────────────────────────────────────────────────────────────

// CODEX's sections under General in the base app's Settings, beside the Desktop app, MCP server, Sync and Backups
// sections the base shows for this device.
export function general_settings({ settings, set_setting }: PageSettingsProps): SettingsSection[] {
  return [general_section(settings, set_setting), history_section(settings, set_setting), collectors_section, index_section(settings), transfer_section];
}

// The assistant's own category after General.
export function settings_categories({ settings, set_setting }: PageSettingsProps): SettingsCategory[] {
  return [{ heading: "Assistant", sections: [engine_section(settings), policy_section, mood_section(settings), interests_section(settings), background_section, maintenance_section, assistant_jobs_section, hosted_log_section(settings, set_setting)] }];
}

// The store's side of the plugins: an X-App plugin host whose plugins provide collectors, engines, embedders and tools, with every plugin's on or off
// and settings kept in the synced settings. The server and the desktop daemon hand over their plugins once at start,
// since a collector such as Files needs Node and so cannot live in this folder.

// ── Imports ──────────────────────────────────────────────────────────────────

import { create_plugin_host, type Plugin, type PluginHost, type PluginRecords, type PluginStorage } from "@x-tech-laboratories/x-app/plugins";
import type { SqlDatabase } from "@x-tech-laboratories/x-app/sql";

import { with_declared, without_declared, declarations } from "../declared/current.ts";
import { chosen_models } from "../engines/choices.ts";
import { with_renamed_settings } from "../engines/manifests.ts";
import type { Embedder } from "../embedders/embedder.ts";
import type { Engine } from "../engines/engine.ts";
import { host as current_host } from "../host.ts";
import { read_setting, write_setting } from "../settings.ts";
import type { ToolPlugin } from "../tools/tool.ts";
import { app_info, plugins_setting, type Collector } from "./collector.ts";

// ── Api ──────────────────────────────────────────────────────────────────────

// A plugin provides collectors, which bring items from other apps, engines, which answer the conversations,
// embedders, which turn text into vectors for the search index, or tools, which an engine may use beside CODEX's calls.
export interface ContextPluginApi {
  providers: { collector: Collector; engine: Engine; embedder: Embedder; tools: ToolPlugin };
}

export type ContextPlugin = Plugin<ContextPluginApi>;

// ── Storage ──────────────────────────────────────────────────────────────────

// The stored plugins, each one's settings with a value kept under a renamed setting's old key read under its new one,
// so the next write keeps it there.
export function plugin_records(database: SqlDatabase): PluginRecords {
  const saved = read_setting(database, plugins_setting);
  if (!saved || typeof saved !== "object" || Array.isArray(saved)) return {};
  return Object.fromEntries(Object.entries(saved as PluginRecords).map(([id, record]) => [id, record?.settings ? { ...record, settings: with_renamed_settings(record.settings) } : record]));
}

// The declared plugins are laid over what is stored as it is read, with the models chosen for them on this device, and
// put back as stored before anything is written.
function settings_storage(database: SqlDatabase): PluginStorage {
  return {
    read: () => with_declared(plugin_records(database), declarations(), chosen_models(database)),
    write: (records) => write_setting(database, plugins_setting, without_declared(records, plugin_records(database))),
  };
}

// ── Host ─────────────────────────────────────────────────────────────────────

// The plugins that answer from the database the host is opened on, such as the conversations' own collector, which
// the store names once it has every feature, so this folder need not import the features above it.
type StorePlugin = (database: SqlDatabase) => ContextPlugin;

const store_plugins: StorePlugin[] = [];

export function add_store_plugins(...plugins: StorePlugin[]): void {
  for (const plugin of plugins) if (!store_plugins.includes(plugin)) store_plugins.push(plugin);
}

// Made afresh for each use, so a plugin turned on or off on any device, or given a new key, holds at once. The apps
// read through the item calls, the MCP servers' tools and the conversations', blueprints' and findings' own collectors come last, answering from this database.
export async function open_plugin_host(database: SqlDatabase): Promise<PluginHost<ContextPluginApi>> {
  const host = create_plugin_host<ContextPluginApi>({ app: app_info, storage: settings_storage(database), on_error: (plugin_id, error) => console.warn(`plugin ${plugin_id}:`, error) });
  for (const plugin of current_host().plugins) await host.add(plugin);
  for (const plugin of store_plugins) await host.add(plugin(database));
  await host.start();
  return host;
}

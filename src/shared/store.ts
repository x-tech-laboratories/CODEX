// The one database every CODEX device keeps: every feature's tables brought up to date, sync set to stamp every
// change, and every feature's calls in one table the page reaches through whichever host it runs on.

// ── Imports ──────────────────────────────────────────────────────────────────

import { define_app, type AppMethodsOf } from "@x-tech-laboratories/x-app/app/define";
import type { SqlDatabase } from "@x-tech-laboratories/x-app/sql";

import manifest from "../../package.json" with { type: "json" };
import { blueprints_feature } from "./blueprints/store.ts";
import { add_store_plugins } from "./collectors/host.ts";
import { conversations_plugin } from "./conversations/collector.ts";
import { mcp_plugin } from "./mcp/plugin.ts";
import { item_sources_plugin } from "./sources/collector.ts";
import { contexts_feature } from "./contexts/store.ts";
import { containers_feature } from "./containers/store.ts";
import { declared_feature } from "./declared/store.ts";
import { engines_feature } from "./engines/store.ts";
import { entries_feature } from "./entries/store.ts";
import type { AssistantHost } from "./conversations/host.ts";
import { assistant_host } from "./host.ts";
import { use_host } from "./host.ts";
import { conversations_feature } from "./conversations/store.ts";
import { graph_feature } from "./graph/store.ts";
import { guidance_feature } from "./guidance/store.ts";
import { default_keep_days, history_feature, record_history } from "./history/store.ts";
import { inbox_feature } from "./inbox/store.ts";
import { interests_feature } from "./interests/store.ts";
import { items_feature } from "./items/store.ts";
import { jobs_feature } from "./jobs/store.ts";
import { maintenance_feature } from "./maintenance/store.ts";
import { mood_feature } from "./mood/store.ts";
import { page_only_refusal } from "./page_api.ts";
import { policy_feature } from "./policy/store.ts";
import { privacy_feature } from "./privacy/store.ts";
import { prompts } from "./prompts/prompts.ts";
import { search_feature } from "./search/store.ts";
import { common_settings, settings_descriptions } from "./settings.ts";
import { sources_feature } from "./sources/store.ts";
import { tags_feature } from "./tags/store.ts";
import { tools_feature } from "./tools/store.ts";
import { mcp_feature } from "./mcp/store.ts";
import { link_scheme } from "./links.ts";

// ── App ──────────────────────────────────────────────────────────────────────

// CODEX on X-App's base app, which runs it on the server, in the desktop daemon and in the page from this one object.
export const app = define_app({
  id: "codex",
  name: "CODEX",
  env_prefix: "CODEX",
  version: manifest.version,
  summary: "Serves CODEX as a web app and syncs its devices.",
  // A device on a CODEX from before sync compared layouts would send entries' type and flat attributes this layout
  // drops, so it is refused until updated.
  require_peer_schema: true,
  // Every call its own MCP tool, as before X-App listed them behind search_tools by default.
  mcp_listing: "all",
  // What an AI client reads first about CODEX, wherever the MCP endpoint runs.
  instructions: prompts.mcp.instructions.join(" "),
  data_name: "contexts",
  database_file: "codex.db",
  backup_prefix: "codex",
  ports: { server: 7770, peer: 7771 },
  server_example: "https://codex.example.org",
  token_prefix: "cx",
  history_days: default_keep_days,
  link_scheme,
  page_only_refusal,
  local_mcp: { default_port: 3922 },
  desktop_settings: {
    notify_inbox: { default: true, label: "Notify about what waits in the Inbox", hint: "When a background job proposes changes, fails or stops at a limit while the window is not in front." },
    notify_missing: { default: true, label: "Notify about items gone from their apps", hint: "When a refresh finds items their apps no longer have." },
  },
  settings: common_settings,
  settings_descriptions,
  setting_key_example: "refresh_minutes",
  features: [contexts_feature, containers_feature, entries_feature, tags_feature, history_feature, conversations_feature, policy_feature, privacy_feature, search_feature, graph_feature, items_feature, sources_feature, blueprints_feature, jobs_feature, maintenance_feature, inbox_feature, tools_feature, mcp_feature, mood_feature, interests_feature, declared_feature, guidance_feature, engines_feature],
});

// The apps read through the item calls, the MCP servers' tools and the conversations' own collector, last in every
// plugin host, answering from its database.
add_store_plugins(item_sources_plugin, mcp_plugin, conversations_plugin);

// ── Store ────────────────────────────────────────────────────────────────────

// Every call the page can make, as it makes them, without the database.
export type ContextMethods = AppMethodsOf<typeof app>;

const method_names = app.method_names as (keyof ContextMethods & string)[];

// The calls run on the database given, as the caller given; after each write the features catch up, the history records
// what it touched and on_change tells the other pages and devices.
export const bind_methods = app.bind_methods;

// ── The assistant ────────────────────────────────────────────────────────────

// Lets runs start where this store runs, changing data through the same calls the page makes and streaming to its pages.
export function start_assistant(options: Omit<AssistantHost, "call">): void {
  use_host({
    assistant: {
      ...options,
      call: async (method, args, caller = "page") => {
        if (!(method_names as string[]).includes(method)) throw new Error(`There is no call ${method}.`);
        const bound = bind_methods(options.database, options.announce, caller) as unknown as Record<string, (...args: unknown[]) => unknown>;
        return bound[method]!(...args);
      },
    },
  });
}

// After the index's own work changed the store, such as links a rule made: History records it and open pages hear of it.
export function after_index_change(database: SqlDatabase): void {
  record_history(database);
  try {
    assistant_host().announce();
  } catch {
    // No assistant host here, so no page to tell.
  }
}

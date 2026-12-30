// Every feature of CODEX's store, whose tables and calls make the one database and the one call table each device keeps,
// and the assistant beside them.

// ── Imports ──────────────────────────────────────────────────────────────────

import type { AppMethods } from "@x-tech-laboratories/x-app/app/define";
import type { SqlDatabase } from "@x-tech-laboratories/x-app/sql";

import { blueprints_feature } from "./blueprints/store.ts";
import type { Caller } from "./caller.ts";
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
import { assistant_host, use_host } from "./host.ts";
import { conversations_feature } from "./conversations/store.ts";
import { graph_feature } from "./graph/store.ts";
import { guidance_feature } from "./guidance/store.ts";
import { history_feature, record_history } from "./history/store.ts";
import { inbox_feature } from "./inbox/store.ts";
import { interests_feature } from "./interests/store.ts";
import { items_feature } from "./items/store.ts";
import { jobs_feature } from "./jobs/store.ts";
import { maintenance_feature } from "./maintenance/store.ts";
import { mood_feature } from "./mood/store.ts";
import { policy_feature } from "./policy/store.ts";
import { privacy_feature } from "./privacy/store.ts";
import { search_feature } from "./search/store.ts";
import { sources_feature } from "./sources/store.ts";
import { tags_feature } from "./tags/store.ts";
import { tools_feature } from "./tools/store.ts";
import { mcp_feature } from "./mcp/store.ts";

// ── Features ─────────────────────────────────────────────────────────────────

export const features = [contexts_feature, containers_feature, entries_feature, tags_feature, history_feature, conversations_feature, policy_feature, privacy_feature, search_feature, graph_feature, items_feature, sources_feature, blueprints_feature, jobs_feature, maintenance_feature, inbox_feature, tools_feature, mcp_feature, mood_feature, interests_feature, declared_feature, guidance_feature, engines_feature] as const;

// Every call the page can make, as it makes them, without the database.
export type ContextMethods = AppMethods<typeof features>;

// The apps read through the item calls, the MCP servers' tools and the conversations' own collector, last in every
// plugin host, answering from its database.
add_store_plugins(item_sources_plugin, mcp_plugin, conversations_plugin);

// ── The assistant ────────────────────────────────────────────────────────────

// The app's calls made as the caller given, as X-App hands them to a daemon's service.
export type CallsAs = (caller: Caller) => { commands: object };

// Lets runs start where this store runs, changing data through the same calls the page makes and streaming to its pages.
export function start_assistant({ calls_as, ...host }: Omit<AssistantHost, "call"> & { calls_as: CallsAs }): void {
  use_host({
    assistant: {
      ...host,
      call: async (method, args, caller = "page") => {
        const commands = calls_as(caller).commands as Record<string, (...args: unknown[]) => unknown>;
        if (!Object.hasOwn(commands, method)) throw new Error(`There is no call ${method}.`);
        return commands[method]!(...args);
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

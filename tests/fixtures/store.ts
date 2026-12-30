// CODEX's app as its hosts build it, and what the tests reach on it: opening a store, its calls, sync, settings and the page-only marks.

import { build_app } from "@x-tech-laboratories/x-app/app/manifest_app";
import { use_caller_scope } from "@x-tech-laboratories/x-app/caller";
import { node_caller_scope } from "@x-tech-laboratories/x-app/node_caller_scope";
import type { SqlDatabase } from "@x-tech-laboratories/x-app/sql";

import manifest from "../../src/app.tsx";
import package_json from "../../package.json" with { type: "json" };
import type { Caller } from "../../src/shared/caller.ts";
import type { AssistantHost } from "../../src/shared/conversations/host.ts";
import { start_assistant as start_with_calls, type ContextMethods } from "../../src/shared/store.ts";

// As on the server and in the daemon, a call's caller holds across its awaits.
use_caller_scope(node_caller_scope());

export { after_index_change, type ContextMethods } from "../../src/shared/store.ts";

export const app = build_app(manifest, { version: package_json.version, migrations: [] });

export const { features, settings_store, sync_engine, needs_upgrade, open_store, is_read_only, page_only, setting_defaults } = app;

export const method_names = app.method_names;

export const context_api = app.api_spec;

// The calls with CODEX's own types, which an app built from a manifest does not carry.
export const bind_methods = app.bind_methods as unknown as (database: () => SqlDatabase, on_change: () => void, caller?: Caller) => ContextMethods;

// Starts the assistant on the calls of the database given, as X-App hands them to CODEX's service.
export function start_assistant(host: Omit<AssistantHost, "call">): void {
  start_with_calls({ ...host, calls_as: (caller) => ({ commands: bind_methods(host.database, host.announce, caller) }) });
}

// The calls only the user at the page may make, as their features mark them.
export const page_only_methods: ReadonlySet<string> = new Set(Object.entries(context_api).filter(([, spec]) => (spec as { page_only?: boolean }).page_only).map(([method]) => method));

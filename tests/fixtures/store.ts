// What the tests reach on CODEX's app beyond the calls the source makes: opening a store, sync, settings and the page-only marks.

import { use_caller_scope } from "@x-tech-laboratories/x-app/caller";
import { node_caller_scope } from "@x-tech-laboratories/x-app/node_caller_scope";

import { app } from "../../src/shared/store.ts";

// As on the server and in the daemon, a call's caller holds across its awaits.
use_caller_scope(node_caller_scope());

export { after_index_change, bind_methods, start_assistant, type ContextMethods } from "../../src/shared/store.ts";

export const { features, settings_store, sync_engine, needs_upgrade, open_store, is_read_only, page_only, setting_defaults } = app;

export const method_names = app.method_names;

export const context_api = app.api_spec;

// The calls only the user at the page may make, as their features mark them.
export const page_only_methods: ReadonlySet<string> = new Set(Object.entries(context_api).filter(([, spec]) => (spec as { page_only?: boolean }).page_only).map(([method]) => method));

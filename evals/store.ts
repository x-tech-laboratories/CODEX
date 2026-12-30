// CODEX's store for the evals, built from its features without its pages, so plain node can run it.

import { build_app } from "@x-tech-laboratories/x-app/app/manifest_app";
import type { SqlDatabase } from "@x-tech-laboratories/x-app/sql";

import type { Caller } from "../src/shared/caller.ts";
import type { AssistantHost } from "../src/shared/conversations/host.ts";
import { common_settings } from "../src/shared/settings.ts";
import { features, start_assistant as start_with_calls, type ContextMethods } from "../src/shared/store.ts";

export const app = build_app(
  {
    id: "codex",
    name: "CODEX",
    description: "CODEX's store for the evals",
    summary: "",
    instructions: "",
    data_name: "contexts",
    ports: { server: 7770, sync: 27771 },
    server_example: "",
    require_peer_schema: true,
    settings: common_settings,
    features,
    pages: {},
  },
  { version: "0.0.0", migrations: [] },
);

export const bind_methods = app.bind_methods as unknown as (database: () => SqlDatabase, on_change: () => void, caller?: Caller) => ContextMethods;

export function start_assistant(host: Omit<AssistantHost, "call">): void {
  start_with_calls({ ...host, calls_as: (caller) => ({ commands: bind_methods(host.database, host.announce, caller) }) });
}

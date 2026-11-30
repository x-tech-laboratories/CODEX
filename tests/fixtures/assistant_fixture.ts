// A store with the assistant started on a throwaway database and a scripted engine, for the conversation and policy tests.

import { DatabaseSync } from "node:sqlite";

import { define_plugin } from "@x-tech-laboratories/x-app/plugins";

import { network_plugins } from "../../src/shared/collectors/bundled.ts";
import { type ContextPlugin, type ContextPluginApi } from "../../src/shared/collectors/host.ts";
import type { ConversationEvent } from "../../src/shared/conversations/model.ts";
import type { EngineEvent, EngineRequest } from "../../src/shared/engines/engine.ts";
import { bind_methods, open_store, start_assistant, type ContextMethods } from "./store.ts";
import { use_host } from "../../src/shared/host.ts";

// What the scripted engine does with each request: yields events, calling tools as it likes.
export type Script = (request: EngineRequest, signal: AbortSignal) => AsyncGenerator<EngineEvent>;

export interface Fixture {
  database: DatabaseSync;
  calls: ContextMethods;
  events: ConversationEvent[];
  requests: EngineRequest[];
  announced: () => number;
  set_script: (script: Script) => void;
  // Makes the fake engine hosted or local from the next reply on.
  set_hosted: (hosted: boolean) => void;
}

// A scripted engine plugin, provided as "fake", answering with whatever the test's script yields.
// The engine is local unless asked to be hosted, so only the privacy tests see items withheld.
export function start_fixture(options: { choose_engine?: boolean; hosted?: boolean; concurrent_calls?: number; context_tokens?: number; plan_first?: boolean | "default"; plugins?: ContextPlugin[]; on_event?: (event: ConversationEvent) => void; on_announce?: () => void } = {}): Fixture {
  const database = new DatabaseSync(":memory:");
  open_store(database);
  const events: ConversationEvent[] = [];
  const requests: EngineRequest[] = [];
  let announcements = 0;
  let hosted = options.hosted === true;
  let script: Script = async function* () {
    yield { type: "done", text: "Hello." };
  };
  const fake = define_plugin<ContextPluginApi>({
    id: "tests.fake-engine",
    name: "Fake engine",
    version: "1.0.0",
    start: (context) =>
      context.provide("engine", "fake", {
        label: "Fake",
        model: () => "fake-model",
        is_local: () => !hosted,
        ...(options.concurrent_calls ? { concurrent_calls: () => options.concurrent_calls! } : {}),
        ...(options.context_tokens ? { context_tokens: () => options.context_tokens! } : {}),
        run: (request, signal) => {
          requests.push(request);
          return script(request, signal);
        },
      }),
  });
  use_host({ plugins: [...network_plugins, fake, ...(options.plugins ?? [])] });
  const announce = () => {
    announcements += 1;
    options.on_announce?.();
  };
  start_assistant({ database: () => database, announce, emit: (event) => (events.push(event), options.on_event?.(event)) });
  const calls = bind_methods(() => database, announce);
  if (options.choose_engine !== false) calls.set_setting("engine", "fake");
  // The conversation tests drive the engine's own loop unless they ask for planning or the store's default.
  if (options.plan_first !== "default") calls.set_setting("plan_first", options.plan_first ?? false);
  return { database, calls, events, requests, announced: () => announcements, set_script: (next) => (script = next), set_hosted: (next) => (hosted = next) };
}

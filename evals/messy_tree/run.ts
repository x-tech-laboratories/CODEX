// Scores one tidy-up of the messy tree by a model behind an OpenAI-compatible endpoint: builds the tree in a throwaway
// database through the store's own calls, asks the assistant to tidy it, answers "yes" while changes wait for approval
// and "carry on" while its working memory has tasks open, then prints the score, the calls and the tokens. Not part of CI,
// never a gate; the tests never call a model.
//
// node evals/messy_tree/run.ts --endpoint http://127.0.0.1:8080/v1 --model qwen3.5-4b --window 12288
// Options: --request "<text>", --turns 4, --plan-first on|off, --auto (every change made at once rather than proposed),
// --api-key-env NAME (the key is read from that environment variable, never printed), --database <path> (kept after).

// ── Imports ──────────────────────────────────────────────────────────────────

import { rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { parseArgs } from "node:util";

import { use_caller_scope } from "@x-tech-laboratories/x-app/caller";
import { node_caller_scope } from "@x-tech-laboratories/x-app/node_caller_scope";
import { define_plugin } from "@x-tech-laboratories/x-app/plugins";

import { OpenAiModel } from "../../src/server/engines/openai.ts";
import { network_plugins } from "../../src/shared/collectors/bundled.ts";
import type { ContextPluginApi } from "../../src/shared/collectors/host.ts";
import { wait_for_runs } from "../../src/shared/conversations/run.ts";
import type { ToolCallRecord } from "../../src/shared/conversations/model.ts";
import { is_open } from "../../src/shared/conversations/working_memory.ts";
import { direct_defaults, run_direct } from "../../src/shared/engines/direct.ts";
import { use_host } from "../../src/shared/host.ts";
import { leveled_calls } from "../../src/shared/policy/policy.ts";
import { app, bind_methods, start_assistant } from "../../src/shared/store.ts";
import { score_lines, score_tree } from "./score.ts";
import { build_messy_tree } from "./tree.ts";

// ── Options ──────────────────────────────────────────────────────────────────

const { values: options } = parseArgs({
  options: {
    endpoint: { type: "string", default: "http://127.0.0.1:8080/v1" },
    model: { type: "string", default: "" },
    window: { type: "string", default: "12288" },
    request: { type: "string", default: "my tree is a bit messy. organize it" },
    turns: { type: "string", default: "4" },
    "plan-first": { type: "string", default: "on" },
    auto: { type: "boolean", default: false },
    "api-key-env": { type: "string", default: "" },
    database: { type: "string", default: "" },
  },
});

// ── The store ────────────────────────────────────────────────────────────────

use_caller_scope(node_caller_scope());
const path = options.database || join(tmpdir(), `codex-messy-tree-${process.pid}.db`);
for (const suffix of ["", "-wal", "-shm"]) rmSync(`${path}${suffix}`, { force: true });
const database = new DatabaseSync(path);
app.open_store(database);
const calls = bind_methods(() => database, () => undefined);

// The key, when one is needed, is read here and handed to the client alone.
const api_key = options["api-key-env"] ? (process.env[options["api-key-env"]] ?? "") : "";
const window_size = Number(options.window) || direct_defaults.window_size;
const engine = define_plugin<ContextPluginApi>({
  id: "evals.messy-tree",
  name: "Eval engine",
  version: "1.0.0",
  start: (context) =>
    context.provide("engine", "eval", {
      label: "Eval",
      model: () => options.model,
      is_local: () => true,
      window_tokens: () => window_size,
      run: (request, signal) => run_direct(new OpenAiModel({ endpoint: options.endpoint, model: options.model, api_key }), request, signal, { ...direct_defaults, window_size, tool_set: "auto", specialists: "auto" }),
    }),
});
use_host({ plugins: [...network_plugins, engine] });
start_assistant({ database: () => database, announce: () => undefined, emit: () => undefined });
calls.set_setting("engine", "eval");
calls.set_setting("plan_first", options["plan-first"] !== "off");
if (options.auto) for (const key of leveled_calls()) calls.set_action_level(key, "auto");

// ── The run ──────────────────────────────────────────────────────────────────

const built = build_messy_tree(calls);
const before = score_tree(calls, built);
console.log(`Built ${[...built.ids.values()].flat().length} nodes and ${built.items} items.\nBefore:\n  ${score_lines(before).join("\n  ")}\n`);

const counted = (records: ToolCallRecord[]): number => records.reduce((sum, call) => sum + 1 + counted(call.calls ?? []), 0);
let conversation_id: string | null = null;
let message = options.request;
for (let turn = 0; turn < (Number(options.turns) || 1); turn += 1) {
  console.log(`> ${message}`);
  ({ conversation_id } = await calls.send_message(null, message, conversation_id));
  await wait_for_runs();
  const conversation = calls.get_conversation(conversation_id!);
  const reply = conversation.messages.filter((each) => each.role === "assistant").at(-1);
  console.log(`< ${(reply?.error || reply?.text || "").slice(0, 600)}\n`);
  const waiting = conversation.proposals.some((each) => each.status === "waiting");
  if (waiting) message = "yes";
  else if (conversation.working_memory.tasks.some(is_open)) message = "carry on";
  else break;
}

// ── The score ────────────────────────────────────────────────────────────────

const after = score_tree(calls, built);
const replies = conversation_id ? calls.get_conversation(conversation_id).messages.filter((each) => each.role === "assistant") : [];
const input = replies.reduce((sum, each) => sum + each.input_tokens, 0);
const output = replies.reduce((sum, each) => sum + each.output_tokens, 0);
console.log(`After:\n  ${score_lines(after).join("\n  ")}`);
console.log(`  Calls: ${replies.reduce((sum, each) => sum + counted(each.tool_calls), 0)} in ${replies.length} replies`);
console.log(`  Tokens: ${input.toLocaleString("en")} read, ${output.toLocaleString("en")} written`);
if (after.wrong.length > 0) console.log(`\nStill in the wrong place:\n${after.wrong.map((each) => `  ${each.title}: ${each.paths.join("; ") || "nowhere"}`).join("\n")}`);
use_host({ assistant: null });
database.close();
if (!options.database) for (const suffix of ["", "-wal", "-shm"]) rmSync(`${path}${suffix}`, { force: true });

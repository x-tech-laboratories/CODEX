// Runs CODEX's eval bench against any Engine (a live local endpoint or an in-process scripted test engine), isolating
// every scenario in its own throwaway SQLite store and scoring deterministically.

// ── Imports ──────────────────────────────────────────────────────────────────

import { DatabaseSync } from "node:sqlite";

import { use_caller_scope } from "@x-tech-laboratories/x-app/caller";
import { node_caller_scope } from "@x-tech-laboratories/x-app/node_caller_scope";
import { define_plugin } from "@x-tech-laboratories/x-app/plugins";

import { network_plugins } from "../../src/shared/collectors/bundled.ts";
import type { ContextPluginApi } from "../../src/shared/collectors/host.ts";
import type { ToolCallRecord } from "../../src/shared/conversations/model.ts";
import { wait_for_runs } from "../../src/shared/conversations/run.ts";
import { is_open } from "../../src/shared/conversations/working_memory.ts";
import type { Engine } from "../../src/shared/engines/engine.ts";
import { use_host } from "../../src/shared/host.ts";
import { leveled_calls } from "../../src/shared/policy/policy.ts";
import { app, bind_methods, start_assistant } from "../../src/shared/store.ts";
import { create_mock_plugins, empty_mock_apps, mock_plugin_keys, mock_tool_names } from "./mock_plugins.ts";
import { build_report, score_checks, type BenchConfig, type BenchReport, type TaskResult } from "./model.ts";
import { bench_scenarios, type Scenario } from "./scenarios.ts";

// ── Helpers ──────────────────────────────────────────────────────────────────

function flatten_calls(records: ToolCallRecord[]): ToolCallRecord[] {
  const flat: ToolCallRecord[] = [];
  for (const call of records) {
    flat.push(call);
    if (call.calls && call.calls.length > 0) flat.push(...flatten_calls(call.calls));
  }
  return flat;
}

function is_mutating_outcome(call: ToolCallRecord): boolean {
  return Boolean(call.applied_by) || call.outcome === "proposed";
}

// ── Running ──────────────────────────────────────────────────────────────────

export interface RunBenchOptions {
  config: BenchConfig;
  scenarios?: Scenario[];
  // Builds an Engine for one scenario run so scripted engines can inspect scenario id or reset per-task state.
  make_engine: (scenario: Scenario) => Engine;
  on_result?: (result: TaskResult, index: number, total: number) => void;
}

export async function run_scenario(scenario: Scenario, config: BenchConfig, engine: Engine): Promise<TaskResult> {
  use_caller_scope(node_caller_scope());
  const database = new DatabaseSync(":memory:");
  app.open_store(database);
  const calls = bind_methods(() => database, () => undefined);
  const apps = empty_mock_apps();

  const engine_plugin = define_plugin<ContextPluginApi>({
    id: "evals.bench-engine",
    name: "Bench engine",
    version: "1.0.0",
    start: (context) => context.provide("engine", "bench", engine),
  });

  use_host({ plugins: [...network_plugins, ...create_mock_plugins(apps), engine_plugin] });
  start_assistant({ database: () => database, announce: () => undefined, emit: () => undefined });

  const started_at = Date.now();
  try {
    calls.set_setting("engine", "bench");
    calls.set_setting("plan_first", config.plan_first);
    if (config.harness) calls.set_setting("harness_mode", config.harness);

    // Mark mock plugins and bundled fixture sources trusted when running in auto mode so recall doesn't force proposals.
    const use_auto = config.auto && !scenario.force_proposal;
    for (const key of Object.values(mock_plugin_keys)) calls.set_tool_plugin_mark(key, "trusted", true);
    if (use_auto) {
      for (const source of ["codex.email", "codex.x-tasks", "codex.trilium", "codex.links"]) calls.set_source_mark(source, "trusted", true);
      for (const key of leveled_calls()) calls.set_action_level(key, "auto");
      await calls.set_plugin_tool_level(mock_tool_names.add_task, "auto");
      await calls.set_plugin_tool_level(mock_tool_names.complete_task, "auto");
    }

    const { context_id = null, state } = scenario.setup(calls, apps);
    const turn_limit = Math.min(config.max_turns, scenario.max_turns ?? config.max_turns);

    let conversation_id: string | null = null;
    let next_message = scenario.request;
    let turns = 0;

    for (let turn = 0; turn < turn_limit; turn += 1) {
      turns += 1;
      ({ conversation_id } = await calls.send_message(context_id, next_message, conversation_id));
      await wait_for_runs();
      const conversation = calls.get_conversation(conversation_id);
      const waiting = conversation.proposals.some((each) => each.status === "waiting");
      if (waiting) next_message = "yes";
      else if (conversation.working_memory.tasks.some(is_open)) next_message = "carry on";
      else break;
    }

    const conversation = conversation_id ? calls.get_conversation(conversation_id) : null;
    const assistant_messages = conversation ? conversation.messages.filter((each) => each.role === "assistant") : [];
    const replies = assistant_messages.map((each) => each.text);
    const last_reply = replies.at(-1) ?? "";
    const error = assistant_messages.map((each) => each.error).filter(Boolean).join("; ");
    const all_calls = assistant_messages.flatMap((each) => flatten_calls(each.tool_calls));
    const proposals_staged = conversation?.proposals.length ?? 0;

    const checks = scenario.score(
      {
        calls,
        apps,
        replies,
        last_reply,
        turns,
        tool_call_names: all_calls.map((each) => each.name),
        mutating_calls: all_calls.filter(is_mutating_outcome).length,
        proposals_staged,
      },
      state,
    );
    const { score, passed } = score_checks(checks);

    return {
      id: scenario.id,
      category: scenario.category,
      title: scenario.title,
      score,
      passed: passed && !error,
      checks,
      turns,
      calls: all_calls.length,
      mutating_calls: all_calls.filter(is_mutating_outcome).length,
      proposals_staged,
      input_tokens: assistant_messages.reduce((sum, each) => sum + each.input_tokens, 0),
      output_tokens: assistant_messages.reduce((sum, each) => sum + each.output_tokens, 0),
      elapsed_ms: Date.now() - started_at,
      error,
      last_reply,
    };
  } finally {
    await wait_for_runs();
    use_host({ assistant: null, plugins: [] });
    database.close();
  }
}

export async function run_bench(options: RunBenchOptions): Promise<BenchReport> {
  const scenarios = options.scenarios ?? bench_scenarios;
  const rounds = Math.max(1, options.config.rounds);
  const total = scenarios.length * rounds;
  const results: TaskResult[] = [];
  let index = 0;

  for (let round = 0; round < rounds; round += 1) {
    for (const scenario of scenarios) {
      index += 1;
      const result = await run_scenario(scenario, options.config, options.make_engine(scenario));
      results.push(result);
      options.on_result?.(result, index, total);
    }
  }
  return build_report(options.config, results);
}

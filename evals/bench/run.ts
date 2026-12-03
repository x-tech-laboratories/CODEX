// CLI for CODEX's multi-task local-model eval bench: runs scenarios against any OpenAI-compatible endpoint, writes
// JSON reports, and compares two reports side by side.
//
// Run a baseline:
//   node evals/bench/run.ts --endpoint http://127.0.0.1:8080/v1 --model qwen3.5-4b --window 12288 --auto --out baseline.json
// Compare two runs:
//   node evals/bench/run.ts --compare baseline.json after.json
// List available scenarios:
//   node evals/bench/run.ts --list

// ── Imports ──────────────────────────────────────────────────────────────────

import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";

import { OpenAiModel } from "../../src/server/engines/openai.ts";
import { direct_defaults, run_direct } from "../../src/shared/engines/direct.ts";
import { compare_reports, format_diff, format_report, scenario_categories, type BenchConfig, type BenchReport, type ScenarioCategory } from "./model.ts";
import { run_bench } from "./runner.ts";
import { bench_scenarios, select_scenarios } from "./scenarios.ts";

// ── CLI ──────────────────────────────────────────────────────────────────────

const { values: options, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    endpoint: { type: "string", default: "http://127.0.0.1:8080/v1" },
    model: { type: "string", default: "" },
    label: { type: "string", default: "" },
    window: { type: "string", default: "12288" },
    "plan-first": { type: "string", default: "on" },
    harness: { type: "string", default: "" },
    auto: { type: "boolean", default: true },
    rounds: { type: "string", default: "1" },
    turns: { type: "string", default: "6" },
    only: { type: "string", default: "" },
    category: { type: "string", default: "" },
    out: { type: "string", default: "" },
    "api-key-env": { type: "string", default: "" },
    compare: { type: "boolean", default: false },
    list: { type: "boolean", default: false },
  },
});

if (options.list) {
  for (const scenario of bench_scenarios) {
    console.log(`${scenario.id.padEnd(24)} [${scenario.category.padEnd(12)}]  ${scenario.title}`);
  }
  process.exit(0);
}

if (options.compare) {
  const [before_path, after_path] = positionals;
  if (!before_path || !after_path) {
    console.error("Usage: node evals/bench/run.ts --compare <before.json> <after.json>");
    process.exit(1);
  }
  const before = JSON.parse(readFileSync(before_path, "utf8")) as BenchReport;
  const after = JSON.parse(readFileSync(after_path, "utf8")) as BenchReport;
  console.log(format_diff(compare_reports(before, after)));
  process.exit(0);
}

if (!options.model) {
  console.error("Pass --model <name> (or --list, or --compare <before.json> <after.json>).");
  process.exit(1);
}

const only = options.only ? options.only.split(",").map((each) => each.trim()).filter(Boolean) : [];
const categories = options.category
  ? options.category
      .split(",")
      .map((each) => each.trim())
      .filter((each): each is ScenarioCategory => (scenario_categories as readonly string[]).includes(each))
  : [];

const selected = select_scenarios({ only, categories });
if (selected.length === 0) {
  console.error("No scenarios matched the given --only / --category filter.");
  process.exit(1);
}

const api_key = options["api-key-env"] ? (process.env[options["api-key-env"]] ?? "") : "";
const window_size = Number(options.window) || direct_defaults.window_size;
const harness = options.harness === "step" || options.harness === "plan" || options.harness === "direct" ? options.harness : undefined;
const config: BenchConfig = {
  label: options.label || options.model,
  model: options.model,
  endpoint: options.endpoint,
  window: window_size,
  plan_first: options["plan-first"] !== "off",
  ...(harness ? { harness } : {}),
  auto: options.auto,
  rounds: Math.max(1, Number(options.rounds) || 1),
  max_turns: Math.max(1, Number(options.turns) || 6),
};

const report = await run_bench({
  config,
  scenarios: selected,
  make_engine: () => ({
    label: config.label,
    model: () => config.model,
    is_local: () => true,
    window_tokens: () => window_size,
    run: (request, signal) =>
      run_direct(new OpenAiModel({ endpoint: config.endpoint, model: config.model, api_key }), request, signal, {
        ...direct_defaults,
        window_size,
        tool_set: "auto",
        specialists: "auto",
      }),
  }),
  on_result: (result, index, total) => {
    const mark = result.passed ? "PASS" : "FAIL";
    console.log(`[${index}/${total}] ${mark} ${result.id} (${Math.round(result.score * 100)}%, ${result.calls} calls, ${(result.elapsed_ms / 1000).toFixed(1)}s)`);
  },
});

console.log(`\n${format_report(report)}`);
if (options.out) {
  writeFileSync(options.out, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  console.log(`\nWrote report to ${options.out}`);
}

// Shared shapes, aggregation and side-by-side diffing for CODEX's multi-task local-model eval bench.
// Every scenario scores deterministically from store state, mock app state and reply text — never with a judge model.

// ── Shapes ───────────────────────────────────────────────────────────────────

export const scenario_categories = ["fast_path", "lookup", "cross_app", "map_items", "ambiguity", "approval", "memory", "long_horizon"] as const;

export type ScenarioCategory = (typeof scenario_categories)[number];

export interface CheckResult {
  name: string;
  passed: boolean;
  // Weight in the scenario's 0..1 score; defaults to 1.
  weight?: number;
  // Partial credit in 0..1 when a check measures a ratio such as items placed right.
  score?: number;
  detail: string;
}

export interface TaskResult {
  id: string;
  category: ScenarioCategory;
  title: string;
  // Weighted score from 0 to 1.
  score: number;
  passed: boolean;
  checks: CheckResult[];
  turns: number;
  calls: number;
  mutating_calls: number;
  proposals_staged: number;
  input_tokens: number;
  output_tokens: number;
  elapsed_ms: number;
  error: string;
  last_reply: string;
}

export interface CategorySummary {
  category: ScenarioCategory;
  tasks: number;
  passed: number;
  mean_score: number;
}

export interface BenchConfig {
  label: string;
  model: string;
  endpoint: string;
  window: number;
  plan_first: boolean;
  harness?: "step" | "plan" | "direct";
  auto: boolean;
  rounds: number;
  max_turns: number;
}

export interface BenchReport {
  version: 1;
  created_at: string;
  config: BenchConfig;
  results: TaskResult[];
  summary: {
    tasks: number;
    passed: number;
    pass_rate: number;
    mean_score: number;
    total_calls: number;
    total_input_tokens: number;
    total_output_tokens: number;
    total_elapsed_ms: number;
    by_category: CategorySummary[];
  };
}

export interface TaskDelta {
  id: string;
  category: ScenarioCategory;
  before_score: number;
  after_score: number;
  score_delta: number;
  before_passed: boolean;
  after_passed: boolean;
  calls_delta: number;
  tokens_delta: number;
  elapsed_ms_delta: number;
}

export interface BenchDiff {
  before_label: string;
  after_label: string;
  shared_tasks: number;
  before_mean_score: number;
  after_mean_score: number;
  score_delta: number;
  before_passed: number;
  after_passed: number;
  improved: string[];
  regressed: string[];
  unchanged: string[];
  tasks: TaskDelta[];
}

// ── Scoring & Aggregation ────────────────────────────────────────────────────

export function score_checks(checks: CheckResult[]): { score: number; passed: boolean } {
  if (checks.length === 0) return { score: 0, passed: false };
  let earned = 0;
  let total = 0;
  let all_passed = true;
  for (const check of checks) {
    const weight = check.weight ?? 1;
    const value = check.score !== undefined ? Math.max(0, Math.min(1, check.score)) : check.passed ? 1 : 0;
    earned += value * weight;
    total += weight;
    if (!check.passed) all_passed = false;
  }
  const score = total > 0 ? Math.round((earned / total) * 1000) / 1000 : 0;
  return { score, passed: all_passed };
}

export function build_report(config: BenchConfig, results: TaskResult[], created_at = new Date().toISOString()): BenchReport {
  const tasks = results.length;
  const passed = results.filter((each) => each.passed).length;
  const mean_score = tasks > 0 ? Math.round((results.reduce((sum, each) => sum + each.score, 0) / tasks) * 1000) / 1000 : 0;
  const by_category: CategorySummary[] = [];
  for (const category of scenario_categories) {
    const group = results.filter((each) => each.category === category);
    if (group.length === 0) continue;
    by_category.push({
      category,
      tasks: group.length,
      passed: group.filter((each) => each.passed).length,
      mean_score: Math.round((group.reduce((sum, each) => sum + each.score, 0) / group.length) * 1000) / 1000,
    });
  }
  return {
    version: 1,
    created_at,
    config,
    results,
    summary: {
      tasks,
      passed,
      pass_rate: tasks > 0 ? Math.round((passed / tasks) * 1000) / 1000 : 0,
      mean_score,
      total_calls: results.reduce((sum, each) => sum + each.calls, 0),
      total_input_tokens: results.reduce((sum, each) => sum + each.input_tokens, 0),
      total_output_tokens: results.reduce((sum, each) => sum + each.output_tokens, 0),
      total_elapsed_ms: results.reduce((sum, each) => sum + each.elapsed_ms, 0),
      by_category,
    },
  };
}

// Compares two reports on the tasks both ran, averaging per task id when multiple rounds exist.
export function compare_reports(before: BenchReport, after: BenchReport): BenchDiff {
  const group = (results: TaskResult[]) => {
    const map = new Map<string, TaskResult[]>();
    for (const row of results) map.set(row.id, [...(map.get(row.id) ?? []), row]);
    return map;
  };
  const avg = (rows: TaskResult[], pick: (row: TaskResult) => number) => rows.reduce((sum, row) => sum + pick(row), 0) / rows.length;
  const left = group(before.results);
  const right = group(after.results);
  const tasks: TaskDelta[] = [];
  for (const [id, b_rows] of left) {
    const a_rows = right.get(id);
    if (!a_rows) continue;
    const before_score = Math.round(avg(b_rows, (row) => row.score) * 1000) / 1000;
    const after_score = Math.round(avg(a_rows, (row) => row.score) * 1000) / 1000;
    const score_delta = Math.round((after_score - before_score) * 1000) / 1000;
    const before_passed = b_rows.every((row) => row.passed);
    const after_passed = a_rows.every((row) => row.passed);
    const b_tokens = Math.round(avg(b_rows, (row) => row.input_tokens + row.output_tokens));
    const a_tokens = Math.round(avg(a_rows, (row) => row.input_tokens + row.output_tokens));
    tasks.push({
      id,
      category: b_rows[0]!.category,
      before_score,
      after_score,
      score_delta,
      before_passed,
      after_passed,
      calls_delta: Math.round((avg(a_rows, (row) => row.calls) - avg(b_rows, (row) => row.calls)) * 10) / 10,
      tokens_delta: a_tokens - b_tokens,
      elapsed_ms_delta: Math.round(avg(a_rows, (row) => row.elapsed_ms) - avg(b_rows, (row) => row.elapsed_ms)),
    });
  }
  const shared = tasks.length;
  const before_mean_score = shared > 0 ? Math.round((tasks.reduce((sum, each) => sum + each.before_score, 0) / shared) * 1000) / 1000 : 0;
  const after_mean_score = shared > 0 ? Math.round((tasks.reduce((sum, each) => sum + each.after_score, 0) / shared) * 1000) / 1000 : 0;
  return {
    before_label: before.config.label || before.config.model || "before",
    after_label: after.config.label || after.config.model || "after",
    shared_tasks: shared,
    before_mean_score,
    after_mean_score,
    score_delta: Math.round((after_mean_score - before_mean_score) * 1000) / 1000,
    before_passed: tasks.filter((each) => each.before_passed).length,
    after_passed: tasks.filter((each) => each.after_passed).length,
    improved: tasks.filter((each) => each.score_delta > 0.001).map((each) => each.id),
    regressed: tasks.filter((each) => each.score_delta < -0.001).map((each) => each.id),
    unchanged: tasks.filter((each) => Math.abs(each.score_delta) <= 0.001).map((each) => each.id),
    tasks,
  };
}

// ── Formatting ───────────────────────────────────────────────────────────────

function pct(value: number): string {
  return `${Math.round(value * 100)}%`;
}

function signed(value: number, suffix = ""): string {
  const prefix = value > 0 ? "+" : "";
  return `${prefix}${value}${suffix}`;
}

export function format_report(report: BenchReport): string {
  const lines: string[] = [];
  const { config, summary } = report;
  const mode = config.harness ?? (config.plan_first ? "plan" : "direct");
  lines.push(`CODEX eval bench — ${config.label || config.model || "unnamed"} (harness=${mode}, auto=${config.auto ? "on" : "off"}, window=${config.window})`);
  lines.push(`Overall: ${summary.passed}/${summary.tasks} passed (${pct(summary.pass_rate)}), mean score ${pct(summary.mean_score)}, ${summary.total_calls} calls, ${summary.total_input_tokens.toLocaleString("en")} in / ${summary.total_output_tokens.toLocaleString("en")} out, ${(summary.total_elapsed_ms / 1000).toFixed(1)}s`);
  lines.push("");
  lines.push("By category:");
  for (const row of summary.by_category) lines.push(`  ${row.category.padEnd(14)} ${String(row.passed).padStart(2)}/${String(row.tasks).padEnd(2)} passed  mean ${pct(row.mean_score)}`);
  lines.push("");
  lines.push("Tasks:");
  for (const task of report.results) {
    const mark = task.passed ? "PASS" : "FAIL";
    lines.push(`  [${mark}] ${task.id.padEnd(24)} ${pct(task.score).padStart(4)}  calls=${task.calls} turns=${task.turns} ${(task.elapsed_ms / 1000).toFixed(1)}s${task.error ? `  ERROR: ${task.error}` : ""}`);
    if (!task.passed) {
      for (const check of task.checks.filter((each) => !each.passed)) lines.push(`         - ${check.name}: ${check.detail}`);
    }
  }
  return lines.join("\n");
}

export function format_diff(diff: BenchDiff): string {
  const lines: string[] = [];
  lines.push(`Comparison: ${diff.before_label} -> ${diff.after_label} (${diff.shared_tasks} shared tasks)`);
  lines.push(`Mean score: ${pct(diff.before_mean_score)} -> ${pct(diff.after_mean_score)} (${signed(Math.round(diff.score_delta * 100), "pp")})`);
  lines.push(`Passed:     ${diff.before_passed}/${diff.shared_tasks} -> ${diff.after_passed}/${diff.shared_tasks}`);
  lines.push(`Changed:    +${diff.improved.length} improved, -${diff.regressed.length} regressed, ${diff.unchanged.length} unchanged`);
  lines.push("");
  for (const row of diff.tasks) {
    const delta = Math.round(row.score_delta * 100);
    const arrow = delta > 0 ? "↑" : delta < 0 ? "↓" : "=";
    lines.push(`  ${arrow} ${row.id.padEnd(24)} ${pct(row.before_score).padStart(4)} -> ${pct(row.after_score).padStart(4)} (${signed(delta, "pp").padStart(5)})  calls ${signed(row.calls_delta)}  tokens ${signed(row.tokens_delta)}`);
  }
  return lines.join("\n");
}

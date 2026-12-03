// Deterministic top-level selector, compact working-memory view and post-step verification for the step-at-a-time
// harness. Keeps control flow and hallucination checks in code so a small local model only makes narrow micro-decisions.

// ── Imports ──────────────────────────────────────────────────────────────────

import { current_task, is_open, type WorkingMemory, type WorkingTask } from "./working_memory.ts";

// ── Selector ─────────────────────────────────────────────────────────────────

export type FastRoute = "resume" | "fast_answer" | "classify";

// Short conversational acknowledgements or greetings that never need tool schemas or planning.
const trivial_message = /^(thanks|thank you|thx|ty|cheers|ok|okay|got it|sounds good|great|awesome|cool|nice|perfect|hi|hello|hey|good morning|good afternoon|good evening|bye|goodbye|see you)[!.,\s]*(that's (all|everything|it)( for now)?)?[!.,\s]*$/i;

const carry_on_message = /^(carry on|continue|keep going|go on|next|resume)[!.,\s]*$/i;

const lookup_question_start = /^(when|where|what|who|which|how much|how many|do i have|is there|are there|can you find|find|show me|list|check)\b/i;
const write_intent = /\b(add|create|delete|remove|move|merge|archive|rename|send|email|update|edit|change|mark|complete)\b/i;

// True when the user is asking a personal lookup question that CODEX should search before ever asking the user.
export function should_search_before_asking(message: string): boolean {
  const trimmed = message.trim();
  return lookup_question_start.test(trimmed) && !write_intent.test(trimmed);
}

// Decides deterministically whether to skip the route classifier altogether:
// 1. Open tasks or waiting proposals -> resume working memory directly.
// 2. Trivial greeting/thanks with no open tasks -> fast single-turn answer with no tools.
// 3. Everything else -> ask the tiny route classifier.
export function fast_route(message: string, memory: WorkingMemory, waiting_proposals: boolean): FastRoute {
  const trimmed = message.trim();
  const has_open = memory.tasks.some(is_open);
  if (waiting_proposals || has_open || carry_on_message.test(trimmed)) return "resume";
  if (trimmed.length <= 60 && !trimmed.includes("?") && trivial_message.test(trimmed)) return "fast_answer";
  return "classify";
}

// ── Verification ─────────────────────────────────────────────────────────────

export interface StepVerificationInput {
  kind: "run_agent" | "map_items";
  result: string;
  is_error: boolean;
  // Whether a mutating tool or proposal ran during this step.
  had_mutation: boolean;
  had_proposal: boolean;
  // For map_items: how many items were in the input list vs produced a non-error result.
  expected_items?: number;
  handled_items?: number;
}

export interface StepVerification {
  ok: boolean;
  // True when proposals were staged and wait for user approval, so the loop should stop and ask.
  pause_for_approval: boolean;
  // True when failure suggests splitting the task into smaller subtasks.
  should_split: boolean;
  reason: string;
  summary: string;
}

// Patterns that indicate a specialist's reply claims it performed a concrete write.
const claimed_write = /\b(i('ve| have)?\s+(added|created|moved|merged|deleted|removed|archived|updated|renamed|linked|completed|sent)|successfully\s+(added|created|moved|merged|deleted|removed|archived|updated|renamed|linked|completed|sent))\b/i;

const negated_write = /\b(can't|cannot|unable|did not|didn't|could not|couldn't|failed to|not done yet|waits for|waiting for|proposed|proposal)\b/i;

// Proposal phrasing emitted by CODEX's action policy wrapper when a write is staged.
const proposal_marker = /\b(not done yet:.*waits for the user's approval|it is proposal [a-z0-9-]+)\b/i;

function clip_summary(text: string, max = 450): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

// Verifies a step's result in code before committing it as done in working memory.
export function verify_step_outcome(input: StepVerificationInput): StepVerification {
  const trimmed = input.result.trim();
  const staged = input.had_proposal || proposal_marker.test(trimmed);

  if (input.is_error) {
    return {
      ok: false,
      pause_for_approval: false,
      should_split: true,
      reason: clip_summary(trimmed || "The step returned an error."),
      summary: clip_summary(trimmed || "Step error."),
    };
  }

  if (staged) {
    return {
      ok: true,
      pause_for_approval: true,
      should_split: false,
      reason: "Changes were proposed and wait for user approval.",
      summary: clip_summary(trimmed),
    };
  }

  if (input.kind === "map_items") {
    const expected = input.expected_items ?? 0;
    const handled = input.handled_items ?? 0;
    if (expected === 0) {
      return {
        ok: false,
        pause_for_approval: false,
        should_split: false,
        reason: "The list to map over was empty.",
        summary: "Empty list.",
      };
    }
    if (handled < expected) {
      return {
        ok: false,
        pause_for_approval: false,
        should_split: true,
        reason: `Only ${handled} of ${expected} items succeeded during map_items.`,
        summary: clip_summary(trimmed || `${handled}/${expected} items handled.`),
      };
    }
    return {
      ok: true,
      pause_for_approval: false,
      should_split: false,
      reason: "",
      summary: clip_summary(trimmed || `Mapped all ${expected} items.`),
    };
  }

  if (!trimmed) {
    return {
      ok: false,
      pause_for_approval: false,
      should_split: true,
      reason: "The specialist returned an empty answer.",
      summary: "Empty answer.",
    };
  }

  // Catch hallucinated writes: specialist claims it mutated something while zero mutating calls ran.
  if (!input.had_mutation && claimed_write.test(trimmed) && !negated_write.test(trimmed)) {
    return {
      ok: false,
      pause_for_approval: false,
      should_split: false,
      reason: "Specialist claimed a write succeeded, but no mutating tool call ran.",
      summary: clip_summary(trimmed),
    };
  }

  return {
    ok: true,
    pause_for_approval: false,
    should_split: false,
    reason: "",
    summary: clip_summary(trimmed),
  };
}

// ── Compact Memory View ──────────────────────────────────────────────────────

function ancestors_of(memory: WorkingMemory, id: string): Set<string> {
  const by_id = new Map(memory.tasks.map((task) => [task.id, task]));
  const chain = new Set<string>();
  for (let at: string | null = id; at !== null; at = by_id.get(at)?.parent ?? null) {
    if (chain.has(at)) break;
    chain.add(at);
  }
  return chain;
}

function depth_of(memory: WorkingMemory, task: WorkingTask): number {
  const by_id = new Map(memory.tasks.map((each) => [each.id, each]));
  let depth = 0;
  for (let at: string | null = task.parent; at !== null; at = by_id.get(at)?.parent ?? null) {
    depth += 1;
    if (depth > 10) break;
  }
  return depth;
}

function render_task(memory: WorkingMemory, task: WorkingTask, active_id: string | null): string {
  const indent = "  ".repeat(depth_of(memory, task));
  const marker = task.id === active_id ? " <- current" : "";
  const note = task.note ? ` — ${task.note}` : "";
  return `${indent}- [${task.status}] ${task.id}: ${task.text}${note}${marker}`;
}

// Renders working memory within a character budget so small models always see the active path, open tasks and recent
// notes without overflowing a narrow window.
export function compact_memory_view(memory: WorkingMemory, max_chars = 2400): string {
  if (memory.tasks.length === 0 && memory.notes.length === 0) return "(empty — no tasks or notes yet)";
  const active = current_task(memory);
  const full_lines = [
    ...memory.tasks.map((task) => render_task(memory, task, active?.id ?? null)),
    ...memory.notes.map((note) => `- (${note.kind} ${note.id}) ${note.text}`),
  ];
  const full = full_lines.join("\n");
  if (full.length <= max_chars) return full;

  // Keep active path + all open tasks + recently failed tasks + last 6 notes; count collapsed closed tasks.
  const keep = active ? ancestors_of(memory, active.id) : new Set<string>();
  for (const task of memory.tasks) if (is_open(task) || task.status === "failed") keep.add(task.id);
  const kept_tasks = memory.tasks.filter((task) => keep.has(task.id));
  const collapsed = memory.tasks.length - kept_tasks.length;
  const lines: string[] = [];
  if (collapsed > 0) lines.push(`(${collapsed} completed/skipped task(s) collapsed)`);
  for (const task of kept_tasks) lines.push(render_task(memory, task, active?.id ?? null));
  const tail_notes = memory.notes.slice(-6);
  if (memory.notes.length > tail_notes.length) lines.push(`(${memory.notes.length - tail_notes.length} earlier note(s) omitted)`);
  for (const note of tail_notes) lines.push(`- (${note.kind} ${note.id}) ${note.text}`);
  const compacted = lines.join("\n");
  return compacted.length <= max_chars ? compacted : `${compacted.slice(0, max_chars - 1)}…`;
}

function try_extract_array(raw: string): unknown[] | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed;
    if (parsed && typeof parsed === "object") {
      const arrays = Object.values(parsed as Record<string, unknown>).filter((val) => Array.isArray(val)) as unknown[][];
      if (arrays.length === 1) return arrays[0]!;
    }
  } catch {
    // Not valid JSON.
  }
  return null;
}

// Extracts an array of items from a specialist's text (JSON array, object with a single array field, embedded JSON
// before trailing harness reminders, or a Markdown bullet/numbered list) so code-driven map_items never drops items.
export function extract_list_items(text: string): unknown[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  // 1. Try fenced JSON block or whole text first.
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) {
    const found = try_extract_array(fenced[1].trim());
    if (found) return found;
  }
  const direct = try_extract_array(trimmed);
  if (direct) return direct;
  // 2. Scan for an embedded JSON array or object (e.g. followed by CODEX's [Working memory: ...] reminder).
  for (let start = 0; start < trimmed.length; start += 1) {
    const open = trimmed[start];
    if (open !== "[" && open !== "{") continue;
    const close = open === "[" ? "]" : "}";
    let depth = 0;
    let in_string = false;
    let escaped = false;
    for (let end = start; end < trimmed.length; end += 1) {
      const ch = trimmed[end]!;
      if (in_string) {
        if (escaped) escaped = false;
        else if (ch === "\\") escaped = true;
        else if (ch === '"') in_string = false;
        continue;
      }
      if (ch === '"') in_string = true;
      else if (ch === open) depth += 1;
      else if (ch === close) {
        depth -= 1;
        if (depth === 0) {
          const found = try_extract_array(trimmed.slice(start, end + 1));
          if (found) return found;
          break;
        }
      }
    }
  }
  // 3. Fallback: Markdown bullet or numbered list lines.
  return trimmed
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => /^([-*•]|\d+[.)])\s+\S/.test(line))
    .map((line) => line.replace(/^([-*•]|\d+[.)])\s+/, "").trim());
}

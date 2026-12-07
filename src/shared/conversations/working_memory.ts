// A conversation's working memory: the state the harness holds while the assistant works, a tree of tasks with notes
// and decisions beside it. It is never rewritten whole; each call adds, changes or removes one thing and gives back the
// state as it then stands.

// ── Imports ──────────────────────────────────────────────────────────────────

import { and, eq, ne } from "@x-tech-laboratories/x-app/drizzle";
import type { SqlDatabase } from "@x-tech-laboratories/x-app/sql";

import { drizzle_of } from "../feature.ts";
import { fill, prompts } from "../prompts/prompts.ts";
import { conversation_row } from "./records.ts";
import { conversations } from "./schema.ts";

// ── Shapes ───────────────────────────────────────────────────────────────────

export const task_statuses = ["todo", "doing", "waiting", "done", "failed", "skipped"] as const;

export type TaskStatus = (typeof task_statuses)[number];

export const task_expectations = ["read", "write", "map"] as const;

export type TaskExpectation = (typeof task_expectations)[number];

export interface WorkingTask {
  // "t" and a number, never reused in its conversation.
  id: string;
  // The task it sits beneath; null at the top.
  parent: string | null;
  text: string;
  status: TaskStatus;
  // What was decided or found, kept short; empty until there is something to say.
  note: string;
  // Optional harness expectation for deterministic post-step verification; omitted when unspecified.
  expect?: TaskExpectation;
  // Optional specialist label owning this task's subtree space; omitted for main-model tasks.
  owner?: string;
}

export interface StoredDataset {
  items: unknown[];
  // Zero-based index of the next item to process when resuming a multi-turn map_items job.
  cursor?: number;
}

export const note_kinds = ["note", "decision"] as const;

export type NoteKind = (typeof note_kinds)[number];

export interface WorkingNote {
  // "n" and a number, never reused in its conversation.
  id: string;
  kind: NoteKind;
  text: string;
}

export interface WorkingMemory {
  // Every task, each after its parent and its earlier siblings, so a walk in order reads the tree.
  tasks: WorkingTask[];
  notes: WorkingNote[];
  // The numbers the next task and note take.
  next_task: number;
  next_note: number;
  // Optional structured key-value facts extracted across steps (exact numbers, IDs, paths); omitted when empty.
  facts?: Record<string, string>;
  // Optional persisted datasets with resume cursors for cross-turn map_items; omitted when empty.
  datasets?: Record<string, StoredDataset>;
}

// A task the harness writes from a list, such as a plan's steps: its text, status and note, with no place in a tree.
export interface ListedTask {
  text: string;
  status: TaskStatus;
  note: string;
}

export interface TaskChanges {
  text?: string;
  parent?: string | null;
  status?: TaskStatus;
  note?: string;
  expect?: TaskExpectation;
  owner?: string;
}

export const most_tasks = 80;
export const deepest = 6;
export const most_notes = 40;
export const most_facts = 48;
export const most_datasets = 8;
export const most_dataset_items = 80;
export const longest_task = 200;
export const longest_task_note = 300;
export const longest_note = 500;
export const longest_fact = 240;

export function empty_memory(): WorkingMemory {
  return { tasks: [], notes: [], next_task: 1, next_note: 1 };
}

// ── Checks ───────────────────────────────────────────────────────────────────

function flat(given: unknown, most: number): string {
  const line = typeof given === "string" ? given.replace(/\s+/g, " ").trim() : "";
  return line.length > most ? `${line.slice(0, most - 1)}…` : line;
}

function status_of(given: unknown): TaskStatus {
  if (typeof given === "string" && (task_statuses as readonly string[]).includes(given)) return given as TaskStatus;
  throw new Error(`A status is one of ${task_statuses.join(", ")}.`);
}

function kind_of(given: unknown): NoteKind {
  if (typeof given === "string" && (note_kinds as readonly string[]).includes(given)) return given as NoteKind;
  throw new Error(`A note's kind is one of ${note_kinds.join(", ")}.`);
}

function task_in(memory: WorkingMemory, id: unknown): WorkingTask {
  const found = memory.tasks.find((each) => each.id === id);
  if (!found) throw new Error(`There is no task ${String(id)}; the tasks are ${memory.tasks.map((each) => each.id).join(", ") || "none yet"}.`);
  return found;
}

function note_in(memory: WorkingMemory, id: unknown): WorkingNote {
  const found = memory.notes.find((each) => each.id === id);
  if (!found) throw new Error(`There is no note ${String(id)}; the notes are ${memory.notes.map((each) => each.id).join(", ") || "none yet"}.`);
  return found;
}

// The task's ids and every one beneath it, the task's own first.
export function subtree_ids(memory: WorkingMemory, id: string): string[] {
  const ids = [id];
  for (let at = 0; at < ids.length; at++) ids.push(...memory.tasks.filter((each) => each.parent === ids[at]).map((each) => each.id));
  return ids;
}

// Every ancestor id above a task, from the top down, excluding the task itself.
export function ancestors_of(memory: WorkingMemory, id: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>([id]);
  let parent = memory.tasks.find((each) => each.id === id)?.parent ?? null;
  while (parent !== null && !seen.has(parent)) {
    seen.add(parent);
    out.unshift(parent);
    parent = memory.tasks.find((each) => each.id === parent)?.parent ?? null;
  }
  return out;
}

// Whether task_id is root_id or sits beneath it in the tree.
export function is_in_scope(memory: WorkingMemory, root_id: string, task_id: string): boolean {
  return subtree_ids(memory, root_id).includes(task_id);
}

// How many levels down a task sits: 1 at the top.
function depth_of(memory: WorkingMemory, id: string | null): number {
  let depth = 0;
  for (let at: string | null = id; at !== null; at = memory.tasks.find((each) => each.id === at)?.parent ?? null) depth++;
  return depth;
}

// How many levels a task's subtree spans: 1 for a task with nothing beneath.
function height_of(memory: WorkingMemory, id: string): number {
  const children = memory.tasks.filter((each) => each.parent === id);
  return 1 + Math.max(0, ...children.map((each) => height_of(memory, each.id)));
}

// The tasks laid out as a walk of the tree: each parent, then its children in their order, each with its own beneath.
function in_tree_order(tasks: WorkingTask[]): WorkingTask[] {
  const out: WorkingTask[] = [];
  const visit = (parent: string | null) => {
    for (const each of tasks.filter((task) => task.parent === parent)) {
      out.push(each);
      visit(each.id);
    }
  };
  visit(null);
  return out;
}

// ── Changes ──────────────────────────────────────────────────────────────────

function expectation_of(given: unknown): TaskExpectation | undefined {
  return typeof given === "string" && (task_expectations as readonly string[]).includes(given) ? (given as TaskExpectation) : undefined;
}

function key_of(given: unknown): string {
  return typeof given === "string" ? given.trim().toLowerCase().replace(/[^a-z0-9_]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60) : "";
}

// Adds a task beneath its parent, or at the top: last among its siblings, or right after the sibling named.
export function add_task(memory: WorkingMemory, given: { text: unknown; parent?: unknown; after?: unknown; status?: unknown; note?: unknown; expect?: unknown }): WorkingMemory {
  const text = flat(given.text, longest_task);
  if (!text) throw new Error("A task needs its text.");
  if (memory.tasks.length >= most_tasks) throw new Error(`Working memory holds at most ${most_tasks} tasks; remove finished ones or group the work.`);
  const parent = given.parent === undefined || given.parent === null || given.parent === "" ? null : task_in(memory, given.parent).id;
  if (depth_of(memory, parent) + 1 > deepest) throw new Error(`Tasks go at most ${deepest} levels deep.`);
  const expect = expectation_of(given.expect);
  const task: WorkingTask = {
    id: `t${memory.next_task}`,
    parent,
    text,
    status: given.status === undefined ? "todo" : status_of(given.status),
    note: flat(given.note, longest_task_note),
    ...(expect ? { expect } : {}),
  };
  const siblings = memory.tasks.filter((each) => each.parent === parent);
  let tasks: WorkingTask[];
  if (given.after === undefined || given.after === null || given.after === "") tasks = [...memory.tasks, task];
  else {
    const after = task_in(memory, given.after);
    if (after.parent !== parent) throw new Error(`Task ${after.id} is not beneath the same parent, so the new task cannot go after it.`);
    const at = siblings.indexOf(after);
    const before = siblings.slice(0, at + 1);
    tasks = [...memory.tasks.filter((each) => each.parent !== parent || before.includes(each)), task, ...siblings.slice(at + 1)];
  }
  return { ...memory, tasks: in_tree_order(tasks), next_task: memory.next_task + 1 };
}

// Changes a task's text, status or note, or moves it beneath another parent, last among its new siblings.
export function change_task(memory: WorkingMemory, id: unknown, changes: TaskChanges): WorkingMemory {
  const task = task_in(memory, id);
  const next = { ...task };
  if (changes.text !== undefined) {
    next.text = flat(changes.text, longest_task);
    if (!next.text) throw new Error("A task needs its text.");
  }
  if (changes.status !== undefined) next.status = status_of(changes.status);
  if (changes.note !== undefined) next.note = flat(changes.note, longest_task_note);
  if (changes.expect !== undefined) {
    const exp = expectation_of(changes.expect);
    if (exp) next.expect = exp;
  }
  if (changes.owner !== undefined) {
    const owner = flat(changes.owner, 60);
    if (owner) next.owner = owner;
    else delete next.owner;
  }
  let tasks = memory.tasks;
  if (changes.parent !== undefined) {
    const parent = changes.parent === null || changes.parent === "" ? null : task_in(memory, changes.parent).id;
    if (parent !== null && subtree_ids(memory, task.id).includes(parent)) throw new Error(`Task ${task.id} cannot go beneath itself or a task beneath it.`);
    if (depth_of(memory, parent) + height_of(memory, task.id) > deepest) throw new Error(`Tasks go at most ${deepest} levels deep.`);
    next.parent = parent;
    if (parent !== task.parent) tasks = [...tasks.filter((each) => each.id !== task.id), next];
  }
  tasks = tasks.map((each) => (each.id === task.id ? next : each));
  return { ...memory, tasks: in_tree_order(tasks) };
}

export function set_task_status(memory: WorkingMemory, id: unknown, status: unknown, note?: unknown): WorkingMemory {
  return change_task(memory, id, { status: status_of(status), ...(note === undefined ? {} : { note: flat(note, longest_task_note) }) });
}

// Removes a task with every task beneath it.
export function remove_task(memory: WorkingMemory, id: unknown): WorkingMemory {
  const gone = new Set(subtree_ids(memory, task_in(memory, id).id));
  return { ...memory, tasks: memory.tasks.filter((each) => !gone.has(each.id)) };
}

export function add_note(memory: WorkingMemory, given: { text: unknown; kind?: unknown }): WorkingMemory {
  const text = flat(given.text, longest_note);
  if (!text) throw new Error("A note needs its text.");
  if (memory.notes.length >= most_notes) throw new Error(`Working memory holds at most ${most_notes} notes; remove or merge some.`);
  const note: WorkingNote = { id: `n${memory.next_note}`, kind: given.kind === undefined ? "note" : kind_of(given.kind), text };
  return { ...memory, notes: [...memory.notes, note], next_note: memory.next_note + 1 };
}

export function change_note(memory: WorkingMemory, id: unknown, changes: { text?: unknown; kind?: unknown }): WorkingMemory {
  const note = note_in(memory, id);
  const next = { ...note };
  if (changes.text !== undefined) {
    next.text = flat(changes.text, longest_note);
    if (!next.text) throw new Error("A note needs its text.");
  }
  if (changes.kind !== undefined) next.kind = kind_of(changes.kind);
  return { ...memory, notes: memory.notes.map((each) => (each.id === note.id ? next : each)) };
}

export function remove_note(memory: WorkingMemory, id: unknown): WorkingMemory {
  const note = note_in(memory, id);
  return { ...memory, notes: memory.notes.filter((each) => each.id !== note.id) };
}

// Records or updates one structured fact in working memory, keeping the newest entries within the cap.
export function set_fact(memory: WorkingMemory, key: unknown, value: unknown): WorkingMemory {
  const clean_key = key_of(key);
  const clean_value = flat(typeof value === "string" ? value : value === undefined || value === null ? "" : String(value), longest_fact);
  if (!clean_key || !clean_value) return memory;
  const entries = Object.entries(memory.facts ?? {}).filter(([k]) => k !== clean_key);
  entries.push([clean_key, clean_value]);
  const kept = entries.slice(-most_facts);
  return { ...memory, facts: Object.fromEntries(kept) };
}

// Stores a bounded dataset and optional resume cursor in working memory so multi-turn map_items can resume mid-list.
export function set_dataset(memory: WorkingMemory, key: unknown, items: unknown[], cursor = 0): WorkingMemory {
  const clean_key = key_of(key);
  if (!clean_key) return memory;
  const trimmed = items.slice(0, most_dataset_items);
  const clamped = Math.max(0, Math.min(trimmed.length, Math.floor(cursor)));
  const entries = Object.entries(memory.datasets ?? {}).filter(([k]) => k !== clean_key);
  entries.push([clean_key, { items: trimmed, ...(clamped > 0 ? { cursor: clamped } : {}) }]);
  const kept = entries.slice(-most_datasets);
  return { ...memory, datasets: Object.fromEntries(kept) };
}

export function set_dataset_cursor(memory: WorkingMemory, key: unknown, cursor: number): WorkingMemory {
  const clean_key = key_of(key);
  const existing = clean_key ? memory.datasets?.[clean_key] : undefined;
  if (!clean_key || !existing) return memory;
  return set_dataset(memory, clean_key, existing.items, cursor);
}

// Empties it, keeping the numbers so no id is used twice in the conversation.
export function clear_memory(memory: WorkingMemory): WorkingMemory {
  return { tasks: [], notes: [], next_task: memory.next_task, next_note: memory.next_note };
}

// Replaces every task with the list given, each at the top, keeping the notes; a task with the same text in the same
// place keeps its id, so a list written again as it changes keeps its ids.
export function replace_tasks(memory: WorkingMemory, listed: ListedTask[]): WorkingMemory {
  const tops = memory.tasks.filter((each) => each.parent === null);
  let next_task = memory.next_task;
  const tasks = listed.slice(0, most_tasks).flatMap((each, at): WorkingTask[] => {
    const text = flat(each.text, longest_task);
    if (!text) return [];
    const kept = tops[at]?.text === text ? tops[at]!.id : `t${next_task++}`;
    return [{ id: kept, parent: null, text, status: status_of(each.status), note: flat(each.note, longest_task_note) }];
  });
  return { ...memory, tasks, next_task };
}

// ── Reading ──────────────────────────────────────────────────────────────────

// Open means still to be worked on: to do, being done, or waiting for the user's answer.
export function is_open(task: WorkingTask): boolean {
  return task.status === "todo" || task.status === "doing" || task.status === "waiting";
}

// The task to work on now: the first one being done or waiting with nothing open beneath it, or else the first to do
// with nothing open beneath it; null when every task is closed. When scope is given, stays within that subtree.
export function current_task(memory: WorkingMemory, scope?: string): WorkingTask | null {
  const pool = scope && memory.tasks.some((each) => each.id === scope) ? (() => {
    const allowed = new Set(subtree_ids(memory, scope));
    return memory.tasks.filter((each) => allowed.has(each.id));
  })() : memory.tasks;
  const open = pool.filter(is_open);
  const leaves = open.filter((each) => !open.some((other) => other.parent === each.id));
  return leaves.find((each) => each.status !== "todo") ?? leaves[0] ?? null;
}

// Enforces that a specialist scoped to scope_id only adds beneath it, changes within it, or removes beneath it.
export function check_task_scope(memory: WorkingMemory, scope_id: string, given: Record<string, unknown>): Record<string, unknown> {
  const id = typeof given.id === "string" ? given.id.trim() : "";
  if (!id) {
    const parent = typeof given.parent === "string" ? given.parent.trim() : "";
    if (!parent) return { ...given, parent: scope_id };
    if (!is_in_scope(memory, scope_id, parent)) throw new Error(`You may add tasks only beneath your assigned step ${scope_id}.`);
    return given;
  }
  if (given.remove === true) {
    if (id === scope_id || !is_in_scope(memory, scope_id, id)) throw new Error(`You may remove only tasks beneath your assigned step ${scope_id}.`);
    return given;
  }
  if (!is_in_scope(memory, scope_id, id)) throw new Error(`You may change only your assigned step ${scope_id} and tasks beneath it.`);
  if (given.parent !== undefined) {
    const parent = typeof given.parent === "string" ? given.parent.trim() : "";
    if (id === scope_id) throw new Error(`Your assigned step ${scope_id} cannot be moved out of its place.`);
    if (!parent || !is_in_scope(memory, scope_id, parent)) throw new Error(`You may move tasks only within your assigned step ${scope_id}.`);
  }
  return given;
}

// ── Reading back ─────────────────────────────────────────────────────────────

function whole_number(given: unknown, least: number): number {
  return typeof given === "number" && Number.isInteger(given) && given >= least ? given : least;
}

// A stored working memory read back, leaving out whatever no longer reads as a task or note; empty for anything else.
export function parse_working_memory(stored: string): WorkingMemory {
  let parsed: unknown;
  try {
    parsed = stored ? JSON.parse(stored) : null;
  } catch {
    return empty_memory();
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return empty_memory();
  const record = parsed as Record<string, unknown>;
  const tasks: WorkingTask[] = (Array.isArray(record.tasks) ? record.tasks : []).flatMap((each): WorkingTask[] => {
    const entry = each && typeof each === "object" ? (each as Record<string, unknown>) : {};
    const text = flat(entry.text, longest_task);
    const status = (task_statuses as readonly unknown[]).includes(entry.status) ? (entry.status as TaskStatus) : null;
    if (typeof entry.id !== "string" || !text || !status) return [];
    const expect = expectation_of(entry.expect);
    const owner = flat(entry.owner, 60);
    return [{ id: entry.id, parent: typeof entry.parent === "string" ? entry.parent : null, text, status, note: flat(entry.note, longest_task_note), ...(expect ? { expect } : {}), ...(owner ? { owner } : {}) }];
  });
  // A task whose parent is gone moves to the top, so nothing kept is lost from the walk.
  const ids = new Set(tasks.map((each) => each.id));
  const rooted = tasks.map((each) => (each.parent !== null && !ids.has(each.parent) ? { ...each, parent: null } : each));
  const notes: WorkingNote[] = (Array.isArray(record.notes) ? record.notes : []).flatMap((each): WorkingNote[] => {
    const entry = each && typeof each === "object" ? (each as Record<string, unknown>) : {};
    const text = flat(entry.text, longest_note);
    if (typeof entry.id !== "string" || !text) return [];
    return [{ id: entry.id, kind: (note_kinds as readonly unknown[]).includes(entry.kind) ? (entry.kind as NoteKind) : "note", text }];
  });
  const facts_entries: [string, string][] =
    record.facts && typeof record.facts === "object" && !Array.isArray(record.facts)
      ? Object.entries(record.facts as Record<string, unknown>)
          .map(([k, v]): [string, string] => [key_of(k), flat(typeof v === "string" ? v : v === null || v === undefined ? "" : String(v), longest_fact)])
          .filter(([k, v]) => Boolean(k && v))
          .slice(-most_facts)
      : [];
  const dataset_entries: [string, StoredDataset][] =
    record.datasets && typeof record.datasets === "object" && !Array.isArray(record.datasets)
      ? Object.entries(record.datasets as Record<string, unknown>)
          .flatMap(([k, v]): [string, StoredDataset][] => {
            const clean_key = key_of(k);
            if (!clean_key || !v || typeof v !== "object" || Array.isArray(v)) return [];
            const obj = v as Record<string, unknown>;
            if (!Array.isArray(obj.items)) return [];
            const items = obj.items.slice(0, most_dataset_items);
            const cursor = typeof obj.cursor === "number" && Number.isInteger(obj.cursor) && obj.cursor > 0 ? Math.min(items.length, obj.cursor) : 0;
            return [[clean_key, { items, ...(cursor > 0 ? { cursor } : {}) }]];
          })
          .slice(-most_datasets)
      : [];
  return {
    tasks: in_tree_order(rooted),
    notes,
    next_task: whole_number(record.next_task, 1),
    next_note: whole_number(record.next_note, 1),
    ...(facts_entries.length > 0 ? { facts: Object.fromEntries(facts_entries) } : {}),
    ...(dataset_entries.length > 0 ? { datasets: Object.fromEntries(dataset_entries) } : {}),
  };
}

// ── Words ────────────────────────────────────────────────────────────────────

export interface WorkingMemoryTextOptions {
  // When set, renders only the ancestor chain above scope, scope itself, and its descendants.
  scope?: string;
  // When true, collapses specialist-owned subtrees into one summary line each (unless listed in expanded).
  collapse_owned?: boolean;
  expanded?: ReadonlySet<string>;
}

function space_summary_suffix(memory: WorkingMemory, root: WorkingTask): string {
  const descendants = subtree_ids(memory, root.id).slice(1).map((id) => memory.tasks.find((each) => each.id === id)!).filter(Boolean);
  if (descendants.length === 0) return "";
  const closed = descendants.filter((each) => !is_open(each)).length;
  const active = current_task(memory, root.id);
  const now_part = active && active.id !== root.id ? fill(prompts.working_memory.space_summary_now, { id: active.id, text: active.text }) : "";
  return fill(prompts.working_memory.space_summary, { owner: root.owner ?? "specialist", closed, total: descendants.length, now: now_part, id: root.id });
}

// Renders one task's full subtree space for the main model when it asks to inspect it whole.
export function inspect_task_space(memory: WorkingMemory, id: string): string {
  const root = task_in(memory, id);
  const allowed = new Set(subtree_ids(memory, root.id));
  const base_depth = depth_of(memory, root.id);
  const words = prompts.working_memory;
  const lines = memory.tasks
    .filter((each) => allowed.has(each.id))
    .map((each) => `${"  ".repeat(depth_of(memory, each.id) - base_depth)}${fill(words.task_line, { id: each.id, status: each.status, text: each.text })}${each.note ? fill(words.task_note, { note: each.note }) : ""}`);
  return fill(words.space_inspected, { id: root.id, owner: root.owner ?? "task", tree: lines.join("\n") });
}

// The state as the model reads it: the task tree indented by level, each task with its id, status and note, then the
// notes and decisions with their ids; a part with nothing in it is left out.
export function working_memory_text(memory: WorkingMemory, options?: WorkingMemoryTextOptions): string {
  if (memory.tasks.length === 0 && memory.notes.length === 0) return prompts.working_memory.empty;
  const words = prompts.working_memory;
  const scope = options?.scope && memory.tasks.some((each) => each.id === options.scope) ? options.scope : undefined;
  const visible_ids = scope ? new Set([...ancestors_of(memory, scope), ...subtree_ids(memory, scope)]) : null;
  const hidden_children = new Set<string>();
  const summaries = new Map<string, string>();
  if (options?.collapse_owned && !scope) {
    for (const task of memory.tasks) {
      if (!task.owner || options.expanded?.has(task.id) || hidden_children.has(task.id)) continue;
      const kids = subtree_ids(memory, task.id).slice(1);
      if (kids.length === 0) continue;
      for (const kid of kids) hidden_children.add(kid);
      summaries.set(task.id, space_summary_suffix(memory, task));
    }
  }
  const tasks = memory.tasks
    .filter((each) => (!visible_ids || visible_ids.has(each.id)) && !hidden_children.has(each.id))
    .map((each) => `${"  ".repeat(depth_of(memory, each.id) - 1)}${fill(words.task_line, { id: each.id, status: each.status, text: each.text })}${each.note ? fill(words.task_note, { note: each.note }) : ""}${summaries.get(each.id) ?? ""}`);
  const notes = memory.notes.map((each) => fill(each.kind === "decision" ? words.decision_line : words.note_line, { id: each.id, text: each.text }));
  return [...(tasks.length > 0 ? [words.tasks_heading, ...tasks] : []), ...(notes.length > 0 ? [words.notes_heading, ...notes] : [])].join("\n");
}

// ── Records ──────────────────────────────────────────────────────────────────

export function read_working_memory(database: SqlDatabase, conversation_id: string): WorkingMemory {
  return parse_working_memory(conversation_row(database, conversation_id).working_memory);
}

// Reads the conversation's working memory, applies one change and keeps the result, which it gives back.
export function update_working_memory(database: SqlDatabase, conversation_id: string, change: (memory: WorkingMemory) => WorkingMemory): WorkingMemory {
  const memory = change(read_working_memory(database, conversation_id));
  drizzle_of(database).update(conversations).set({ working_memory: JSON.stringify(memory) }).where(eq(conversations.id, conversation_id)).run();
  return memory;
}

// A task list kept before working memory, read as its tasks; whatever no longer reads as a step is left out.
function listed_from(stored: string): ListedTask[] {
  try {
    const parsed: unknown = JSON.parse(stored);
    if (!Array.isArray(parsed)) return [];
    return parsed.flatMap((each): ListedTask[] => {
      const entry = each && typeof each === "object" ? (each as Record<string, unknown>) : {};
      const status = (task_statuses as readonly unknown[]).includes(entry.status) ? (entry.status as TaskStatus) : "todo";
      return typeof entry.step === "string" && entry.step.trim() ? [{ text: entry.step, status, note: typeof entry.note === "string" ? entry.note : "" }] : [];
    });
  } catch {
    return [];
  }
}

// Every conversation still holding a task list from before working memory, and any a device on that shape syncs in,
// has it moved into its working memory as top-level tasks, and the list emptied.
export function adopt_task_lists(database: SqlDatabase): void {
  const db = drizzle_of(database);
  const rows = db.select({ id: conversations.id, task_list: conversations.task_list, working_memory: conversations.working_memory }).from(conversations).where(ne(conversations.task_list, "[]")).all();
  for (const row of rows) {
    const memory = parse_working_memory(row.working_memory);
    const listed = memory.tasks.length === 0 ? listed_from(row.task_list) : [];
    const moved = listed.length > 0 ? { task_list: "[]", working_memory: JSON.stringify(replace_tasks(memory, listed)) } : { task_list: "[]" };
    db.update(conversations).set(moved).where(and(eq(conversations.id, row.id), eq(conversations.task_list, row.task_list))).run();
  }
}

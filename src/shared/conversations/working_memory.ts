// A conversation's working memory: the state the harness holds while the assistant works, a tree of tasks with notes
// and decisions beside it. It is never rewritten whole; each call adds, changes or removes one thing and gives back the
// state as it then stands.

// ── Imports ──────────────────────────────────────────────────────────────────

import { eq } from "@x-tech-laboratories/x-app/drizzle";
import type { SqlDatabase } from "@x-tech-laboratories/x-app/sql";

import { drizzle_of } from "../feature.ts";
import { fill, prompts } from "../prompts/prompts.ts";
import { conversation_row } from "./records.ts";
import { conversations } from "./schema.ts";
import { task_statuses, type TaskStatus } from "./task_list.ts";

// ── Shapes ───────────────────────────────────────────────────────────────────

export interface WorkingTask {
  // "t" and a number, never reused in its conversation.
  id: string;
  // The task it sits beneath; null at the top.
  parent: string | null;
  text: string;
  status: TaskStatus;
  // What was decided or found, kept short; empty until there is something to say.
  note: string;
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
}

export interface TaskChanges {
  text?: string;
  parent?: string | null;
  status?: TaskStatus;
  note?: string;
}

export const most_tasks = 80;
export const deepest = 6;
export const most_notes = 40;
export const longest_task = 200;
export const longest_task_note = 300;
export const longest_note = 500;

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
function subtree_ids(memory: WorkingMemory, id: string): string[] {
  const ids = [id];
  for (let at = 0; at < ids.length; at++) ids.push(...memory.tasks.filter((each) => each.parent === ids[at]).map((each) => each.id));
  return ids;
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

// Adds a task beneath its parent, or at the top: last among its siblings, or right after the sibling named.
export function add_task(memory: WorkingMemory, given: { text: unknown; parent?: unknown; after?: unknown; status?: unknown; note?: unknown }): WorkingMemory {
  const text = flat(given.text, longest_task);
  if (!text) throw new Error("A task needs its text.");
  if (memory.tasks.length >= most_tasks) throw new Error(`Working memory holds at most ${most_tasks} tasks; remove finished ones or group the work.`);
  const parent = given.parent === undefined || given.parent === null || given.parent === "" ? null : task_in(memory, given.parent).id;
  if (depth_of(memory, parent) + 1 > deepest) throw new Error(`Tasks go at most ${deepest} levels deep.`);
  const task: WorkingTask = { id: `t${memory.next_task}`, parent, text, status: given.status === undefined ? "todo" : status_of(given.status), note: flat(given.note, longest_task_note) };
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

// Empties it, keeping the numbers so no id is used twice in the conversation.
export function clear_memory(memory: WorkingMemory): WorkingMemory {
  return { ...memory, tasks: [], notes: [] };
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
    return [{ id: entry.id, parent: typeof entry.parent === "string" ? entry.parent : null, text, status, note: flat(entry.note, longest_task_note) }];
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
  return { tasks: in_tree_order(rooted), notes, next_task: whole_number(record.next_task, 1), next_note: whole_number(record.next_note, 1) };
}

// ── Words ────────────────────────────────────────────────────────────────────

// The state as the model reads it: the task tree indented by level, each task with its id, status and note, then the
// notes and decisions with their ids.
export function working_memory_text(memory: WorkingMemory): string {
  if (memory.tasks.length === 0 && memory.notes.length === 0) return prompts.working_memory.empty;
  const words = prompts.working_memory;
  const tasks = memory.tasks.map((each) => `${"  ".repeat(depth_of(memory, each.id) - 1)}${fill(words.task_line, { id: each.id, status: each.status, text: each.text })}${each.note ? fill(words.task_note, { note: each.note }) : ""}`);
  const notes = memory.notes.map((each) => fill(each.kind === "decision" ? words.decision_line : words.note_line, { id: each.id, text: each.text }));
  return [
    words.tasks_heading,
    ...(tasks.length > 0 ? tasks : [words.no_tasks]),
    words.notes_heading,
    ...(notes.length > 0 ? notes : [words.no_notes]),
  ].join("\n");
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

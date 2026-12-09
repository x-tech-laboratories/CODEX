// Undoing a change the assistant applied, by approval or at the auto level, through History: as the change is made, the
// nodes it touched are noted with the version each had before and the one it made; undoing restores the version before,
// or removes a node the change made, for as long as nothing has changed them since. A change History keeps nothing of,
// such as a refresh, cannot be undone, nor can one made to a context before contexts became nodes.

// ── Imports ──────────────────────────────────────────────────────────────────

import { conversation_collector } from "../conversations/model.ts";
import { eq } from "@x-tech-laboratories/x-app/drizzle";
import type { SqlDatabase } from "@x-tech-laboratories/x-app/sql";

import type { ChangeUndo, ConversationMessage, ToolCallRecord } from "../conversations/model.ts";
import { entries } from "../entries/schema.ts";
import { calls_with_paths } from "../conversations/messages.ts";
import { drizzle_of } from "../feature.ts";
import { history_of, type Snapshot } from "../history/store.ts";

// ── Noting ───────────────────────────────────────────────────────────────────

// The kinds of item a change can be undone on; a step of no kind is a context's, as every step was before entries.
const undoable_kinds = ["context", "entry"] as const;
type UndoKind = (typeof undoable_kinds)[number];

function versions_of(kind: string): string {
  return `${kind}_history_versions`;
}

type Step = ChangeUndo["steps"][number];

function kind_of(step: Step): UndoKind {
  return step.kind === "entry" ? "entry" : "context";
}

// Where History stood just before a change: its last version of each kind on this device, and when.
export interface ChangeMark {
  last_ids: Record<string, number>;
  at: string;
}

export function mark_before_change(database: SqlDatabase): ChangeMark {
  const last_ids: Record<string, number> = {};
  for (const kind of undoable_kinds) {
    const row = database.prepare(`SELECT COALESCE(MAX(id), 0) AS last_id FROM ${versions_of(kind)}`).get() as { last_id: number };
    last_ids[kind] = Number(row.last_id);
  }
  return { last_ids, at: new Date().toISOString() };
}

// The newest version of an item up to a point, by its uid; null when it had none.
function newest_version(database: SqlDatabase, kind: UndoKind, item_id: string, up_to_id = Number.MAX_SAFE_INTEGER): string | null {
  const row = database.prepare(`SELECT uid FROM ${versions_of(kind)} WHERE item_id = ? AND id <= ? ORDER BY changed_at DESC, id DESC LIMIT 1`).get(item_id, up_to_id) as { uid: string } | undefined;
  return row?.uid ?? null;
}

// This device's sync site, matching X-App History's `site` column; empty when sync has not run.
function local_site(database: SqlDatabase): string {
  try {
    return (database.prepare("SELECT site FROM sync_state").get() as { site?: string } | undefined)?.site ?? "";
  } catch {
    return "";
  }
}

// What a change made, once History recorded it: each context and entry it touched on this device, with the version
// before and the one it made (synced versions from other devices are never swept in).
export function undo_of_change(database: SqlDatabase, mark: ChangeMark, summary: string): ChangeUndo {
  const steps: Step[] = [];
  const site = local_site(database);
  for (const kind of undoable_kinds) {
    const last_id = mark.last_ids[kind] ?? 0;
    const made = database.prepare(`SELECT item_id, uid FROM ${versions_of(kind)} WHERE id > ? AND changed_at >= ? AND site = ? ORDER BY id`).all(last_id, mark.at, site) as { item_id: string; uid: string }[];
    const latest = new Map<string, string>();
    for (const row of made) latest.set(row.item_id, row.uid);
    // A conversation's node follows the conversation, whose own lifecycle undoing a call leaves alone.
    for (const [item_id, uid] of latest) if (!item_id.startsWith(`${conversation_collector}:`)) steps.push({ item_id, made: uid, before: newest_version(database, kind, item_id, last_id), ...(kind === "context" ? {} : { kind }) });
  }
  return { summary, steps };
}

// ── Checking ─────────────────────────────────────────────────────────────────

export type UndoState = "possible" | "undone" | "impossible";

export interface ChangeUndoState {
  message_id: string;
  call_id: string;
  state: UndoState;
  // Why it cannot be undone, in plain words; empty otherwise.
  reason: string;
}

function snapshot_of(database: SqlDatabase, item_kind: UndoKind, uid: string): { item_id: string; kind: string; snapshot: Snapshot } | null {
  const row = database.prepare(`SELECT item_id, kind, snapshot FROM ${versions_of(item_kind)} WHERE uid = ?`).get(uid) as { item_id: string; kind: string; snapshot: string } | undefined;
  return row ? { item_id: row.item_id, kind: row.kind, snapshot: JSON.parse(row.snapshot) as Snapshot } : null;
}

// An item's own rows: a context's without its links (an older version's of the old graph too), which the user and other entries may change without
// touching the context, and which restoring it leaves in place; an entry's with its links, which restore with it.
function own_rows(kind: UndoKind, snapshot: Snapshot): string {
  if (kind === "entry") return JSON.stringify(snapshot);
  const { graph_links: _graph_links, entry_links: _entry_links, ...rest } = snapshot;
  return JSON.stringify(rest);
}

function name_in(snapshot: Snapshot | undefined): string {
  return String(snapshot?.contexts?.[0]?.name ?? snapshot?.entries?.[0]?.title ?? "A node");
}

// Whether undoing is still possible, and why not when it is not.
export function undo_state(database: SqlDatabase, call: ToolCallRecord): { state: UndoState; reason: string } {
  if (call.undo?.undone_at) return { state: "undone", reason: "" };
  if (!call.undo) return { state: "impossible", reason: "Made before undoing was recorded; History keeps its versions to restore by hand." };
  if (call.undo.steps.length === 0) return { state: "impossible", reason: "It changed nothing History keeps, such as what a refresh found, so it cannot be undone." };
  if (call.undo.steps.some((step) => kind_of(step) === "context")) return { state: "impossible", reason: "It changed a context before contexts became notes in the tree; History keeps its versions to restore by hand." };
  for (const step of call.undo.steps) {
    const kind = kind_of(step);
    const made = snapshot_of(database, kind, step.made);
    if (!made) return { state: "impossible", reason: "History no longer keeps the versions this change made." };
    const newest = newest_version(database, kind, step.item_id);
    const now = newest ? snapshot_of(database, kind, newest) : null;
    // A version with the same rows counts as unchanged, such as one an undo of a later change restored, unless one of them is a deletion.
    const unchanged = newest === step.made || (now !== null && (now.kind === "deleted") === (made.kind === "deleted") && own_rows(kind, now.snapshot) === own_rows(kind, made.snapshot));
    if (!unchanged) return { state: "impossible", reason: `${name_in(made.snapshot)} has changed since, so undoing this would undo that too.` };
    if (step.before && !snapshot_of(database, kind, step.before)) return { state: "impossible", reason: "History no longer keeps the version from before this change." };
  }
  return { state: "possible", reason: "" };
}

// Every applied change in a conversation's messages, a specialist's by its id path under its ask, with whether it can
// still be undone.
export function undo_states(database: SqlDatabase, messages: ConversationMessage[]): ChangeUndoState[] {
  return messages.flatMap((message) =>
    calls_with_paths(message.tool_calls)
      .filter(({ call }) => call.applied_by && call.outcome === "ran")
      .map(({ path, call }) => ({ message_id: message.id, call_id: path, ...undo_state(database, call) })),
  );
}

// ── Undoing ──────────────────────────────────────────────────────────────────

// Puts each node the change touched back as it was before: one it made is removed, the rest restored, a parent before
// what sits under it, so each comes back in its place.
export function undo_steps(database: SqlDatabase, undo: ChangeUndo, remove: (kind: UndoKind, id: string) => void): void {
  const exists = (id: string) => drizzle_of(database).select({ id: entries.id }).from(entries).where(eq(entries.id, id)).get() !== undefined;
  const steps = undo.steps.filter((step) => kind_of(step) === "entry");
  for (const step of steps.filter((each) => each.before === null)) if (exists(step.item_id)) remove("entry", step.item_id);
  const history = history_of("entry");
  const parent_of = (step: Step) => (snapshot_of(database, "entry", step.before!)?.snapshot.entry_parents ?? []).find((row) => Number(row.is_home) === 1)?.parent_id;
  let waiting = steps.filter((each) => each.before !== null);
  while (waiting.length > 0) {
    const ready = waiting.filter((step) => !waiting.some((other) => other.item_id === parent_of(step)));
    const batch = ready.length > 0 ? ready : waiting;
    for (const step of batch) history.restore(database, step.before!);
    waiting = waiting.filter((step) => !batch.includes(step));
  }
}

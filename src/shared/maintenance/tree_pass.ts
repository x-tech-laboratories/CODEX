// Background tree pass: files unfiled items and leaf nodes into clear matching branches, removes redundant clones, and
// narrows overcrowded nodes by grouping items into a narrower child note. Applies changes directly when policy allows
// "background" (recording an undoable pass_changes row with before/after branches), and proposes the rest.

// ── Imports ──────────────────────────────────────────────────────────────────

import { and, desc, eq, ne } from "@x-tech-laboratories/x-app/drizzle";
import type { SqlDatabase } from "@x-tech-laboratories/x-app/sql";

import { content_words, shared_words } from "../blueprints/recall.ts";
import { global_context_id } from "../contexts/model.ts";
import { get_node_path } from "../contexts/nodes.ts";
import { add_context, add_node_parent, filed_under, move_context, move_item, remove_context, remove_node_parent } from "../contexts/records.ts";
import { check_tree_shape, list_unfiled } from "../contexts/shape.ts";
import { tree_nodes } from "../contexts/tree.ts";
import { item_type } from "../entries/model.ts";
import { entries } from "../entries/schema.ts";
import { drizzle_of, new_id } from "../feature.ts";
import { maintenance_conversation_id } from "../jobs/model.ts";
import type { Proposal } from "../policy/model.ts";
import { level_of } from "../policy/policy.ts";
import { add_proposal, list_proposals_of } from "../policy/proposals.ts";
import type { BackgroundPassReview, PassChange, PassChangeKind, PassWaitingItem } from "./model.ts";
import { pass_changes } from "./schema.ts";
import { count_words, done, type MaintenanceJob } from "./work.ts";

// ── Branch labels ────────────────────────────────────────────────────────────

// Full home path of a node as "Global › A › B", falling back to its id if missing.
export function branch_label(database: SqlDatabase, node_id: string): string {
  try {
    return get_node_path(database, node_id).map((step) => step.name).join(" › ");
  } catch {
    return node_id;
  }
}

function node_title(database: SqlDatabase, node_id: string): string {
  const row = drizzle_of(database).select({ title: entries.title }).from(entries).where(eq(entries.id, node_id)).get();
  return row?.title ?? node_id;
}

// Computes before/after branch strings for a waiting proposal that changes the tree, or empty strings if not a tree move.
export function proposal_branches(database: SqlDatabase, proposal: Proposal): { before_branch: string; after_branch: string } {
  const args = proposal.arguments;
  const str = (key: string) => (typeof args[key] === "string" ? args[key] : "");
  if (proposal.method === "move_item") {
    const from = str("from_context_id") || global_context_id;
    const to = str("to_context_id");
    return { before_branch: branch_label(database, from), after_branch: to ? branch_label(database, to) : "" };
  }
  if (proposal.method === "move_node" || proposal.method === "move_context") {
    const id = str("id");
    const target = str("parent_id") || global_context_id;
    const name = id ? node_title(database, id) : "";
    return { before_branch: id ? branch_label(database, id) : "", after_branch: `${branch_label(database, target)}${name ? ` › ${name}` : ""}` };
  }
  if (proposal.method === "add_node" || proposal.method === "add_context") {
    const parent = str("parent_id") || global_context_id;
    const name = str("name");
    return { before_branch: branch_label(database, parent), after_branch: `${branch_label(database, parent)}${name ? ` › ${name}` : ""}` };
  }
  if (proposal.method === "remove_node_parent") {
    const id = str("id");
    const parent = str("parent_id");
    return { before_branch: parent ? `${branch_label(database, parent)} › ${node_title(database, id)}` : "", after_branch: id ? branch_label(database, id) : "" };
  }
  if (proposal.method === "merge_nodes") {
    const id = str("id");
    const into = str("into_id");
    return { before_branch: id ? branch_label(database, id) : "", after_branch: into ? branch_label(database, into) : "" };
  }
  return { before_branch: "", after_branch: "" };
}

// ── Matching & clustering ────────────────────────────────────────────────────

interface TargetNode {
  id: string;
  name: string;
  words: string[];
}

function live_targets(database: SqlDatabase, exclude_ids: Set<string> = new Set()): TargetNode[] {
  const db = drizzle_of(database);
  const live = new Set(
    db
      .select({ id: tree_nodes.id })
      .from(tree_nodes)
      .where(and(eq(tree_nodes.is_archived, 0), ne(tree_nodes.type, item_type)))
      .all()
      .map((row) => row.id),
  );
  return db
    .select({ id: entries.id, title: entries.title, body: entries.body })
    .from(entries)
    .where(and(eq(entries.status, "accepted"), eq(entries.retired_at, ""), ne(entries.type, item_type)))
    .all()
    .filter((row) => row.id !== global_context_id && live.has(row.id) && !exclude_ids.has(row.id))
    .map((row) => ({ id: row.id, name: row.title, words: content_words(`${row.title} ${row.body}`) }));
}

// Returns the unique best target node when it shares at least 2 content words and beats every runner-up strictly.
function clear_target(text: string, targets: TargetNode[], exclude_id = ""): TargetNode | null {
  const words = content_words(text);
  if (words.length === 0) return null;
  const scored = targets
    .filter((target) => target.id !== exclude_id && target.words.length > 0)
    .map((target) => ({ target, score: shared_words(words, target.words) }))
    .filter((each) => each.score >= 2)
    .sort((first, second) => second.score - first.score);
  if (scored.length === 0) return null;
  if (scored.length > 1 && scored[0]!.score === scored[1]!.score) return null;
  return scored[0]!.target;
}

// Finds a clear 2-word topic cluster shared by at least 3 directly filed items under an overcrowded node.
function topic_cluster(parent_name: string, items: { id: string; title: string }[]): { label: string; item_ids: string[] } | null {
  const skip = new Set(content_words(parent_name));
  const phrases = new Map<string, { display: string; ids: string[] }>();
  for (const item of items) {
    const words = content_words(item.title).filter((word) => !skip.has(word));
    const seen = new Set<string>();
    for (let index = 0; index + 1 < words.length; index++) {
      const pair = `${words[index]!} ${words[index + 1]!}`;
      if (seen.has(pair)) continue;
      seen.add(pair);
      const existing = phrases.get(pair);
      if (existing) existing.ids.push(item.id);
      else phrases.set(pair, { display: pair[0]!.toUpperCase() + pair.slice(1), ids: [item.id] });
    }
  }
  const best = [...phrases.values()].filter((each) => each.ids.length >= 3).sort((first, second) => second.ids.length - first.ids.length)[0];
  return best ? { label: best.display, item_ids: best.ids } : null;
}

// ── Recording & Undo ─────────────────────────────────────────────────────────

type UndoPayload =
  | { kind: "move_item"; item_id: string; from_id: string; to_id: string }
  | { kind: "move_node"; node_id: string; from_parent_id: string; to_parent_id: string }
  | { kind: "remove_clone"; node_id: string; clone_parent_id: string }
  | { kind: "narrow_node"; parent_id: string; child_id: string; item_ids: string[] };

function record_change(database: SqlDatabase, values: { kind: PassChangeKind; title: string; node_id: string; before_branch: string; after_branch: string; undo: UndoPayload; run_id?: string }): string {
  const id = new_id();
  drizzle_of(database)
    .insert(pass_changes)
    .values({
      id,
      run_id: values.run_id ?? "",
      kind: values.kind,
      title: values.title,
      node_id: values.node_id,
      before_branch: values.before_branch,
      after_branch: values.after_branch,
      undo_data: JSON.stringify(values.undo),
      applied_at: new Date().toISOString(),
      undone_at: "",
    })
    .run();
  return id;
}

// Checks whether the node's history (or live row) still exists so the change remains undoable.
function has_history_or_node(database: SqlDatabase, node_id: string): boolean {
  if (database.prepare("SELECT 1 FROM entries WHERE id = ?").get(node_id) !== undefined) return true;
  try {
    return database.prepare("SELECT 1 FROM item_versions WHERE item_id = ? LIMIT 1").get(node_id) !== undefined;
  } catch {
    return false;
  }
}

// Undoes one background pass change recorded in pass_changes.
export function undo_pass_change(database: SqlDatabase, id: string): void {
  const db = drizzle_of(database);
  const row = db.select().from(pass_changes).where(eq(pass_changes.id, id)).get();
  if (!row) throw new Error(`There is no background change ${id}.`);
  if (row.undone_at) throw new Error("That change was already undone.");
  if (!has_history_or_node(database, row.node_id)) throw new Error("The node's history no longer holds this change.");
  const undo = JSON.parse(row.undo_data) as UndoPayload;
  if (undo.kind === "move_item") {
    move_item(database, undo.to_id, undo.item_id, undo.from_id);
  } else if (undo.kind === "move_node") {
    move_context(database, undo.node_id, undo.from_parent_id, null);
  } else if (undo.kind === "remove_clone") {
    add_node_parent(database, undo.node_id, undo.clone_parent_id);
  } else if (undo.kind === "narrow_node") {
    for (const item_id of undo.item_ids) {
      try {
        move_item(database, undo.child_id, item_id, undo.parent_id);
      } catch {
        // Item may already have been moved or removed by the user.
      }
    }
    if (filed_under(database, undo.child_id).length === 0) remove_context(database, undo.child_id);
  }
  db.update(pass_changes).set({ undone_at: new Date().toISOString() }).where(eq(pass_changes.id, id)).run();
}

// Returns the unified background-pass review: what was Made (undoable) and what is Waiting for you (proposals).
export function list_background_pass(database: SqlDatabase): BackgroundPassReview {
  const db = drizzle_of(database);
  const made: PassChange[] = db
    .select()
    .from(pass_changes)
    .where(eq(pass_changes.undone_at, ""))
    .orderBy(desc(pass_changes.applied_at))
    .limit(50)
    .all()
    .map((row) => ({
      id: row.id,
      run_id: row.run_id,
      kind: row.kind as PassChangeKind,
      title: row.title,
      node_id: row.node_id,
      before_branch: row.before_branch,
      after_branch: row.after_branch,
      applied_at: row.applied_at,
      undone_at: row.undone_at,
      can_undo: has_history_or_node(database, row.node_id),
    }));
  const waiting: PassWaitingItem[] = list_proposals_of(database, maintenance_conversation_id, "waiting").map((proposal) => ({
    id: proposal.id,
    summary: proposal.summary,
    method: proposal.method,
    ...proposal_branches(database, proposal),
    created_at: proposal.created_at,
    proposal,
  }));
  return { made, waiting };
}

// ── Background pass execution ────────────────────────────────────────────────

function already_proposed(waiting: Proposal[], method: string, args: Record<string, unknown>): boolean {
  const target = JSON.stringify(args);
  return waiting.some((proposal) => proposal.method === method && JSON.stringify(proposal.arguments) === target);
}

export interface TreePassSummary {
  applied: string[];
  proposed: string[];
  handled: number;
}

// Runs one background filing/narrowing pass under the action policy and budget.
export function run_tree_pass(database: SqlDatabase, limit = 25): TreePassSummary {
  const tray = list_unfiled(database);
  const unfiled_entry_ids = new Set(tray.entries.map((entry) => entry.id));
  const targets = live_targets(database, unfiled_entry_ids);
  const shape = check_tree_shape(database);
  const waiting = list_proposals_of(database, maintenance_conversation_id, "waiting");
  const applied: string[] = [];
  const proposed: string[] = [];
  let handled = 0;

  // 1. File unfiled items with a clear matching branch.
  const move_item_level = level_of(database, "move_item");
  if (move_item_level !== "restricted") {
    for (const item of tray.items) {
      if (handled >= limit) break;
      const target = clear_target(`${item.title} ${item.note}`, targets);
      if (!target) continue;
      const after = branch_label(database, target.id);
      const title = `Filed “${item.title}” under ${target.name}`;
      if (move_item_level === "background") {
        move_item(database, global_context_id, item.id, target.id);
        record_change(database, { kind: "move_item", title, node_id: target.id, before_branch: "Global", after_branch: after, undo: { kind: "move_item", item_id: item.id, from_id: global_context_id, to_id: target.id } });
        applied.push(title);
        handled++;
      } else {
        const args = { from_context_id: global_context_id, item_id: item.id, to_context_id: target.id };
        if (!already_proposed(waiting, "move_item", args)) {
          waiting.push(add_proposal(database, { conversation_id: maintenance_conversation_id, method: "move_item", arguments: args, summary: title, reason: "level", sources: [] }));
          proposed.push(title);
          handled++;
        }
      }
    }
  }

  // 2. File unfiled leaf entries sitting directly under Global.
  const move_node_level = level_of(database, "move_context");
  if (move_node_level !== "restricted") {
    for (const entry of tray.entries) {
      if (handled >= limit) break;
      const target = clear_target(`${entry.title} ${entry.line}`, targets, entry.id);
      if (!target) continue;
      const before = `Global › ${entry.title}`;
      const after = `${branch_label(database, target.id)} › ${entry.title}`;
      const title = `Moved “${entry.title}” under ${target.name}`;
      if (move_node_level === "background") {
        move_context(database, entry.id, target.id, null);
        record_change(database, { kind: "move_node", title, node_id: entry.id, before_branch: before, after_branch: after, undo: { kind: "move_node", node_id: entry.id, from_parent_id: global_context_id, to_parent_id: target.id } });
        applied.push(title);
        handled++;
      } else {
        const args = { id: entry.id, parent_id: target.id, position: null };
        if (!already_proposed(waiting, "move_node", args)) {
          waiting.push(add_proposal(database, { conversation_id: maintenance_conversation_id, method: "move_node", arguments: args, summary: title, reason: "level", sources: [] }));
          proposed.push(title);
          handled++;
        }
      }
    }
  }

  // 3. Remove redundant clones duplicating their home branch.
  const remove_clone_level = level_of(database, "remove_node_parent");
  if (remove_clone_level !== "restricted") {
    for (const issue of shape) {
      if (handled >= limit) break;
      if (issue.kind !== "redundant_clone" || !issue.clone_parent_id) continue;
      const before = `${branch_label(database, issue.clone_parent_id)} › ${issue.node_name}`;
      const after = branch_label(database, issue.node_id);
      const title = `Removed redundant clone of “${issue.node_name}” under ${issue.clone_parent_name ?? issue.clone_parent_id}`;
      if (remove_clone_level === "background") {
        remove_node_parent(database, issue.node_id, issue.clone_parent_id!);
        record_change(database, { kind: "remove_clone", title, node_id: issue.node_id, before_branch: before, after_branch: after, undo: { kind: "remove_clone", node_id: issue.node_id, clone_parent_id: issue.clone_parent_id! } });
        applied.push(title);
        handled++;
      } else {
        const args = { id: issue.node_id, parent_id: issue.clone_parent_id };
        if (!already_proposed(waiting, "remove_node_parent", args)) {
          waiting.push(add_proposal(database, { conversation_id: maintenance_conversation_id, method: "remove_node_parent", arguments: args, summary: title, reason: "level", sources: [] }));
          proposed.push(title);
          handled++;
        }
      }
    }
  }

  // 4. Narrow overcrowded nodes by creating a narrower child note for a clear cluster of items.
  const add_node_level = level_of(database, "add_context");
  if (add_node_level !== "restricted" && move_item_level !== "restricted") {
    for (const issue of shape) {
      if (handled >= limit) break;
      if (issue.kind !== "too_many_children") continue;
      const direct_items = filed_under(database, issue.node_id);
      const cluster = topic_cluster(issue.node_name, direct_items);
      if (!cluster) continue;
      const before = branch_label(database, issue.node_id);
      const after = `${before} › ${cluster.label}`;
      const title = `Made “${cluster.label}” beneath ${issue.node_name} and moved ${count_words(cluster.item_ids.length, "item", "items")} into it`;
      if (add_node_level === "background" && move_item_level === "background") {
        const child_id = add_context(database, cluster.label, issue.node_id);
        for (const item_id of cluster.item_ids) move_item(database, issue.node_id, item_id, child_id);
        record_change(database, { kind: "narrow_node", title, node_id: child_id, before_branch: before, after_branch: after, undo: { kind: "narrow_node", parent_id: issue.node_id, child_id, item_ids: cluster.item_ids } });
        applied.push(title);
        handled++;
      } else {
        const args = { name: cluster.label, parent_id: issue.node_id };
        if (!already_proposed(waiting, "add_node", args)) {
          waiting.push(add_proposal(database, { conversation_id: maintenance_conversation_id, method: "add_node", arguments: args, summary: `Create “${cluster.label}” beneath ${issue.node_name} to narrow ${cluster.item_ids.length} items`, reason: "level", sources: [] }));
          proposed.push(title);
          handled++;
        }
      }
    }
  }

  return { applied, proposed, handled };
}

// ── Maintenance job ──────────────────────────────────────────────────────────

export const file_job: MaintenanceJob = {
  check: ({ database }) => {
    const tray = list_unfiled(database);
    const targets = live_targets(database, new Set(tray.entries.map((entry) => entry.id)));
    let count = 0;
    for (const item of tray.items) if (clear_target(`${item.title} ${item.note}`, targets)) count++;
    for (const entry of tray.entries) if (clear_target(`${entry.title} ${entry.line}`, targets, entry.id)) count++;
    for (const issue of check_tree_shape(database)) {
      if (issue.kind === "redundant_clone") count++;
      else if (issue.kind === "too_many_children" && topic_cluster(issue.node_name, filed_under(database, issue.node_id))) count++;
    }
    return { count };
  },
  async run({ database, budget, signal }) {
    if (signal.aborted) return { ...done(0, [], []), changed_store: false };
    const result = run_tree_pass(database, budget.items_per_run);
    return { ...done(result.handled, result.applied, result.proposed), changed_store: result.handled > 0 };
  },
};

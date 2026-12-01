// Scores a tidy-up of the messy tree against its answer key: how many items sit under a node of the right subject,
// how many nodes that should have gone are left, whether the node that belongs in two places is under both, and
// whether the item filed twice is filed once.

// ── Imports ──────────────────────────────────────────────────────────────────

import type { ContextDetail, ContextSummary } from "../../src/shared/contexts/model.ts";
import { belongs, duplicate_groups, filed_twice, item_subjects, junk_names, two_places, type MessyTree } from "./tree.ts";

// ── The store ────────────────────────────────────────────────────────────────

export interface ScoreCalls {
  list_contexts(include_archived?: boolean): ContextSummary[];
  get_context(id: string): ContextDetail;
}

export interface Score {
  items_right: number;
  items_total: number;
  // Items of the key filed under no node at all.
  items_lost: number;
  junk_left: number;
  junk_total: number;
  duplicates_left: number;
  duplicates_total: number;
  two_places: boolean;
  filed_once: boolean;
  // Every title placed wrong, with the paths it sits under, for reading what went wrong.
  wrong: { title: string; paths: string[] }[];
}

// ── Scoring ──────────────────────────────────────────────────────────────────

export function score_tree(calls: ScoreCalls, built: MessyTree): Score {
  const nodes = calls.list_contexts(false);
  const by_id = new Map(nodes.map((node) => [node.id, node]));
  // Every name above a node and its own, through its home and every clone's parent.
  const names_of = (id: string, seen = new Set<string>()): string[] => {
    const node = by_id.get(id);
    if (!node || seen.has(id)) return [];
    seen.add(id);
    const parents = [node.parent_id, ...node.also_under].filter((each): each is string => typeof each === "string");
    return [node.name, ...parents.flatMap((parent) => names_of(parent, seen))];
  };
  const path_of = (id: string): string => {
    const names: string[] = [];
    for (let at = by_id.get(id); at; at = at.parent_id ? by_id.get(at.parent_id) : undefined) {
      names.unshift(at.name);
      if (names.length > nodes.length) break;
    }
    return names.join(" › ");
  };
  const holders = new Map<string, string[]>();
  for (const node of nodes) for (const item of calls.get_context(node.id).items) holders.set(item.title, [...(holders.get(item.title) ?? []), node.id]);

  const wrong: Score["wrong"] = [];
  let right = 0;
  let lost = 0;
  for (const [title, subject] of Object.entries(item_subjects)) {
    const under = holders.get(title) ?? [];
    if (under.length === 0) lost += 1;
    const placed = under.length > 0 && under.every((id) => belongs(subject, names_of(id))) && (title !== filed_twice || under.length === 1);
    if (placed) right += 1;
    else wrong.push({ title, paths: under.map(path_of) });
  }

  const alive = (name: string) => (built.ids.get(name) ?? []).filter((id) => by_id.has(id)).length;
  const junk_total = junk_names.reduce((sum, name) => sum + (built.ids.get(name)?.length ?? 0), 0);
  const junk_left = junk_names.reduce((sum, name) => sum + alive(name), 0);
  const duplicates_total = duplicate_groups.reduce((sum, group) => sum + group.length - 1, 0);
  const duplicates_left = duplicate_groups.reduce((sum, group) => sum + Math.max(0, group.reduce((alive_count, name) => alive_count + alive(name), 0) - 1), 0);

  const laptop = (built.ids.get(two_places.name) ?? []).map((id) => by_id.get(id)).find((node) => node !== undefined);
  const laptop_parents = laptop ? [laptop.parent_id, ...laptop.also_under].filter((each): each is string => typeof each === "string") : [];
  const two = laptop !== undefined && two_places.subjects.every((subject) => laptop_parents.some((parent) => belongs(subject, names_of(parent))));

  return {
    items_right: right,
    items_total: Object.keys(item_subjects).length,
    items_lost: lost,
    junk_left,
    junk_total,
    duplicates_left,
    duplicates_total,
    two_places: two,
    filed_once: (holders.get(filed_twice) ?? []).length === 1,
    wrong,
  };
}

// The score as lines to print.
export function score_lines(score: Score): string[] {
  return [
    `Items under the right node: ${score.items_right} of ${score.items_total}${score.items_lost > 0 ? ` (${score.items_lost} filed nowhere)` : ""}`,
    `Junk nodes left: ${score.junk_left} of ${score.junk_total}`,
    `Duplicate subject nodes left: ${score.duplicates_left} of ${score.duplicates_total}`,
    `"${two_places.name}" under both of its subjects: ${score.two_places ? "yes" : "no"}`,
    `"${filed_twice}" filed once: ${score.filed_once ? "yes" : "no"}`,
  ];
}

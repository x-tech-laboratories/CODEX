// General phased task-tree templates for long-horizon jobs so small local models start with an ordered, typed task
// tree instead of inventing multi-phase ordering from scratch.

// ── Imports ──────────────────────────────────────────────────────────────────

import { strip_harness_notes } from "./harness_verify.ts";
import type { TaskExpectation } from "./working_memory.ts";

// ── Templates ────────────────────────────────────────────────────────────────

export interface TemplateTask {
  text: string;
  expect: TaskExpectation;
}

export interface HarnessTemplate {
  id: string;
  tasks: TemplateTask[];
}

// Detects general whole-tree reorganization requests (combining organizing/tidying the tree with duplicates/junk/misplaced items).
const tree_reorg_verb = /\b(organi[sz]e|reorgani[sz]e|clean up|tidy|declutter|sort out)\b/i;
const tree_reorg_target = /\b(tree|nodes?|subjects?)\b/i;
const tree_reorg_scope = /\b(duplicate|merge|junk|misplaced|messy|catch-all)\b/i;

// Detects general single-folder/inbox item-sorting requests ("move every item in X into Y or Z").
const triage_verb = /\b(move|sort|triage|file)\b/i;
const triage_scope = /\b(every item|all items|each item)\b/i;

// Matches a user request against general phased templates; returns null when the decider should plan freely.
export function match_template(message: string): HarnessTemplate | null {
  const text = strip_harness_notes(message);
  if (!text) return null;

  if (tree_reorg_verb.test(text) && tree_reorg_target.test(text) && tree_reorg_scope.test(text)) {
    return {
      id: "tree_reorganization",
      tasks: [
        {
          text: "Inspect the whole tree with tree_read: list all nodes with their IDs, parent IDs, and item counts, and record target subject node IDs in facts.",
          expect: "read",
        },
        {
          text: "Merge duplicate subject nodes with tree (merge_nodes) so every subject exists once and keeps all items and children.",
          expect: "write",
        },
        {
          text: "Collect misplaced or duplicate-filed items from catch-all/inbox nodes with tree_read into a JSON list dataset (context_id, item_id, title) using save_as.",
          expect: "read",
        },
        {
          text: "Move each collected item to its proper subject node using map_items with apply_tool=move_item (never remove_item unless explicitly deduplicating a duplicate copy).",
          expect: "map",
        },
        {
          text: "Apply any requested multi-parent node placement (add_node_parent) and remove empty junk nodes with tree, then verify the final tree.",
          expect: "write",
        },
      ],
    };
  }

  if (triage_verb.test(text) && triage_scope.test(text)) {
    return {
      id: "inbox_triage",
      tasks: [
        {
          text: "Inspect the tree with tree_read to get the source and destination node IDs (save them in facts) and list every item in the source node as a JSON array (context_id, item_id, title) with save_as.",
          expect: "read",
        },
        {
          text: "Move every item from the stored list into the right destination node using map_items with apply_tool=move_item.",
          expect: "map",
        },
      ],
    };
  }

  return null;
}

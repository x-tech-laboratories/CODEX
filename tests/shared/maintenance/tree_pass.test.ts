// Tests for autonomous background tree filing/narrowing (run_tree_pass), undo (undo_pass_change), and unified pass review.

import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";

import { global_context_id } from "../../../src/shared/contexts/model.ts";
import { list_background_pass, run_tree_pass, undo_pass_change } from "../../../src/shared/maintenance/tree_pass.ts";
import { bind_methods, open_store } from "../../fixtures/store.ts";

function open_codex() {
  const database = new DatabaseSync(":memory:");
  open_store(database);
  return { database, calls: bind_methods(() => database, () => undefined) };
}

describe("background tree pass", () => {
  it("proposes filing when policy is proposal, and shows before/after branches in waiting list", () => {
    const { database, calls } = open_codex();
    const home = calls.add_context("Home");
    const js = calls.add_context("JavaScript class", home);
    const item = calls.add_item([global_context_id], "x-tasks", { source_id: "t1", kind: "task", title: "JavaScript class homework" });

    const first = run_tree_pass(database);
    expect(first.applied).toEqual([]);
    expect(first.proposed.length).toBe(1);

    // Running again does not duplicate the waiting proposal.
    const second = run_tree_pass(database);
    expect(second.proposed).toEqual([]);

    const review = list_background_pass(database);
    expect(review.made).toEqual([]);
    expect(review.waiting.length).toBe(1);
    expect(review.waiting[0]!.before_branch).toBe("Global");
    expect(review.waiting[0]!.after_branch).toBe("Global › Home › JavaScript class");
    expect(calls.get_context(global_context_id).items.map((each) => each.id)).toContain(item);
    expect(calls.get_context(js).items).toEqual([]);
  });

  it("files unfiled items, moves leaf entries, removes redundant clones, and narrows overcrowded nodes with full undo when policy is background", () => {
    const { database, calls } = open_codex();
    calls.set_action_level("move_item", "background");
    calls.set_action_level("move_context", "background");
    calls.set_action_level("add_context", "background");
    calls.set_action_level("remove_node_parent", "background");

    const career = calls.add_context("Career");
    const js = calls.add_context("JavaScript class", career);

    // 1. Unfiled item matching JavaScript class.
    const hw = calls.add_item([global_context_id], "x-tasks", { source_id: "hw1", kind: "task", title: "JavaScript class assignment" });
    // 2. Unfiled leaf entry matching JavaScript class.
    const notes = calls.add_entry("note", "JavaScript class notes", "Weekly lecture notes for JavaScript class.");
    // 3. Redundant clone of js under Global.
    calls.add_node_parent(js, global_context_id);
    // 4. Overcrowded node (> 25 items) with a 3-item cluster "Test monday".
    for (let i = 0; i < 23; i++) {
      calls.add_item([js], "x-tasks", { source_id: `misc-${i}`, kind: "task", title: `Topic${i} item${i}` });
    }
    const t1 = calls.add_item([js], "x-tasks", { source_id: "m1", kind: "task", title: "Test monday closures" });
    const t2 = calls.add_item([js], "x-tasks", { source_id: "m2", kind: "task", title: "Test monday promises" });
    const t3 = calls.add_item([js], "x-tasks", { source_id: "m3", kind: "task", title: "Test monday review" });

    const pass = run_tree_pass(database);
    expect(pass.applied.length).toBe(4);
    expect(pass.proposed).toEqual([]);

    const review = list_background_pass(database);
    expect(review.made.length).toBe(4);
    expect(review.made.every((change) => change.can_undo)).toBe(true);

    // Verify all 4 changes took effect.
    expect(calls.get_context(js).items.map((each) => each.id)).toContain(hw);
    expect(calls.get_context(notes).parent_id).toBe(js);
    expect(calls.get_context(js).parents.some((parent) => parent.id === global_context_id)).toBe(false);
    const narrowed = review.made.find((change) => change.kind === "narrow_node")!;
    expect(narrowed.before_branch).toBe("Global › Career › JavaScript class");
    expect(narrowed.after_branch).toContain("Global › Career › JavaScript class ›");
    const child_items = calls.get_context(narrowed.node_id).items.map((each) => each.id);
    expect(child_items).toEqual(expect.arrayContaining([t1, t2, t3]));

    // Undo every change and verify the tree returns to its prior state.
    for (const change of review.made) undo_pass_change(database, change.id);
    expect(list_background_pass(database).made).toEqual([]);
    expect(calls.get_context(global_context_id).items.map((each) => each.id)).toContain(hw);
    expect(calls.get_context(notes).parent_id).toBe(global_context_id);
    expect(calls.get_context(js).parents.some((parent) => parent.id === global_context_id)).toBe(true);
    expect(calls.get_context(js).items.map((each) => each.id)).toEqual(expect.arrayContaining([t1, t2, t3]));
  });
});

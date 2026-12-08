// Tests for autonomous background tree filing/narrowing (run_tree_pass), undo (undo_pass_change), and unified pass review.

import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";

import { global_context_id } from "../../../src/shared/contexts/model.ts";
import { branch_label, file_job, list_background_pass, proposal_branches, run_tree_pass, undo_pass_change } from "../../../src/shared/maintenance/tree_pass.ts";
import { add_proposal } from "../../../src/shared/policy/proposals.ts";
import { maintenance_conversation_id } from "../../../src/shared/jobs/model.ts";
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
    expect(() => undo_pass_change(database, review.made[0]!.id)).toThrow(/already undone/);
    expect(() => undo_pass_change(database, "no-such-id")).toThrow(/no background change/);
    expect(calls.get_context(global_context_id).items.map((each) => each.id)).toContain(hw);
    expect(calls.get_context(notes).parent_id).toBe(global_context_id);
    expect(calls.get_context(js).parents.some((parent) => parent.id === global_context_id)).toBe(true);
    expect(calls.get_context(js).items.map((each) => each.id)).toEqual(expect.arrayContaining([t1, t2, t3]));
  });

  it("computes branch diffs for all tree proposal types, proposes clones/narrowing, and runs via file_job", async () => {
    const { database, calls } = open_codex();
    const a = calls.add_context("Alpha");
    const b = calls.add_context("Beta", a);
    calls.add_node_parent(b, global_context_id);
    for (let i = 0; i < 23; i++) calls.add_item([b], "x-tasks", { source_id: `u-${i}`, kind: "task", title: `Unique${i} entry${i}` });
    calls.add_item([b], "x-tasks", { source_id: "c1", kind: "task", title: "Database migration alpha" });
    calls.add_item([b], "x-tasks", { source_id: "c2", kind: "task", title: "Database migration beta" });
    calls.add_item([b], "x-tasks", { source_id: "c3", kind: "task", title: "Database migration gamma" });

    // Check file_job.check + aborted run + normal run under default proposal levels.
    const budget = { runs_per_day: 1, items_per_run: 10, seconds_per_run: 30, model_calls_per_day: 0, tokens_per_day: 0, web_requests_per_run: 0 };
    const used = { runs: 0, items: 0, model_calls: 0, tokens: 0 };
    const ctx = { database, index: database, budget, used, device: "test", signal: new AbortController().signal, now: Date.now() };
    expect((await file_job.check(ctx)).count).toBeGreaterThanOrEqual(2);
    const aborted = new AbortController();
    aborted.abort();
    expect((await file_job.run({ ...ctx, signal: aborted.signal })).items).toBe(0);
    const ran = await file_job.run(ctx);
    expect(ran.proposed.length).toBeGreaterThanOrEqual(2);

    // Verify proposal_branches across add_node, remove_node_parent, merge_nodes, and non-tree methods.
    const review = list_background_pass(database);
    expect(review.waiting.some((item) => item.method === "remove_node_parent" && item.before_branch.includes("Beta"))).toBe(true);
    expect(review.waiting.some((item) => item.method === "add_node" && item.after_branch.includes("Database migration"))).toBe(true);
    const merge_prop = add_proposal(database, { conversation_id: maintenance_conversation_id, method: "merge_nodes", arguments: { id: b, into_id: a }, summary: "Merge Beta into Alpha", reason: "level", sources: [] });
    expect(proposal_branches(database, merge_prop)).toEqual({ before_branch: "Global › Alpha › Beta", after_branch: "Global › Alpha" });
    const other_prop = add_proposal(database, { conversation_id: maintenance_conversation_id, method: "set_guidance", arguments: { target: "global", guidance: "Short" }, summary: "Set guidance", reason: "level", sources: [] });
    expect(proposal_branches(database, other_prop)).toEqual({ before_branch: "", after_branch: "" });

    // Missing node falls back to id; tie between two targets is skipped; restricted policy skips all actions.
    expect(branch_label(database, "missing-node-id")).toBe("missing-node-id");
    const t_a = calls.add_context("Solar panel array", a);
    const t_b = calls.add_context("Solar panel inverter", a);
    calls.add_item([global_context_id], "x-tasks", { source_id: "tie1", kind: "task", title: "Solar panel quote" });
    calls.set_action_level("move_item", "background");
    expect(run_tree_pass(database).applied).toEqual([]);
    expect(calls.get_context(t_a).items).toEqual([]);
    expect(calls.get_context(t_b).items).toEqual([]);

    calls.set_action_level("move_item", "restricted");
    calls.set_action_level("move_context", "restricted");
    calls.set_action_level("remove_node_parent", "restricted");
    calls.set_action_level("add_context", "restricted");
    expect(run_tree_pass(database).handled).toBe(0);
  });
});

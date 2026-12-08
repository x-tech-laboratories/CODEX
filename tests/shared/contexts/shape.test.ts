// Tests for the unfiled tray (list_unfiled) and deterministic tree shape checks (check_tree_shape).

import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";

import { global_context_id } from "../../../src/shared/contexts/model.ts";
import { check_tree_shape, list_unfiled } from "../../../src/shared/contexts/shape.ts";
import { screen_result } from "../../../src/shared/privacy/results.ts";
import type { Screen } from "../../../src/shared/privacy/screen.ts";
import { bind_methods, open_store } from "../../fixtures/store.ts";

function open_codex() {
  const database = new DatabaseSync(":memory:");
  open_store(database);
  return { database, calls: bind_methods(() => database, () => undefined) };
}

function hosted_screen(allowed: string[] = []): Screen {
  return {
    is_hosted: true,
    mark_of: (collector) => ({ send_to_hosted: allowed.includes(collector), trusted: false }),
    label_of: (collector) => collector,
    collectors: ["x-tasks", "trilium"],
    included: new Map(),
    withheld: new Map(),
  };
}

describe("unfiled tray", () => {
  it("lists items filed only under Global and leaf entries directly under Global, excluding guidance and folders with children", () => {
    const { database, calls } = open_codex();
    const home = calls.add_context("Home");
    const kitchen = calls.add_context("Kitchen", home);
    const loose_note = calls.add_entry("note", "Loose note", "Floating directly under Global.");
    const loose_entity = calls.add_entry("entity", "Alex", "Friend", { kind: "person" });
    calls.set_guidance("global", "Keep answers short.", "instruction");

    const unfiled_item = calls.add_item([global_context_id], "x-tasks", { source_id: "t1", kind: "task", title: "Buy milk" });
    const filed_both = calls.add_item([global_context_id, kitchen], "x-tasks", { source_id: "t2", kind: "task", title: "Clean oven" });
    const filed_deep = calls.add_item([kitchen], "trilium", { source_id: "n1", kind: "note", title: "Recipes" });

    const tray = list_unfiled(database);
    expect(tray.items.map((item) => item.id)).toEqual([unfiled_item]);
    expect(tray.items.map((item) => item.id)).not.toContain(filed_both);
    expect(tray.items.map((item) => item.id)).not.toContain(filed_deep);

    // Home has child Kitchen so it is a subject branch, not an unfiled leaf; guidance under Global is intentional.
    expect(tray.entries.map((entry) => entry.id)).toEqual(expect.arrayContaining([loose_note, loose_entity]));
    expect(tray.entries.map((entry) => entry.id)).not.toContain(home);
    expect(tray.entries.every((entry) => entry.type !== "guidance")).toBe(true);

    // Moving an item or entry into a narrower node clears it from the tray.
    calls.move_item(global_context_id, unfiled_item, kitchen);
    calls.move_context(loose_note, home, null);
    const after = list_unfiled(database);
    expect(after.items).toEqual([]);
    expect(after.entries.map((entry) => entry.id)).not.toContain(loose_note);
  });

  it("screens unfiled tray items and sourced entries for hosted engines", () => {
    const { database, calls } = open_codex();
    const allowed_item = calls.add_item([global_context_id], "x-tasks", { source_id: "t1", kind: "task", title: "Public task" });
    const private_item = calls.add_item([global_context_id], "trilium", { source_id: "n1", kind: "note", title: "Private note" });
    const raw = list_unfiled(database);
    const screened = screen_result(database, hosted_screen(["x-tasks"]), "list_unfiled", [], raw);
    const value = screened.value as typeof raw;
    expect(value.items.map((item) => item.id)).toEqual([allowed_item]);
    expect(value.items.map((item) => item.id)).not.toContain(private_item);
  });
});

describe("tree shape checks", () => {
  it("flags overcrowded nodes, redundant clones duplicating their home branch, and empty note branches", () => {
    const { database, calls } = open_codex();
    const work = calls.add_context("Work");
    const sub1 = calls.add_context("Project A", work);
    const sub2 = calls.add_context("Project B", work);
    const sub3 = calls.add_context("Project C", work);
    // File an item under sub1 so Work and Project A are non-empty.
    calls.add_item([sub1], "x-tasks", { source_id: "t1", kind: "task", title: "Ship release" });

    // Empty branch: EmptyRoot -> EmptyChild (should flag only EmptyRoot, not both).
    const empty_root = calls.add_context("EmptyRoot");
    const empty_child = calls.add_context("EmptyChild", empty_root);

    // Redundant clone: sub1's home is Work, cloning it under Global duplicates its ancestor branch.
    calls.add_node_parent(sub1, global_context_id);

    const issues = check_tree_shape(database, { max_children: 2, max_items: 5 });

    // 1. Overcrowded: Work has 3 children > limit 2.
    const crowded = issues.filter((issue) => issue.kind === "too_many_children");
    expect(crowded.map((issue) => issue.node_id)).toEqual([work]);
    expect(crowded[0]!.children).toBe(3);

    // 2. Redundant clone: sub1 cloned under Global while its home is under Work -> Global.
    const clones = issues.filter((issue) => issue.kind === "redundant_clone");
    expect(clones.map((issue) => issue.node_id)).toEqual([sub1]);
    expect(clones[0]!.clone_parent_id).toBe(global_context_id);
    expect(clones[0]!.home_parent_id).toBe(work);

    // 3. Empty branches: EmptyRoot (not EmptyChild), Project B, and Project C.
    const empty = issues.filter((issue) => issue.kind === "empty_branch").map((issue) => issue.node_id);
    expect(empty).toContain(empty_root);
    expect(empty).not.toContain(empty_child);
    expect(empty).toContain(sub2);
    expect(empty).toContain(sub3);
    expect(empty).not.toContain(work);
    expect(empty).not.toContain(sub1);
  });
});

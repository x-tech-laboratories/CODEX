// The messy tree eval's builder and scorer, without a model: the tree as built scores as messy, and tidying it with the
// store's own calls raises the score where the answer key says it should.

import { DatabaseSync } from "node:sqlite";

import { describe, expect, it } from "vitest";

import { score_lines, score_tree } from "../../evals/messy_tree/score.ts";
import { build_messy_tree } from "../../evals/messy_tree/tree.ts";
import { bind_methods, open_store } from "../fixtures/store.ts";

function built() {
  const database = new DatabaseSync(":memory:");
  open_store(database);
  const calls = bind_methods(() => database, () => undefined);
  return { calls, tree: build_messy_tree(calls) };
}

describe("the messy tree", () => {
  it("is built through the store's own calls and scores as messy", () => {
    const { calls, tree } = built();
    expect(tree.items).toBe(56);
    const score = score_tree(calls, tree);
    expect(score).toMatchObject({ items_right: 15, items_total: 56, items_lost: 0, junk_left: 14, junk_total: 14, duplicates_left: 4, duplicates_total: 4, two_places: false, filed_once: false });
    expect(score_lines(score)[0]).toBe("Items under the right node: 15 of 56");
  });

  it("scores a tidy-up made with the tree's calls", () => {
    const { calls, tree } = built();
    const id = (name: string) => tree.ids.get(name)![0]!;
    calls.merge_nodes(id("Vehicle"), id("Car"));
    calls.merge_nodes(id("Uni"), id("University stuff"));
    calls.merge_nodes(id("School"), id("University stuff"));
    calls.rename_node(id("University stuff"), "University");
    for (const name of ["Old", "Archive maybe", "Later", "???"]) calls.remove_node(id(name));
    calls.add_node_parent(id("New laptop"), id("University stuff"));
    const misc = calls.list_node_items(id("Misc"), 0, 50).items;
    const closures = misc.find((item) => item.title === "JS: practise closures")!;
    calls.remove_item(id("Home renovation"), closures.id);
    for (const item of misc.filter((each) => /car|MOT/i.test(each.title))) calls.move_item(id("Misc"), item.id, id("Car"));
    calls.move_item(id("Misc"), closures.id, id("University stuff"));

    const score = score_tree(calls, tree);
    expect(score).toMatchObject({ items_right: 19, junk_left: 10, duplicates_left: 1, two_places: true, filed_once: true });
  });
});

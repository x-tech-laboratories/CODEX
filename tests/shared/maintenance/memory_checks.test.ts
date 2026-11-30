// The reference and restatement checks: a reference whose item is gone is marked not found, one whose entry repeats the
// item's state, a date or a run of its words is marked with what it repeats, and a reference to an item CODEX keeps no
// pointer to is left not checked. Each writes only when what it found changed.

import { DatabaseSync } from "node:sqlite";

import { afterEach, describe, expect, it } from "vitest";

import { wait_for_runs } from "../../../src/shared/conversations/run.ts";
import { use_host } from "../../../src/shared/host.ts";
import { maintenance_jobs, type MaintenanceBudget } from "../../../src/shared/maintenance/model.ts";
import { copied_words, found_now, reference_findings, reference_job, restated, restatement_findings, restatement_job } from "../../../src/shared/maintenance/memory_checks.ts";
import type { JobContext } from "../../../src/shared/maintenance/work.ts";
import { open_index } from "../../../src/shared/search/index_tables.ts";
import { start_fixture, type Fixture } from "../../fixtures/assistant_fixture.ts";

afterEach(async () => {
  await wait_for_runs();
  use_host({ assistant: null });
});

function context_of(fixture: Fixture, budget: Partial<MaintenanceBudget> = {}, index: DatabaseSync | null = null): JobContext {
  return {
    database: fixture.database,
    index: index ?? (null as unknown as DatabaseSync),
    now: Date.now(),
    signal: new AbortController().signal,
    budget: { ...maintenance_jobs.references.default_budget, ...budget },
    used: { runs: 0, items: 0, model_calls: 0, tokens: 0 },
    device: "test",
  };
}

// A note about a task kept in a context, and a note CODEX keeps no pointer to.
function cleaning_of(fixture: Fixture, body = "The user tidies the apartment daily; the task is in X-Tasks.") {
  const home = fixture.calls.add_context("Home");
  const task = fixture.calls.add_item([home], "x-tasks", { source_id: "t1", kind: "task", title: "Apartment cleaning", snippet: "Vacuum the hallway and wipe the kitchen counters before the guests arrive on Friday", status: "open", uri: "x-tasks://task/t1" });
  const note_id = fixture.calls.add_entry("note", "Apartment cleaning", body);
  fixture.calls.add_entry_reference(note_id, task, "the task and its subtasks");
  fixture.calls.add_entry_reference(note_id, "trilium:n1", "notes on supplies");
  return { home, task, note_id };
}

function reference_to(fixture: Fixture, note_id: string, item_id: string) {
  return fixture.calls.get_entry(note_id).references.find((reference) => reference.item_id === item_id)!;
}

describe("the reference check", () => {
  it("reads found from the item CODEX keeps, and leaves an item it keeps no pointer to not checked", () => {
    expect(found_now(undefined)).toBeNull();
    expect(found_now({ status: "missing" } as never)).toBe(0);
    expect(found_now({ status: "done" } as never)).toBe(1);
  });

  it("marks a referenced item found, then gone once its app no longer has it, writing only on a change", async () => {
    const fixture = start_fixture();
    const { task, note_id } = cleaning_of(fixture);
    expect(reference_job.check(context_of(fixture))).toEqual({ count: 1 });

    const first = await reference_job.run(context_of(fixture));
    expect(first).toMatchObject({ items: 1, applied: [], changed_store: true });
    expect(first.note).toBe("1 reference was not checked: CODEX keeps no pointer to its item.");
    expect(reference_to(fixture, note_id, task)).toMatchObject({ found: true });
    expect(reference_to(fixture, note_id, task).checked_at).not.toBe("");
    expect(reference_to(fixture, note_id, "trilium:n1")).toMatchObject({ found: null, checked_at: "" });
    expect(reference_findings(fixture.database).changed).toEqual([]);

    fixture.database.prepare("UPDATE items SET status = 'missing' WHERE id = ?").run(task);
    const second = await reference_job.run(context_of(fixture));
    expect(second.applied).toEqual(["Flagged 1 entry referencing 1 item gone from its app."]);
    expect(reference_to(fixture, note_id, task)).toMatchObject({ found: false });
  });

  it("leaves retired and rejected entries out, and keeps to its budget", async () => {
    const fixture = start_fixture();
    const { note_id } = cleaning_of(fixture);
    const other = fixture.calls.add_entry("note", "Garden", "Where the seed orders are.");
    const home = fixture.calls.list_contexts().find((context) => context.name === "Home")!.id;
    fixture.calls.add_entry_reference(other, fixture.calls.add_item([home], "x-tasks", { source_id: "t2", kind: "task", title: "Order seeds" }));
    const run = await reference_job.run(context_of(fixture, { items_per_run: 1 }));
    expect(run.items).toBe(1);
    expect(run.note).toContain("1 reference waits for the next run.");

    fixture.calls.retire_entry(other);
    fixture.calls.retire_entry(note_id);
    expect(reference_job.check(context_of(fixture))).toEqual({ count: 0 });
  });
});

describe("the restatement check", () => {
  const item = { status: "done", detail: { due: "2026-12-01T08:00:00Z" }, text: "Vacuum the hallway and wipe the kitchen counters before the guests arrive on Friday" };

  it("names the state, a date and a run of words the body repeats, and nothing for a body that only points", () => {
    expect(restated("The user tidies the apartment daily; the task is in X-Tasks.", item)).toBe("");
    expect(restated("Cleaning is done.", item)).toBe("its state “done”");
    expect(restated("Undone things stay.", item)).toBe("");
    expect(restated("It is due 2026-12-01.", item)).toBe("the date 2026-12-01");
    expect(restated("Remember: vacuum the hallway and wipe the kitchen counters before guests.", item)).toBe("its words “vacuum the hallway and wipe the kitchen counters before”");
    expect(restated("Status: done, since 2026-12-01.", item)).toBe("its state “done”; the date 2026-12-01");
    expect(restated("Done by 2026-12-01.", item)).toBe("the date 2026-12-01");
    expect(restated("Get it done early so the guests are happy.", item)).toBe("");
    expect(restated("Apartment cleaning, done every week.", { ...item, title: "Apartment cleaning" })).toBe("its state “done”");
    expect(restated("It is missing.", { ...item, status: "missing" })).toBe("");
    expect(copied_words).toBe(8);
  });

  it("flags a reference whose entry repeats its item, clears it once trimmed, and compares with the index's text", async () => {
    const fixture = start_fixture();
    const { task, note_id } = cleaning_of(fixture, "Vacuum the hallway and wipe the kitchen counters before the guests arrive. It is open.");
    expect(restatement_job.check(context_of(fixture))).toEqual({ count: 1 });
    const first = await restatement_job.run(context_of(fixture));
    expect(first.applied).toEqual(["Flagged 1 entry repeating what an item it references holds, for you to trim."]);
    expect(first.note).toBe("1 reference was not compared: CODEX keeps no pointer to its item.");
    expect(reference_to(fixture, note_id, task).restates).toBe("its state “open”; its words “vacuum the hallway and wipe the kitchen counters before the guests arrive”");
    expect(reference_to(fixture, note_id, "trilium:n1").restates).toBe("");

    fixture.calls.change_entry(note_id, { body: "The user tidies the apartment daily." });
    const second = await restatement_job.run(context_of(fixture));
    expect(second).toMatchObject({ items: 1, applied: [] });
    expect(reference_to(fixture, note_id, task).restates).toBe("");

    // Text the index read from the item's app counts as the item's too.
    const index = new DatabaseSync(":memory:");
    open_index(index);
    index.prepare("INSERT INTO docs (key, kind, ref_id, title, body, content, text_hash, indexed_at) VALUES (?, 'item', ?, '', '', ?, '', '')").run(`item:${task}`, task, "Supplies: one bottle of vinegar and two cloths kept under the sink");
    fixture.calls.change_entry(note_id, { body: "One bottle of vinegar and two cloths kept under the sink." });
    expect(restatement_findings(fixture.database, index).changed.map((each) => each.restates)).toEqual(["its words “one bottle of vinegar and two cloths kept under the sink”"]);
    expect(restatement_findings(fixture.database, null).changed).toEqual([]);
  });
});

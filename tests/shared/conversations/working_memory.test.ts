// The assistant's working memory: a task tree with notes and decisions, changed one thing at a time, each change giving
// back the whole state; kept with its conversation, read back leniently, and written out for the model as text.
import { describe, expect, it } from "vitest";

import { add_conversation_record } from "../../../src/shared/conversations/records.ts";
import {
  add_note,
  add_task,
  ancestors_of,
  change_note,
  change_task,
  check_task_scope,
  clear_memory,
  current_task,
  deepest,
  empty_memory,
  inspect_task_space,
  is_in_scope,
  most_notes,
  most_tasks,
  parse_working_memory,
  remove_note,
  remove_task,
  set_task_status,
  working_memory_text,
  type WorkingMemory,
} from "../../../src/shared/conversations/working_memory.ts";
import { start_fixture } from "../../fixtures/assistant_fixture.ts";

function ids(memory: WorkingMemory): string[] {
  return memory.tasks.map((each) => `${each.parent ?? "-"}>${each.id}`);
}

// t1 with t2 and t3 beneath it, then t4 at the top.
function sample(): WorkingMemory {
  let memory = add_task(empty_memory(), { text: "Plan the trip" });
  memory = add_task(memory, { text: "Book the train", parent: "t1" });
  memory = add_task(memory, { text: "Book the hotel", parent: "t1" });
  return add_task(memory, { text: "Tell the user" });
}

describe("tasks", () => {
  it("adds tasks with fresh ids, laid out as a walk of the tree", () => {
    const memory = sample();
    expect(ids(memory)).toEqual(["->t1", "t1>t2", "t1>t3", "->t4"]);
    expect(memory.tasks[0]).toEqual({ id: "t1", parent: null, text: "Plan the trip", status: "todo", note: "" });
    expect(memory.next_task).toBe(5);
  });

  it("puts a task right after the sibling named", () => {
    const memory = add_task(sample(), { text: "Check dates", parent: "t1", after: "t2", status: "doing", note: "first" });
    expect(ids(memory)).toEqual(["->t1", "t1>t2", "t1>t5", "t1>t3", "->t4"]);
    expect(memory.tasks[2]).toMatchObject({ status: "doing", note: "first" });
    expect(ids(add_task(sample(), { text: "Between", after: "t1" }))).toEqual(["->t1", "t1>t2", "t1>t3", "->t5", "->t4"]);
  });

  it("refuses in plain words what cannot be done", () => {
    expect(() => add_task(sample(), { text: "  " })).toThrow("needs its text");
    expect(() => add_task(sample(), { text: "x", parent: "t9" })).toThrow("There is no task t9; the tasks are t1, t2, t3, t4.");
    expect(() => add_task(sample(), { text: "x", after: "t2" })).toThrow("not beneath the same parent");
    expect(() => add_task(sample(), { text: "x", status: "busy" })).toThrow("A status is one of");
    let deep = empty_memory();
    for (let level = 0; level < deepest; level++) deep = add_task(deep, { text: `level ${level}`, parent: level ? `t${level}` : null });
    expect(() => add_task(deep, { text: "too deep", parent: `t${deepest}` })).toThrow(`at most ${deepest} levels`);
    let full = empty_memory();
    for (let count = 0; count < most_tasks; count++) full = add_task(full, { text: `task ${count}` });
    expect(() => add_task(full, { text: "one more" })).toThrow(`at most ${most_tasks} tasks`);
  });

  it("changes text, status and note, and moves a task with what is beneath it", () => {
    let memory = change_task(sample(), "t2", { text: "Book the night train", status: "done", note: "booked" });
    expect(memory.tasks[1]).toMatchObject({ text: "Book the night train", status: "done", note: "booked" });
    memory = change_task(memory, "t1", { parent: "t4" });
    expect(ids(memory)).toEqual(["->t4", "t4>t1", "t1>t2", "t1>t3"]);
    memory = change_task(memory, "t3", { parent: null });
    expect(ids(memory)).toEqual(["->t4", "t4>t1", "t1>t2", "->t3"]);
    expect(() => change_task(memory, "t4", { parent: "t2" })).toThrow("cannot go beneath itself");
    expect(() => change_task(memory, "t4", { text: "" })).toThrow("needs its text");
  });

  it("sets a status with or without a note", () => {
    const memory = set_task_status(sample(), "t2", "failed", "no seats");
    expect(memory.tasks[1]).toMatchObject({ status: "failed", note: "no seats" });
    expect(set_task_status(memory, "t2", "todo").tasks[1]).toMatchObject({ status: "todo", note: "no seats" });
    expect(() => set_task_status(memory, "t2", "nope")).toThrow("A status is one of");
  });

  it("removes a task with everything beneath it and never reuses its id", () => {
    const memory = remove_task(sample(), "t1");
    expect(ids(memory)).toEqual(["->t4"]);
    expect(add_task(memory, { text: "again" }).tasks.at(-1)!.id).toBe("t5");
  });
});

describe("notes", () => {
  it("adds, changes and removes notes and decisions", () => {
    let memory = add_note(empty_memory(), { text: "The user travels on Friday." });
    memory = add_note(memory, { text: "Go by train.", kind: "decision" });
    expect(memory.notes).toEqual([
      { id: "n1", kind: "note", text: "The user travels on Friday." },
      { id: "n2", kind: "decision", text: "Go by train." },
    ]);
    memory = change_note(memory, "n1", { text: "Friday morning.", kind: "decision" });
    expect(memory.notes[0]).toEqual({ id: "n1", kind: "decision", text: "Friday morning." });
    memory = remove_note(memory, "n2");
    expect(memory.notes.map((each) => each.id)).toEqual(["n1"]);
    expect(() => remove_note(memory, "n2")).toThrow("There is no note n2; the notes are n1.");
    expect(() => add_note(memory, { text: "x", kind: "idea" })).toThrow("A note's kind is one of");
    expect(() => change_note(memory, "n1", { text: " " })).toThrow("needs its text");
    let full = empty_memory();
    for (let count = 0; count < most_notes; count++) full = add_note(full, { text: `note ${count}` });
    expect(() => add_note(full, { text: "one more" })).toThrow(`at most ${most_notes} notes`);
  });

  it("clears everything but keeps the numbers", () => {
    const memory = clear_memory(add_note(sample(), { text: "x" }));
    expect(memory).toEqual({ tasks: [], notes: [], next_task: 5, next_note: 2 });
  });
});

describe("reading back and text", () => {
  it("reads back what it wrote and leaves out what no longer reads", () => {
    const memory = add_note(sample(), { text: "kept", kind: "decision" });
    expect(parse_working_memory(JSON.stringify(memory))).toEqual(memory);
    expect(parse_working_memory("")).toEqual(empty_memory());
    expect(parse_working_memory("not json")).toEqual(empty_memory());
    expect(parse_working_memory("[]")).toEqual(empty_memory());
    const odd = parse_working_memory(
      JSON.stringify({
        tasks: [{ id: "t1", text: "kept", status: "done" }, { id: "t2", text: "", status: "todo" }, { id: "t3", parent: "gone", text: "orphan", status: "todo" }, { id: "t4", text: "x", status: "odd" }],
        notes: [{ id: "n1", text: "plain", kind: "weird" }, { text: "no id" }],
        next_task: -3,
      }),
    );
    expect(ids(odd)).toEqual(["->t1", "->t3"]);
    expect(odd.notes).toEqual([{ id: "n1", kind: "note", text: "plain" }]);
    expect(odd.next_task).toBe(1);
  });

  it("writes the tree indented with ids, statuses and notes, then the notes", () => {
    expect(working_memory_text(empty_memory())).toContain("empty");
    const memory = add_note(set_task_status(sample(), "t2", "done", "booked"), { text: "Go by train.", kind: "decision" });
    expect(working_memory_text(memory)).toBe(
      ["Tasks:", "t1 [todo] Plan the trip", "  t2 [done] Book the train — booked", "  t3 [todo] Book the hotel", "t4 [todo] Tell the user", "Notes and decisions:", "n1 decision: Go by train."].join("\n"),
    );
    expect(working_memory_text(add_note(empty_memory(), { text: "only a note" }))).toBe(["Notes and decisions:", "n1 note: only a note"].join("\n"));
    expect(working_memory_text(sample())).not.toContain("Notes and decisions:");
  });
});

describe("store calls", () => {
  it("keeps the working memory with its conversation, each call giving it back", () => {
    const fixture = start_fixture();
    const id = add_conversation_record(fixture.database, null);
    expect(fixture.calls.get_working_memory(id)).toEqual(empty_memory());
    fixture.calls.add_working_task(id, "Plan the trip");
    fixture.calls.add_working_task(id, "Book the train", "t1");
    fixture.calls.add_working_task(id, "Check dates", "t1", null, "doing", "first");
    fixture.calls.change_working_task(id, "t2", { text: "Book the night train" });
    fixture.calls.set_working_task_status(id, "t3", "done", "Friday");
    fixture.calls.add_working_note(id, "Go by train.", "decision");
    fixture.calls.add_working_note(id, "Seats are short.");
    fixture.calls.change_working_note(id, "n2", "Seats are very short.");
    const kept = fixture.calls.remove_working_note(id, "n1");
    expect(kept).toEqual(fixture.calls.get_conversation(id).working_memory);
    expect(working_memory_text(kept)).toBe(
      ["Tasks:", "t1 [todo] Plan the trip", "  t2 [todo] Book the night train", "  t3 [done] Check dates — Friday", "Notes and decisions:", "n2 note: Seats are very short."].join("\n"),
    );
    expect(fixture.calls.remove_working_task(id, "t1").tasks).toEqual([]);
    expect(() => fixture.calls.set_working_task_status(id, "t1", "done")).toThrow("There is no task t1");
    expect(fixture.calls.clear_working_memory(id)).toEqual({ tasks: [], notes: [], next_task: 4, next_note: 3 });
    expect(() => fixture.calls.get_working_memory("nowhere")).toThrow("There is no conversation nowhere.");
  });
});

describe("specialist task spaces", () => {
  it("scopes views to ancestors + subtree, enforces scope boundaries, collapses owned spaces to one line, and inspects them whole", () => {
    let memory = empty_memory();
    memory = add_task(memory, { text: "Reorganise workspace" }); // t1
    memory = add_task(memory, { text: "Tidy memory entries", parent: "t1", status: "doing" }); // t2
    memory = add_task(memory, { text: "Review unrelated emails", parent: "t1" }); // t3
    memory = change_task(memory, "t2", { owner: "Memory" });
    memory = add_task(memory, { text: "Check Ada", parent: "t2", status: "done", note: "linked" }); // t4
    memory = add_task(memory, { text: "Check Bob", parent: "t2", status: "doing" }); // t5

    expect(ancestors_of(memory, "t2")).toEqual(["t1"]);
    expect(is_in_scope(memory, "t2", "t2")).toBe(true);
    expect(is_in_scope(memory, "t2", "t5")).toBe(true);
    expect(is_in_scope(memory, "t2", "t3")).toBe(false);
    expect(current_task(memory, "t2")?.id).toBe("t5");

    // Specialist view shows ancestor t1, assigned step t2, and its subtasks, hiding unrelated sibling t3.
    const scoped = working_memory_text(memory, { scope: "t2" });
    expect(scoped).toContain("t1 [todo] Reorganise workspace");
    expect(scoped).toContain("  t2 [doing] Tidy memory entries");
    expect(scoped).toContain("    t4 [done] Check Ada — linked");
    expect(scoped).toContain("    t5 [doing] Check Bob");
    expect(scoped).not.toContain("t3");

    // Main-model view collapses t2's owned subtree into one summary line, and inspect_task_space expands it whole.
    const collapsed = working_memory_text(memory, { collapse_owned: true });
    expect(collapsed).toContain("t2 [doing] Tidy memory entries (Memory: 1/2 subtasks closed; now t5: “Check Bob”; pass inspect true to write_task with id t2 to see all)");
    expect(collapsed).toContain("t3 [todo] Review unrelated emails");
    expect(collapsed).not.toContain("t4 [done]");

    const inspected = inspect_task_space(memory, "t2");
    expect(inspected).toContain("Space t2 (Memory):");
    expect(inspected).toContain("  t4 [done] Check Ada — linked");
    expect(inspected).toContain("  t5 [doing] Check Bob");

    // Scope enforcement: defaults parent to t2 on add, allows changes within t2, refuses outside writes or removing/moving t2.
    expect(check_task_scope(memory, "t2", { text: "Check Cara" })).toEqual({ text: "Check Cara", parent: "t2" });
    expect(check_task_scope(memory, "t2", { id: "t5", status: "done" })).toEqual({ id: "t5", status: "done" });
    expect(check_task_scope(memory, "t2", { id: "t5", remove: true })).toEqual({ id: "t5", remove: true });
    expect(() => check_task_scope(memory, "t2", { text: "Sneak", parent: "t3" })).toThrow("only beneath your assigned step t2");
    expect(() => check_task_scope(memory, "t2", { id: "t3", status: "done" })).toThrow("only your assigned step t2");
    expect(() => check_task_scope(memory, "t2", { id: "t2", remove: true })).toThrow("only tasks beneath your assigned step t2");
    expect(() => check_task_scope(memory, "t2", { id: "t2", parent: "t3" })).toThrow("cannot be moved out of its place");
    expect(() => check_task_scope(memory, "t2", { id: "t5", parent: "t1" })).toThrow("move tasks only within your assigned step t2");
  });
});

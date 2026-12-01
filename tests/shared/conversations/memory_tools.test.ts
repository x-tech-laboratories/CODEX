// Working memory in a run: write_task and write_note add, change and remove one task or note at a time through the store and answers
// with the whole state; the run is reminded where it stands after each other call and nudged when it has no tasks; every
// message carries the block; a plan's steps and an older task list become its tasks; and the rule to work one step at a
// time is in every run's and specialist's instructions.
import { afterEach, describe, expect, it } from "vitest";

import { one_at_a_time_line } from "../../../src/shared/conversations/instructions.ts";
import { calls_before_nudge, memory_answer, memory_part, memory_reminder } from "../../../src/shared/conversations/memory_tools.ts";
import { add_conversation_record } from "../../../src/shared/conversations/records.ts";
import { wait_for_runs } from "../../../src/shared/conversations/run.ts";
import { own_specialists, specialist_instructions } from "../../../src/shared/conversations/specialist_groups.ts";
import { engine_tools, type ToolContext } from "../../../src/shared/conversations/tools.ts";
import { add_task, adopt_task_lists, current_task, empty_memory, replace_tasks, set_task_status } from "../../../src/shared/conversations/working_memory.ts";
import { use_host } from "../../../src/shared/host.ts";
import { prompts } from "../../../src/shared/prompts/prompts.ts";
import { open_screen } from "../../../src/shared/privacy/screen.ts";
import { start_fixture, type Fixture } from "../../fixtures/assistant_fixture.ts";

afterEach(async () => {
  await wait_for_runs();
  use_host({ assistant: null });
});

async function talk(fixture: Fixture, text: string, conversation_id?: string | null): Promise<string> {
  const { conversation_id: id } = await fixture.calls.send_message(null, text, conversation_id);
  await wait_for_runs();
  return id;
}

// A run's tools in a conversation, keeping its working memory unless told not to.
async function tools_of(fixture: Fixture, task_list = true) {
  const conversation_id = add_conversation_record(fixture.database, null);
  const context: ToolContext = {
    database: () => fixture.database,
    call: async (method, args) => (fixture.calls as unknown as Record<string, (...args: unknown[]) => unknown>)[method]!(...args),
    conversation_id,
    presence: "conversation",
    has_outside_content: false,
    screen: await open_screen(fixture.database, false),
    task_list,
  };
  return { conversation_id, tools: engine_tools(context) };
}

describe("the words", () => {
  it("pick the task to work on, deepest first, and say where the work stands", () => {
    let memory = add_task(empty_memory(), { text: "Tidy the tree" });
    memory = add_task(memory, { text: "Merge Uni", parent: "t1" });
    memory = add_task(memory, { text: "Move Car", parent: "t1" });
    expect(current_task(memory)!.id).toBe("t2");
    memory = set_task_status(memory, "t3", "doing");
    expect(current_task(memory)!.id).toBe("t3");
    memory = set_task_status(set_task_status(memory, "t2", "done"), "t3", "done");
    expect(current_task(memory)!.id).toBe("t1");
    expect(memory_reminder(memory)).toBe(prompts.working_memory.reminder.replace("{closed}", "2").replace("{total}", "3").replace("{id}", "t1").replace("{text}", "Tidy the tree"));
    expect(memory_answer(memory)).toContain("Now t1: “Tidy the tree”.");
    memory = set_task_status(memory, "t1", "done");
    expect(current_task(memory)).toBeNull();
    expect(memory_reminder(memory)).toBe("");
    expect(memory_answer(memory)).toContain(prompts.working_memory.all_closed);
    expect(memory_answer(empty_memory())).toBe(prompts.working_memory.empty);
    expect(memory_part(memory)).not.toContain("Carry on");
    expect(memory_part(add_task(memory, { text: "One more" }))).toContain("Carry on from the task being worked on");
  });

  it("keep ids when a list is written again unchanged in place", () => {
    const first = replace_tasks(empty_memory(), [
      { text: "Read", status: "doing", note: "" },
      { text: "Write", status: "todo", note: "" },
    ]);
    const again = replace_tasks(first, [
      { text: "Read", status: "done", note: "read" },
      { text: "Check", status: "todo", note: "" },
    ]);
    expect(again.tasks.map((each) => `${each.id}:${each.text}:${each.status}`)).toEqual(["t1:Read:done", "t3:Check:todo"]);
    expect(() => replace_tasks(first, [{ text: "Bad", status: "odd" as never, note: "" }])).toThrow("A status is one of");
  });
});

describe("write_task and write_note", () => {
  it("adds, changes and removes tasks and notes one at a time, answering with the whole state", async () => {
    const fixture = start_fixture();
    const { conversation_id, tools } = await tools_of(fixture);
    expect(tools.definitions.map((each) => each.name)).toEqual(expect.arrayContaining(["write_task", "write_note"]));
    expect(tools.core!.map((each) => each.name)).toEqual(expect.arrayContaining(["write_task", "write_note"]));

    expect((await tools.call("write_task", { text: "Tidy the tree" })).result).toBe("Tasks:\nt1 [todo] Tidy the tree\nNow t1: “Tidy the tree”. Do it, then set it done.");
    await tools.call("write_task", { text: "Merge Uni", parent: "t1" });
    await tools.call("write_task", { text: "Move Car", parent: "t1", status: "doing" });
    await tools.call("write_note", { text: "Uni and University are the same." });
    await tools.call("write_note", { text: "Keep University.", kind: "decision" });
    await tools.call("write_task", { id: "t2", status: "done", note: "merged" });
    await tools.call("write_note", { id: "n1", text: "Uni is University." });
    await tools.call("write_task", { id: "t3", parent: "" });
    const removed = (await tools.call("write_note", { id: "n2", remove: true })).result;
    expect(removed).toBe("Tasks:\nt1 [todo] Tidy the tree\n  t2 [done] Merge Uni — merged\nt3 [doing] Move Car\nNotes and decisions:\nn1 note: Uni is University.\nNow t3: “Move Car”. Do it, then set it done.");
    await tools.call("write_task", { id: "t1", remove: true });
    expect(fixture.calls.get_working_memory(conversation_id).tasks.map((each) => each.id)).toEqual(["t3"]);

    const wrong = await tools.call("write_task", { id: "t9", status: "done" });
    expect(wrong.is_error).toBe(true);
    expect(wrong.result).toContain("There is no task t9; the tasks are t3.");
    expect((await tools.call("write_task", { text: "" })).result).toContain("A task needs its text.");
  });

  it("reminds after each other call while a task is open, and nudges once a few calls into a job with none", async () => {
    const fixture = start_fixture();
    const { tools } = await tools_of(fixture);
    const reads = [];
    for (let made = 0; made < calls_before_nudge + 1; made += 1) reads.push((await tools.call("list_contexts", {})).result);
    expect(reads.map((each) => each.endsWith(prompts.working_memory.no_tasks_reminder))).toEqual(Array.from({ length: calls_before_nudge + 1 }, (_, at) => at + 1 === calls_before_nudge));

    await tools.call("write_task", { text: "Done already", status: "done" });
    await tools.call("write_task", { text: "Look at the contexts" });
    expect((await tools.call("list_contexts", {})).result).toMatch(/\n\[Working memory: 1 of 2 tasks closed; now t2: “Look at the contexts”\./);
    // Changing it carries no reminder.
    expect((await tools.call("write_task", { id: "t2", status: "done" })).result).not.toContain("[Working memory:");
    expect((await tools.call("list_contexts", {})).result).not.toContain("[Working memory:");
  });

  it("is not a run's that does not keep working memory", async () => {
    const fixture = start_fixture();
    const { tools } = await tools_of(fixture, false);
    expect(tools.definitions.map((each) => each.name)).not.toContain("write_task");
    expect(tools.definitions.map((each) => each.name)).not.toContain("write_note");
    expect((await tools.call("write_task", { text: "A" })).result).toBe("There is no tool named write_task.");
    for (let made = 0; made < calls_before_nudge + 1; made += 1) expect((await tools.call("list_contexts", {})).result).not.toMatch(/\[(Working memory|If this job)/);
  });
});

describe("a conversation's working memory", () => {
  it("goes with every message, empty or not, and the instructions stay the same", async () => {
    const fixture = start_fixture();
    fixture.set_script(async function* (request) {
      await request.tools.call("write_task", { text: "First", status: "done", note: "kept" });
      await request.tools.call("write_task", { text: "Second" });
      yield { type: "done", text: "One done." };
    });
    const conversation_id = await talk(fixture, "Review them all.");
    expect(fixture.requests[0]!.volatile).toContain(`${prompts.working_memory.heading}\n${prompts.working_memory.empty}`);
    fixture.set_script(async function* () {
      yield { type: "done", text: "Carrying on." };
    });
    await talk(fixture, "Carry on.", conversation_id);
    const told = fixture.requests.at(-1)!;
    expect(told.volatile).toContain(`${prompts.working_memory.heading}\nTasks:\nt1 [done] First — kept\nt2 [todo] Second\n${prompts.working_memory.carry_on}`);
    expect(told.instructions).toBe(fixture.requests[0]!.instructions);
    expect(told.instructions).not.toContain("Your working memory");
  });

  it("says a reply cut short can carry on while a task is open", async () => {
    const fixture = start_fixture();
    fixture.set_script(async function* (request) {
      await request.tools.call("write_task", { text: "Half done" });
      yield { type: "error", message: "The engine fell over." };
    });
    const conversation_id = await talk(fixture, "Do it.");
    expect(fixture.calls.get_conversation(conversation_id).messages.at(-1)!.error).toContain("Its working memory keeps where it got to");
  });

  it("is set whole from a list and cleared from the page", () => {
    const fixture = start_fixture();
    const id = add_conversation_record(fixture.database, null);
    fixture.calls.add_working_note(id, "Kept through a list.");
    const set = fixture.calls.set_working_tasks(id, [
      { text: "Step one", status: "done", note: "" },
      { text: "Step two", status: "doing", note: "" },
    ]);
    expect(set.tasks.map((each) => `${each.id} ${each.status}`)).toEqual(["t1 done", "t2 doing"]);
    expect(set.notes).toHaveLength(1);
    expect(() => fixture.calls.set_working_tasks(id, "nope" as never)).toThrow("tasks must be a list.");
    expect(fixture.calls.clear_working_memory(id).tasks).toEqual([]);
  });

  it("takes in a task list kept before working memory, once", () => {
    const fixture = start_fixture();
    const old = add_conversation_record(fixture.database, null);
    const has_memory = add_conversation_record(fixture.database, null);
    fixture.calls.add_working_task(has_memory, "Already here");
    const set_list = fixture.database.prepare("update conversations set task_list = ? where id = ?");
    set_list.run(JSON.stringify([{ step: "Old first", status: "done", note: "kept" }, { step: "Old second" }, { step: "" }, 7]), old);
    set_list.run(JSON.stringify([{ step: "Lost" }]), has_memory);
    adopt_task_lists(fixture.database);
    expect(fixture.calls.get_working_memory(old).tasks.map((each) => `${each.id} ${each.status} ${each.text} ${each.note}`)).toEqual(["t1 done Old first kept", "t2 todo Old second "]);
    expect(fixture.calls.get_working_memory(has_memory).tasks.map((each) => each.text)).toEqual(["Already here"]);
    const lists = fixture.database.prepare("select task_list from conversations").all() as { task_list: string }[];
    expect(lists.every((row) => row.task_list === "[]")).toBe(true);
    set_list.run("not json", old);
    adopt_task_lists(fixture.database);
    expect(fixture.calls.get_working_memory(old).tasks).toHaveLength(2);
  });
});

describe("working one step at a time", () => {
  it("is in every run's instructions and every specialist's", async () => {
    const fixture = start_fixture();
    await talk(fixture, "Hello.");
    const told = fixture.requests.at(-1)!;
    expect(told.instructions).toContain("Work one step at a time: for a job of several steps, add each as a task with write_task");
    expect(told.instructions).toContain(one_at_a_time_line);
    expect(told.instructions_with_specialists).toContain(one_at_a_time_line);
    const graph = own_specialists.find((each) => each.name === "ask_tree")!;
    expect(specialist_instructions({ name: graph.name, label: graph.label, tools: [], own: { calls: graph.calls ?? [] }, guidance: { own: graph.guidance, own_words: true, user: "" } } as never, "")).toContain(one_at_a_time_line);
  });
});

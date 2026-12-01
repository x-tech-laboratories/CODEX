// What a reply leaves waiting for the user, read in code against their next message: a plain yes approves the changes
// it staged in its conversation, and only those, a plain no rejects them, and anything else is told to the model; a list
// of changes it asked to confirm becomes the task list.

import { afterEach, describe, expect, it } from "vitest";

import { answer_of, confirm_question, listed_steps, read_awaiting } from "../../../src/shared/conversations/awaiting.ts";
import { wait_for_runs } from "../../../src/shared/conversations/run.ts";
import type { EngineRequest } from "../../../src/shared/engines/engine.ts";
import { use_host } from "../../../src/shared/host.ts";
import { start_fixture, type Fixture } from "../../fixtures/assistant_fixture.ts";
import { bind_methods } from "../../fixtures/store.ts";

afterEach(async () => {
  await wait_for_runs();
  use_host({ assistant: null });
});

describe("reading an answer", () => {
  it("takes only a short plain yes or no as one, and anything else as something else", () => {
    for (const yes of ["yes", "Yes!", "proceed", "you have my approval", "ok, go ahead", "Yes please, do it.", "approved", "sure thing then"]) expect(answer_of(yes), yes).toBe(yes === "sure thing then" ? "other" : "yes");
    for (const no of ["no", "No thanks.", "don't", "cancel", "nope, leave it"]) expect(answer_of(no), no).toBe("no");
    for (const other of ["yes but only the first one", "what do you recommend", "ok no", "do not move Kitchen", "", "I feel better"]) expect(answer_of(other), other).toBe("other");
  });

  it("finds the question a reply ends on asking to confirm, and the list before it", () => {
    const reply = "**Proposed changes:**\n1. Merge **Home** and Home renovation\n2. Move Kitchen under Home\n3. Remove the empty nodes\n\nDo you approve these changes?";
    expect(confirm_question(reply)).toBe("Do you approve these changes?");
    expect(listed_steps(reply)).toEqual(["Merge Home and Home renovation", "Move Kitchen under Home", "Remove the empty nodes"]);
    expect(confirm_question("Here is the list. What would help most?")).toBe("");
    expect(confirm_question("Should I move it?\n\nThat is all.")).toBe("");
  });
});

// A reply that proposes renaming each node given, then asks to go ahead.
function proposing(fixture: Fixture, ids: string[], ending = "I proposed the renames. Shall I go ahead?") {
  fixture.set_script(async function* (request) {
    for (const [at, id] of ids.entries()) {
      yield { type: "tool_call", id: `r${at}`, name: "rename_node", arguments: { id, name: `Renamed ${at}` } };
      yield { type: "tool_result", id: `r${at}`, ...(await request.tools.call("rename_node", { id, name: `Renamed ${at}` }, `r${at}`)) };
    }
    yield { type: "done", text: ending };
  });
}

function answering(fixture: Fixture, seen: EngineRequest[]) {
  fixture.set_script(async function* (request) {
    seen.push(request);
    yield { type: "done", text: "Done." };
  });
}

describe("what a reply leaves waiting", () => {
  it("approves on a plain yes the changes it staged in its own conversation, and only those, through the Inbox", async () => {
    const fixture = start_fixture();
    const [first, second, elsewhere] = ["Uni", "Car", "Health"].map((name) => fixture.calls.add_context(name));
    // A change another conversation staged stays in the Inbox whatever is said here.
    proposing(fixture, [elsewhere!], "Done.");
    const { conversation_id: other } = await fixture.calls.send_message(null, "Rename Health", null);
    await wait_for_runs();
    proposing(fixture, [first!, second!]);
    const { conversation_id } = await fixture.calls.send_message(null, "Rename Uni and Car", null);
    await wait_for_runs();
    expect(read_awaiting(fixture.database, conversation_id)).toEqual({ proposal_ids: fixture.calls.list_proposals(conversation_id).map((each) => each.id), question: "Shall I go ahead?" });

    const seen: EngineRequest[] = [];
    answering(fixture, seen);
    await fixture.calls.send_message(null, "you have my approval", conversation_id);
    await wait_for_runs();

    expect(fixture.calls.list_proposals(conversation_id).map((each) => each.status)).toEqual(["approved", "approved"]);
    expect(fixture.calls.get_context(first!).name).toBe("Renamed 0");
    expect(fixture.calls.list_proposals(other).map((each) => each.status)).toEqual(["waiting"]);
    const told = seen[0]!.volatile!;
    expect(told).toContain("The user said yes, so CODEX has already approved the changes your last reply left waiting");
    expect(told).toContain("Rename the note “Uni” to “Renamed 0”. (done)");
    expect(told).toContain("The user said yes to your question “Shall I go ahead?”: do it now, without asking again.");
    // The approvals are kept as the Inbox keeps them, after the user's message, and can be undone.
    const messages = fixture.calls.get_conversation(conversation_id).messages;
    expect(messages.slice(2, 5).map((message) => [message.role, message.text.slice(0, 16)])).toEqual([
      ["user", "you have my appr"],
      ["event", "Approved and don"],
      ["event", "Approved and don"],
    ]);
    expect(fixture.calls.list_change_undos(conversation_id).map((each) => each.state)).toEqual(["possible", "possible"]);
    expect(read_awaiting(fixture.database, conversation_id)).toBeNull();
  });

  it("decides nothing on a yes or no from a token or an MCP client, which only the user at the page may", async () => {
    const fixture = start_fixture();
    const uni = fixture.calls.add_context("Uni");
    proposing(fixture, [uni]);
    const { conversation_id } = await fixture.calls.send_message(null, "Rename Uni");
    await wait_for_runs();
    const program = bind_methods(() => fixture.database, () => undefined, "program");

    const seen: EngineRequest[] = [];
    answering(fixture, seen);
    await program.send_message(null, "yes", conversation_id);
    await wait_for_runs();
    expect(fixture.calls.list_proposals(conversation_id).map((each) => each.status)).toEqual(["waiting"]);
    expect(fixture.calls.get_context(uni).name).toBe("Uni");
    expect(seen[0]!.volatile).toContain("This message did not come from the user at CODEX's own page, so it decides nothing");

    proposing(fixture, [uni]);
    await fixture.calls.send_message(null, "Rename Uni again", conversation_id);
    await wait_for_runs();
    answering(fixture, seen);
    await program.send_message(null, "no", conversation_id);
    await wait_for_runs();
    expect(fixture.calls.list_proposals(conversation_id).map((each) => each.status)).toEqual(["waiting", "waiting"]);

    // The same yes from the page approves what the last reply staged.
    proposing(fixture, [uni]);
    await fixture.calls.send_message(null, "Rename Uni once more", conversation_id);
    await wait_for_runs();
    answering(fixture, seen);
    await fixture.calls.send_message(null, "yes", conversation_id);
    await wait_for_runs();
    expect(fixture.calls.list_proposals(conversation_id).map((each) => each.status)).toEqual(["waiting", "waiting", "approved"]);
  });

  it("rejects them on a plain no, and on anything else tells the model what still waits", async () => {
    const fixture = start_fixture();
    const uni = fixture.calls.add_context("Uni");
    proposing(fixture, [uni]);
    const { conversation_id } = await fixture.calls.send_message(null, "Rename Uni");
    await wait_for_runs();

    const seen: EngineRequest[] = [];
    answering(fixture, seen);
    await fixture.calls.send_message(null, "what would that change?", conversation_id);
    await wait_for_runs();
    expect(fixture.calls.list_proposals(conversation_id)[0]!.status).toBe("waiting");
    expect(seen[0]!.volatile).toContain("Your last reply left these changes waiting for the user's approval in the Inbox. The user's message does not plainly say yes or no");
    expect(seen[0]!.volatile).toContain("Your last reply asked “Shall I go ahead?”; the user's message does not plainly answer it.");
    // That reply asked nothing and staged nothing, so nothing waits now.
    expect(read_awaiting(fixture.database, conversation_id)).toBeNull();

    proposing(fixture, [uni]);
    await fixture.calls.send_message(null, "Rename Uni after all", conversation_id);
    await wait_for_runs();
    answering(fixture, seen);
    await fixture.calls.send_message(null, "no", conversation_id);
    await wait_for_runs();
    expect(fixture.calls.list_proposals(conversation_id).map((each) => each.status)).toEqual(["waiting", "rejected"]);
    expect(seen[1]!.volatile).toContain("The user said no, so CODEX has rejected the changes your last reply left waiting");
    expect(fixture.calls.get_context(uni).name).toBe("Uni");
  });

  it("keeps a list of changes it asked to confirm as tasks in working memory, and the next reply is told them", async () => {
    const fixture = start_fixture();
    fixture.set_script(async function* () {
      yield { type: "done", text: "Proposed changes:\n1. Merge Uni into University\n2. Move Car under Personal\n3. Remove Old\n\nDo you approve these changes?" };
    });
    const { conversation_id } = await fixture.calls.send_message(null, "my tree is a bit messy. organize it");
    await wait_for_runs();
    expect(fixture.calls.get_conversation(conversation_id).working_memory.tasks).toEqual([
      { id: "t1", parent: null, text: "Merge Uni into University", status: "todo", note: "" },
      { id: "t2", parent: null, text: "Move Car under Personal", status: "todo", note: "" },
      { id: "t3", parent: null, text: "Remove Old", status: "todo", note: "" },
    ]);
    const seen: EngineRequest[] = [];
    answering(fixture, seen);
    await fixture.calls.send_message(null, "proceed", conversation_id);
    await wait_for_runs();
    expect(seen[0]!.volatile).toContain("The user said yes to your question “Do you approve these changes?”: do it now, without asking again.");
    expect(seen[0]!.volatile).toContain("t1 [todo] Merge Uni into University");
  });

  it("tells a run with no tasks to add them after its first change, once", async () => {
    const fixture = start_fixture();
    const uni = fixture.calls.add_context("Uni");
    const results: string[] = [];
    fixture.set_script(async function* (request) {
      results.push((await request.tools.call("rename_node", { id: uni, name: "University" })).result);
      results.push((await request.tools.call("list_nodes", {})).result);
      yield { type: "done", text: "Proposed." };
    });
    await fixture.calls.send_message(null, "Rename Uni");
    await wait_for_runs();
    expect(results[0]).toContain("If this job holds several changes, add every one of them with write_memory now");
    expect(results[1]).not.toContain("write_memory");
  });
});

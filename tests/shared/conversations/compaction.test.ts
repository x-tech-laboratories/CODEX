import { define_plugin } from "@x-tech-laboratories/x-app/plugins";
import { afterEach, describe, expect, it } from "vitest";

import type { ContextPluginApi } from "../../../src/shared/collectors/host.ts";
import { fold_count, fold_marks, fold_pieces, summary_cap, turn_chars } from "../../../src/shared/conversations/compaction.ts";
import { add_message } from "../../../src/shared/conversations/messages.ts";
import { fold_at_setting, fold_to_setting } from "../../../src/shared/conversations/model.ts";
import { start_run, wait_for_runs } from "../../../src/shared/conversations/run.ts";
import type { EngineEvent, EngineRequest, EngineTurn } from "../../../src/shared/engines/engine.ts";
import { use_host } from "../../../src/shared/host.ts";
import { prompts } from "../../../src/shared/prompts/prompts.ts";
import { start_fixture, type Fixture } from "../../fixtures/assistant_fixture.ts";

afterEach(async () => {
  await wait_for_runs();
  use_host({ assistant: null });
});

const marks = { high: 0.7, low: 0.4 };
const turn = (role: EngineTurn["role"], length: number): EngineTurn => ({ role, text: "x".repeat(length - 16) });

describe("folding", () => {
  it("folds nothing while the history is under the high mark", () => {
    const turns = [turn("user", 100), turn("assistant", 100), turn("user", 100)];
    expect(fold_count(turns, 0, 1000, marks, 100)).toBe(0);
    // A summary counts towards the mark too, and a new one of the cap's length stands for it after a fold.
    expect(fold_count(turns, 500, 1000, marks, 200)).toBe(2);
    expect(fold_count(turns, 500, 1000, marks, 100)).toBe(0);
  });

  it("folds whole turns, oldest first, until what is left with a summary is under the low mark", () => {
    const turns = [turn("user", 200), turn("assistant", 200), turn("user", 200), turn("assistant", 200), turn("user", 100), turn("assistant", 100), turn("user", 100)];
    // 1,100 characters against a high mark of 700: fold to under 400 with a summary of 100.
    expect(fold_count(turns, 0, 1000, marks, 100)).toBe(4);
  });

  it("never folds the newest user message, even when it alone is over the mark", () => {
    expect(fold_count([turn("user", 2000)], 0, 1000, marks, 100)).toBe(0);
    const turns = [turn("user", 100), turn("assistant", 100), turn("user", 2000)];
    expect(fold_count(turns, 0, 1000, marks, 100)).toBe(2);
    expect(fold_count([], 0, 1000, marks)).toBe(0);
    expect(fold_count(turns, 0, 0, marks)).toBe(0);
  });

  it("splits what it folds into pieces the summariser can take, each at least one turn", () => {
    const turns = [turn("user", 100), turn("assistant", 900), turn("user", 100)];
    expect(fold_pieces(turns, 500).map((piece) => piece.length)).toEqual([1, 1, 1]);
    expect(fold_pieces(turns, 2000).map((piece) => piece.length)).toEqual([3]);
    expect(turn_chars({ text: "abc" })).toBe(19);
    expect(summary_cap(1_000)).toBe(1_200);
    expect(summary_cap(1_000_000)).toBe(12_000);
  });

  it("reads its marks from the settings, the low always under the high", () => {
    const fixture = start_fixture();
    expect(fold_marks(fixture.database)).toEqual({ high: 0.7, low: 0.4 });
    fixture.calls.set_setting(fold_at_setting, 50);
    fixture.calls.set_setting(fold_to_setting, 60);
    expect(fold_marks(fixture.database)).toEqual({ high: 0.5, low: 0.4 });
    fixture.calls.set_setting(fold_at_setting, 30);
    expect(fold_marks(fixture.database)).toEqual({ high: 0.3, low: 0.25 });
    fixture.calls.set_setting(fold_at_setting, "lots");
    fixture.calls.set_setting(fold_to_setting, 20);
    expect(fold_marks(fixture.database)).toEqual({ high: 0.7, low: 0.2 });
  });
});

// ── A conversation that folds ────────────────────────────────────────────────

const summariser_line = prompts.compaction.instructions[0]!;

interface Roomy {
  fixture: Fixture;
  // Every request the engine was given, the summariser's apart.
  replies: EngineRequest[];
  summaries: EngineRequest[];
  // What the summariser does with each request.
  summarise: (request: EngineRequest, count: number) => AsyncGenerator<EngineEvent>;
  room: number;
  hosted: boolean;
}

// A store whose engine says it has `room` characters for history, answering "Noted." and summarising as told.
function roomy(room = 20_000): Roomy {
  const state: Roomy = {
    fixture: null as unknown as Fixture,
    replies: [],
    summaries: [],
    room,
    hosted: false,
    summarise: async function* (_request, count) {
      yield { type: "usage", input_tokens: 50, output_tokens: 10 };
      yield { type: "done", text: `## The user's goals\nSummary ${count}.` };
    },
  };
  const plugin = define_plugin<ContextPluginApi>({
    id: "tests.roomy-engine",
    name: "Roomy engine",
    version: "1.0.0",
    start: (context) =>
      context.provide("engine", "roomy", {
        label: "Roomy",
        model: () => "roomy-model",
        is_local: () => !state.hosted,
        history_room: () => state.room,
        run: (request) => {
          if (request.instructions.startsWith(summariser_line)) {
            state.summaries.push(request);
            return state.summarise(request, state.summaries.length);
          }
          state.replies.push(request);
          return (async function* () {
            yield { type: "done", text: "Noted." } as EngineEvent;
          })();
        },
      }),
  });
  state.fixture = start_fixture({ plugins: [plugin] });
  state.fixture.calls.set_setting("engine", "roomy");
  return state;
}

// Adds an exchange of a user's message and an answer, each this long, straight to the conversation.
function exchange(fixture: Fixture, conversation_id: string, length: number, sources: string[] = []): void {
  add_message(fixture.database, { conversation_id, role: "user", text: `Question ${"q".repeat(length)}`, sources: [] });
  add_message(fixture.database, { conversation_id, role: "assistant", text: `Answer ${"a".repeat(length)}`, sources });
}

function exchanges(fixture: Fixture, conversation_id: string, count: number, sources_of: (at: number) => string[] = () => []): void {
  for (let at = 0; at < count; at += 1) exchange(fixture, conversation_id, 1000, sources_of(at));
}

async function say(state: Roomy, text: string, conversation_id?: string): Promise<string> {
  const sent = await state.fixture.calls.send_message(null, text, conversation_id);
  await wait_for_runs();
  return sent.conversation_id;
}

describe("a long conversation", () => {
  it("replays the same prefix turn after turn below the high mark, with what changes per message after it", async () => {
    const state = roomy();
    const id = await say(state, "First");
    state.fixture.calls.set_conversation_task_list(id, [{ step: "Sort the seeds" }]);
    await say(state, "Second", id);
    state.fixture.calls.set_conversation_task_list(id, []);
    await say(state, "Third", id);

    const [first, second, third] = state.replies;
    // The instructions are byte for byte the same though the task list changed, and each history only grew at its end.
    expect(second!.instructions).toBe(first!.instructions);
    expect(third!.instructions).toBe(first!.instructions);
    expect(third!.instructions_with_specialists).toBe(first!.instructions_with_specialists);
    expect(first!.instructions).not.toContain("Today is");
    expect(second!.conversation.slice(0, first!.conversation.length)).toEqual(first!.conversation);
    expect(third!.conversation.slice(0, second!.conversation.length)).toEqual(second!.conversation);
    // The date and the task list go with the newest message instead.
    expect(first!.volatile).toMatch(/^Today is \d{4}-\d{2}-\d{2}\./);
    expect(second!.volatile).toContain("Sort the seeds");
    expect(third!.volatile).not.toContain("Sort the seeds");
    expect(state.summaries).toEqual([]);
    expect(third!.summary).toBeUndefined();
  });

  it("folds its oldest whole turns into a summary past the high mark, then replays from after them", async () => {
    const state = roomy();
    const id = await say(state, "Begin");
    exchanges(state.fixture, id, 8);
    await say(state, "Where are we?", id);

    // Too much to fold in one request, so it goes in two pieces, the second given the first's summary.
    expect(state.summaries).toHaveLength(2);
    const asked = state.summaries[0]!;
    expect(asked.conversation).toHaveLength(1);
    expect(asked.conversation[0]!.text).toContain(prompts.compaction.no_previous);
    expect(asked.conversation[0]!.text).toContain("The user: Begin");
    expect(asked.tools.definitions.map((tool) => tool.name).sort()).toEqual(["propose_blueprint", "read_tool_result", "set_guidance"]);
    expect(state.summaries[1]!.conversation[0]!.text).toContain("The summary so far:\n\n## The user's goals\nSummary 1.");

    const reply = state.replies.at(-1)!;
    expect(reply.summary).toBe("## The user's goals\nSummary 2.");
    expect(reply.conversation.at(-1)).toEqual({ role: "user", text: "Where are we?" });
    expect(reply.conversation[0]!.role).toBe("user");
    const kept = reply.conversation.reduce((sum, each) => sum + turn_chars(each), 0);
    expect(kept).toBeLessThanOrEqual(0.4 * state.room);
    expect(reply.tools.definitions.some((tool) => tool.name === "list_earlier_messages")).toBe(true);

    const conversation = state.fixture.calls.get_conversation(id);
    expect(conversation.messages.filter((message) => message.role === "user")).toHaveLength(10);
    expect(conversation.compactions).toHaveLength(2);
    const fold = conversation.compactions[1]!;
    expect(fold).toMatchObject({ summary: reply.summary, engine: "Roomy", model: "roomy-model", input_tokens: 50, output_tokens: 10, previous_id: conversation.compactions[0]!.id, sources: [] });
    const through = conversation.messages.findIndex((message) => message.id === fold.through_id);
    expect(conversation.messages[through]!.role).toBe("assistant");
    expect(conversation.messages[through + 1]!.role).toBe("user");
    const answer = conversation.messages.at(-1)!;
    expect(answer.notices.some((notice) => notice.includes("folded into the conversation's summary"))).toBe(true);
    expect(answer.input_tokens).toBe(100);
    expect(state.fixture.events.some((event) => event.type === "notice" && event.text.startsWith("Summarising"))).toBe(true);

    // Below the high mark again, the next turn sends the same summary and the same turns, one exchange longer.
    await say(state, "And now?", id);
    expect(state.summaries).toHaveLength(2);
    const next = state.replies.at(-1)!;
    expect(next.summary).toBe(reply.summary);
    expect(next.instructions).toBe(reply.instructions);
    expect(next.conversation.slice(0, reply.conversation.length)).toEqual(reply.conversation);
  });

  it("rolls the summary on: the next fold is given the summary so far and the turns after it", async () => {
    const state = roomy();
    const id = await say(state, "Begin");
    exchanges(state.fixture, id, 8);
    await say(state, "One", id);
    exchanges(state.fixture, id, 8);
    await say(state, "Two", id);

    const folds = state.fixture.calls.get_conversation(id).compactions;
    expect(folds.length).toBeGreaterThan(2);
    expect(state.summaries).toHaveLength(folds.length);
    // Each fold is given the summary before it, and never the turns that summary already covers.
    const later = state.summaries.at(-1)!.conversation[0]!.text;
    expect(later).toContain(`The summary so far:\n\n## The user's goals\nSummary ${folds.length - 1}.`);
    expect(later).not.toContain("The user: Begin");
    for (const [at, fold] of folds.entries()) expect(fold.previous_id).toBe(at === 0 ? "" : folds[at - 1]!.id);
    expect(state.replies.at(-1)!.summary).toBe(`## The user's goals\nSummary ${folds.length}.`);
    // The page and other programs read every folded message back.
    const read = state.fixture.calls.list_earlier_messages(id);
    expect(read.total).toBeGreaterThan(10);
    expect(read.messages[0]).toMatchObject({ role: "user", text: "Begin" });
    expect(state.fixture.calls.list_earlier_messages(id, "Begin").total).toBe(1);
  });

  it("keeps the summary's sources and never sends a hosted engine one built from what it may not see", async () => {
    const state = roomy();
    const id = await say(state, "Begin");
    exchanges(state.fixture, id, 8, (at) => (at === 0 ? ["private-app"] : []));
    await say(state, "Local", id);
    const local_folds = state.fixture.calls.get_conversation(id).compactions;
    expect(local_folds.at(-1)!.sources).toEqual(["private-app"]);
    const local_summaries = state.summaries.length;

    // A hosted engine is sent the turns from the start, the private answer withheld, and folds them itself.
    state.hosted = true;
    state.summarise = async function* () {
      yield { type: "done", text: "## The user's goals\nHosted summary." };
    };
    await say(state, "Hosted", id);
    expect(state.summaries.length).toBeGreaterThan(local_summaries);
    const asked = state.summaries.slice(local_summaries).map((request) => request.conversation[0]!.text).join("\n");
    expect(asked).not.toContain("Summary 1.");
    expect(asked).toContain("is withheld from this hosted engine");
    const reply = state.replies.at(-1)!;
    expect(reply.summary).toBe("## The user's goals\nHosted summary.");
    expect(JSON.stringify(reply)).not.toContain("Summary 1.");
    const answer = state.fixture.calls.get_conversation(id).messages.at(-1)!;
    expect(answer.notices.some((notice) => notice.includes("latest summary drew on sources not marked"))).toBe(true);

    // The read tool screens the folded messages the same way, and its words find nothing in a withheld one.
    const outcome = await reply.tools.call("list_earlier_messages", { limit: 50 });
    expect(outcome.result).toContain("Begin");
    expect(outcome.result).toContain("is withheld from this hosted engine");
    const private_answers = (outcome.result.match(/Answer a{1000}/g) ?? []).length;
    expect(private_answers).toBeLessThan(outcome.result.match(/CODEX, /g)!.length);
    expect((await reply.tools.call("list_earlier_messages", { query: "private-app" })).result).toContain("None of the");
  });

  it("reads folded messages word for word through the run's tool", async () => {
    const state = roomy();
    const id = await say(state, "Remember the code 4417-B");
    exchanges(state.fixture, id, 8);
    await say(state, "What was the code?", id);
    const tools = state.replies.at(-1)!.tools;
    const found = await tools.call("list_earlier_messages", { query: "code 4417-b" });
    expect(found.is_error).toBe(false);
    expect(found.result).toContain("Folded messages 1 to 1 of 1 holding “code 4417-b”");
    expect(found.result).toContain("Remember the code 4417-B");
    const page = await tools.call("list_earlier_messages", { offset: 1, limit: 2 });
    expect(page.result).toMatch(/^Folded messages 2 to 3 of \d+, oldest first:/);
    expect(page.result).toContain("call list_earlier_messages again with offset 3");
    expect((await tools.call("list_earlier_messages", { query: "nowhere" })).result).toMatch(/None of the \d+ folded messages/);
  });

  it("routes what the summariser would keep through the action policy", async () => {
    const state = roomy();
    let keeps = true;
    state.summarise = async function* (request) {
      if (keeps) {
        keeps = false;
        await request.tools.call("set_guidance", { target: "global", guidance: "Always answer in metric." });
        await request.tools.call("propose_blueprint", { title: "Sort the seeds", applies_when: "When sorting seed packets.", body: "1. By month." });
      }
      yield { type: "done", text: "## The user's goals\nSorted." };
    };
    const id = await say(state, "Begin");
    exchanges(state.fixture, id, 8);
    await say(state, "Go on", id);

    // At the default level the note waits for the user, and the blueprint is a proposal anyway.
    expect((await state.fixture.calls.get_guidance("global")).text).toBe("");
    const conversation = state.fixture.calls.get_conversation(id);
    expect(conversation.proposals.map((proposal) => [proposal.method, proposal.status])).toEqual([["set_guidance", "waiting"]]);
    expect(state.fixture.calls.list_blueprint_proposals(id).map((proposal) => proposal.title)).toEqual(["Sort the seeds"]);
    expect(conversation.messages.at(-1)!.notices.some((notice) => notice.includes("proposed keeping 2 lasting notes"))).toBe(true);

    // Allowed while the user is in the conversation, the note is kept at once.
    // Its levels are those of adding guidance entries and linking them to Global.
    state.fixture.calls.set_action_level("add_entry:guidance", "auto");
    state.fixture.calls.set_action_level("link_entries:guidance", "auto");
    keeps = true;
    exchanges(state.fixture, id, 8);
    await say(state, "More", id);
    expect((await state.fixture.calls.get_guidance("global")).text).toBe("Always answer in metric.");
    expect(state.fixture.calls.get_conversation(id).messages.at(-1)!.notices.some((notice) => notice.includes("added a lasting note to the guidance given everywhere"))).toBe(true);
  });

  it("falls back to the engine's own fitting when summarising fails, and says so", async () => {
    const state = roomy();
    state.summarise = async function* () {
      yield { type: "error", message: "The model is not loaded" };
    };
    const id = await say(state, "Begin");
    exchanges(state.fixture, id, 8);
    await say(state, "Still there?", id);

    const reply = state.replies.at(-1)!;
    expect(reply.summary).toBeUndefined();
    expect(reply.conversation[0]).toEqual({ role: "user", text: "Begin" });
    expect(reply.conversation).toHaveLength(19);
    expect(reply.tools.definitions.some((tool) => tool.name === "list_earlier_messages")).toBe(false);
    const conversation = state.fixture.calls.get_conversation(id);
    expect(conversation.compactions).toEqual([]);
    expect(conversation.messages.at(-1)!.notices).toContain("Summarising earlier messages failed (The model is not loaded), so the model reads the rest of the conversation shortened to fit its context, as before.");

    // A summary far longer than asked counts as a failure too.
    state.summarise = async function* () {
      yield { type: "done", text: "y".repeat(10_000) };
    };
    await say(state, "Again?", id);
    expect(state.fixture.calls.get_conversation(id).compactions).toEqual([]);
  });

  it("folds a background job's conversation too, which grows run after run", async () => {
    const state = roomy();
    const id = await say(state, "Begin");
    exchanges(state.fixture, id, 8);
    await start_run(state.fixture.database, null, "Check the garden", id, { presence: "background", limits: { max_rounds: 3 } });
    await wait_for_runs();
    expect(state.summaries.length).toBeGreaterThan(0);
    expect(state.replies.at(-1)!.summary).toBe(`## The user's goals\nSummary ${state.summaries.length}.`);
  });

  it("is deleted with its conversation", async () => {
    const state = roomy();
    const id = await say(state, "Begin");
    exchanges(state.fixture, id, 8);
    await say(state, "Fold", id);
    state.fixture.calls.delete_conversation(id);
    const left = state.fixture.database.prepare("SELECT count(*) AS count FROM conversation_compactions").get() as { count: number };
    expect(left.count).toBe(0);
  });
});

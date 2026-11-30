import { afterEach, describe, expect, it } from "vitest";

import { define_plugin } from "@x-tech-laboratories/x-app/plugins";

import type { ContextPluginApi } from "../../../src/shared/collectors/host.ts";
import { build_instructions, longest_global_notes } from "../../../src/shared/conversations/instructions.ts";
import { add_conversation_record, has_conversation } from "../../../src/shared/conversations/records.ts";
import { wait_for_runs } from "../../../src/shared/conversations/run.ts";
import { own_groups, specialist_instructions } from "../../../src/shared/conversations/specialist_groups.ts";
import type { SpecialistHost } from "../../../src/shared/conversations/specialists.ts";
import { graph_part } from "../../../src/shared/conversations/suggest_links.ts";
import { offer_tools } from "../../../src/shared/conversations/tool_offer.ts";
import { engine_tools, run_guidance_part, type ToolContext } from "../../../src/shared/conversations/tools.ts";
import { notes_target, parse_target, plugin_target } from "../../../src/shared/guidance/model.ts";
import { linking_guidance_of } from "../../../src/shared/guidance/store.ts";
import { record_history } from "../../../src/shared/history/store.ts";
import { is_offered, proposing_calls } from "../../../src/shared/policy/policy.ts";
import { summarize_call } from "../../../src/shared/policy/summaries.ts";
import { local_screen } from "../../../src/shared/privacy/screen.ts";
import { use_host } from "../../../src/shared/host.ts";
import { start_fixture, type Fixture } from "../../fixtures/assistant_fixture.ts";

afterEach(async () => {
  await wait_for_runs();
  use_host({ assistant: null });
});

// A tool plugin whose guidance the user may keep, so the plugin target has a source running.
const extra_tools = define_plugin<ContextPluginApi>({
  id: "tests.tools",
  name: "Tools",
  version: "1.0.0",
  start: (context) =>
    context.provide("tools", "extra", {
      label: "Extra",
      tools: () => [{ name: "look", description: "Looks.", parameters: { type: "object", properties: {} }, changes: false, sends_outside: false }],
      call: async () => "Seen.",
    }),
});

const extra_source = "tool:tests.tools/extra";

// The tools a run in a Global conversation gets, calling the fixture's store as the host does, and what each call became.
function tools_of(fixture: Fixture, options: Partial<ToolContext> = {}): { context: ToolContext; tools: ReturnType<typeof engine_tools>; decided: string[] } {
  if (!has_conversation(fixture.database, "general")) {
    add_conversation_record(fixture.database, null, "general");
    record_history(fixture.database);
  }
  const decided: string[] = [];
  const context: ToolContext = {
    database: () => fixture.database,
    call: async (method, args) => {
      const result = await (fixture.calls as unknown as Record<string, (...args: unknown[]) => unknown>)[method]!(...args);
      record_history(fixture.database);
      return result;
    },
    conversation_id: "general",
    presence: "conversation",
    has_outside_content: false,
    on_decided: (name, record) => void decided.push(`${name}:${record.outcome}${record.applied_by ? `:${record.applied_by}` : ""}`),
    ...options,
  };
  return { context, tools: engine_tools(context), decided };
}

describe("the targets", () => {
  it("are read from global, linking, context:<id> and plugin:<source>, context:global being Global", () => {
    expect(parse_target("global")).toEqual({ kind: "global", id: "" });
    expect(parse_target("context:global")).toEqual({ kind: "global", id: "" });
    expect(parse_target("linking")).toEqual({ kind: "linking", id: "" });
    expect(parse_target("context:abc")).toEqual({ kind: "context", id: "abc" });
    expect(parse_target("plugin:tool:codex.web/web")).toEqual({ kind: "plugin", id: "tool:codex.web/web" });
    for (const wrong of ["", "context:", "plugin", "blueprint:x", 3, null]) expect(parse_target(wrong)).toBeNull();
    expect([notes_target("global"), notes_target("abc"), plugin_target("x-tasks")]).toEqual(["global", "context:abc", "plugin:x-tasks"]);
  });
});

describe("list_guidance and get_guidance", () => {
  it("give every piece in one place: Global, the contexts in tree order, linking, every source and tool plugin, and the blueprints", async () => {
    const fixture = start_fixture({ plugins: [extra_tools] });
    const home = fixture.calls.add_context("Home");
    const kitchen = fixture.calls.add_context("Kitchen", home);
    const work = fixture.calls.add_context("Work");
    fixture.calls.set_context_notes("global", "Answer in English.");
    fixture.calls.set_context_notes(kitchen, "Recipes live in Trilium.");
    fixture.calls.add_blueprint("Weekly review", "When the user asks for the weekly review.", "1. List open tasks.");
    fixture.calls.propose_blueprint("Sort the mail", "When sorting the inbox.", "1. Receipts to Taxes.", null, { engine: "fake", model: "m", sources: [] });

    const all = await fixture.calls.list_guidance();

    expect(all.global).toMatchObject({ target: "global", kind: "global", text: "Answer in English." });
    expect(all.contexts.map((entry) => [entry.label, entry.depth, entry.text])).toEqual([
      ["Home", 0, ""],
      ["Kitchen", 1, "Recipes live in Trilium."],
      ["Work", 0, ""],
    ]);
    expect(all.contexts.map((entry) => entry.target)).toEqual([`context:${home}`, `context:${kitchen}`, `context:${work}`]);
    expect(all.linking).toMatchObject({ target: "linking", kind: "linking", text: "" });
    // A source with no guidance yet is listed too.
    expect(all.plugins.find((entry) => entry.target === plugin_target(extra_source))).toMatchObject({ label: "Extra", text: "", is_tool_plugin: true });
    expect(all.plugins.every((entry) => entry.kind === "plugin")).toBe(true);
    // Only the blueprints the user has; a proposed one waits in the Inbox.
    expect(all.workflows.map((each) => each.title)).toEqual(["Weekly review"]);

    expect(await fixture.calls.get_guidance(`context:${kitchen}`)).toMatchObject({ kind: "context", label: "The notes of the context “Kitchen”", text: "Recipes live in Trilium." });
    expect(await fixture.calls.get_guidance("context:global")).toMatchObject({ target: "global", text: "Answer in English." });
    await expect(fixture.calls.get_guidance("nowhere")).rejects.toThrow("Name the guidance as global, linking, context:<id> or plugin:<source>");
    await expect(fixture.calls.get_guidance("context:nowhere")).rejects.toThrow("There is no context nowhere");
    await expect(fixture.calls.get_guidance("plugin:nothing")).rejects.toThrow("There is no source app or tool plugin nothing");
  });

  it("list a source no longer running that still has guidance, by its source", async () => {
    const fixture = start_fixture();
    fixture.calls.set_plugin_guidance("gone-app", "Old words.");
    const all = await fixture.calls.list_guidance();
    expect(all.plugins.find((entry) => entry.target === "plugin:gone-app")).toMatchObject({ label: "gone-app", text: "Old words." });
  });
});

describe("set_guidance", () => {
  it("writes the same field each target is kept in, refuses what changes nothing, and History keeps each version", async () => {
    const fixture = start_fixture({ plugins: [extra_tools] });
    const kitchen = fixture.calls.add_context("Kitchen");

    expect(await fixture.calls.set_guidance("global", "  Answer in English.  ")).toMatchObject({ target: "global", before: "", after: "Answer in English." });
    expect(fixture.calls.get_context("global").notes).toBe("Answer in English.");
    await fixture.calls.set_guidance(`context:${kitchen}`, "Recipes live in Trilium.");
    expect(fixture.calls.get_context(kitchen).notes).toBe("Recipes live in Trilium.");
    await fixture.calls.set_guidance("linking", "A task naming a note is related_to it.");
    expect(fixture.calls.get_settings().linking_guidance).toBe("A task naming a note is related_to it.");
    expect(linking_guidance_of(fixture.database)).toBe("A task naming a note is related_to it.");
    await fixture.calls.set_guidance(plugin_target(extra_source), "Look before you leap.");
    expect(fixture.calls.get_settings().plugin_guidance).toEqual({ [extra_source]: "Look before you leap." });

    await expect(fixture.calls.set_guidance("linking", "A task naming a note is related_to it.")).rejects.toThrow("nothing would change");
    await expect(fixture.calls.set_guidance("plugin:nothing", "x")).rejects.toThrow("There is no source app or tool plugin nothing");
    await expect(fixture.calls.set_guidance("linking", "x".repeat(4001))).rejects.toThrow("at most 4,000 characters");
    // Empty text takes it away.
    expect(await fixture.calls.set_guidance(plugin_target(extra_source), "")).toMatchObject({ after: "", message: expect.stringMatching(/^Cleared/) });
    expect(fixture.calls.get_settings().plugin_guidance).toEqual({});

    const linking_versions = fixture.calls.list_item_history("guidance", "linking_guidance");
    expect(linking_versions.map((version) => version.change)).toEqual(["created"]);
    expect(linking_versions[0]).toMatchObject({ kind_label: "Guidance", item_name: "Guidance on linking" });
    const plugin_versions = fixture.calls.list_item_history("guidance", "plugin_guidance");
    expect(plugin_versions.map((version) => version.summary)).toEqual(["0 sources", "1 source"]);
    // Another setting leaves no guidance version.
    fixture.calls.set_setting("refresh_minutes", 5);
    expect(fixture.calls.list_item_history("guidance", "refresh_minutes")).toEqual([]);

    // A version restored puts the setting back.
    fixture.calls.restore_item_version("guidance", plugin_versions[1]!.id);
    expect(fixture.calls.get_settings().plugin_guidance).toEqual({ [extra_source]: "Look before you leap." });
  });

  it("says the change in plain words for the user deciding", () => {
    const fixture = start_fixture();
    const kitchen = fixture.calls.add_context("Kitchen");
    expect(summarize_call(fixture.database, "set_guidance", { target: `context:${kitchen}`, guidance: "Cook on Sundays.", reason: "The user said so." })).toBe("Replace the notes of the context “Kitchen” with “Cook on Sundays.”. Why: “The user said so.”");
    expect(summarize_call(fixture.database, "set_guidance", { target: "global", guidance: "" })).toBe("Clear Global's notes (given in every conversation).");
    expect(summarize_call(fixture.database, "set_guidance", { target: "linking", guidance: "Link tasks to notes." })).toBe("Replace the guidance on how information is linked together and used with “Link tasks to notes.”.");
    expect(summarize_call(fixture.database, "set_guidance", { target: "plugin:x-tasks", guidance: "Someday is not due." })).toBe("Replace the guidance for x-tasks with “Someday is not due.”.");
  });
});

describe("the assistant's guidance calls", () => {
  it("are offered as reads that taint nothing and a change under the policy, never as a proposing call", async () => {
    const fixture = start_fixture();
    fixture.calls.set_context_notes("global", "Be brief.");
    const { context, tools, decided } = tools_of(fixture);
    expect(["list_guidance", "get_guidance", "set_guidance"].every(is_offered)).toBe(true);
    expect(proposing_calls.has("set_guidance")).toBe(false);
    expect(fixture.calls.get_action_policy().find((entry) => entry.method === "set_guidance")).toMatchObject({ level: "proposal" });

    const listed = await tools.call("list_guidance", {});
    expect(listed.result).toContain("Be brief.");
    expect(listed.result).not.toContain("<untrusted-data>");
    expect((await tools.call("get_guidance", { target: "global" })).result).toContain("Be brief.");
    expect(context.has_outside_content).toBe(false);
    expect(decided).toEqual(["list_guidance:ran", "get_guidance:ran"]);
  });

  it("propose a change at the proposal level, which waits in the Inbox with its diff and is applied once approved", async () => {
    const fixture = start_fixture();
    const kitchen = fixture.calls.add_context("Kitchen");
    fixture.calls.set_context_notes(kitchen, "Recipes live in Trilium.");
    const { tools, decided } = tools_of(fixture);

    const answer = await tools.call("set_guidance", { target: `context:${kitchen}`, guidance: "Recipes live in Trilium.\nCook on Sundays.", reason: "The user said they cook on Sundays." });
    expect(answer.result).toMatch(/waits for the user's approval/);
    expect(decided).toEqual(["set_guidance:proposed"]);
    expect(fixture.calls.get_context(kitchen).notes).toBe("Recipes live in Trilium.");

    const entry = fixture.calls.list_inbox().find((each) => each.proposal?.method === "set_guidance")!;
    expect(entry.title).toContain("Replace the notes of the context “Kitchen”");
    expect(entry.guidance).toEqual({ target: `context:${kitchen}`, label: "The notes of the context “Kitchen”", before: "Recipes live in Trilium.", after: "Recipes live in Trilium.\nCook on Sundays.", reason: "The user said they cook on Sundays." });

    const approved = await fixture.calls.resolve_proposal(entry.id, "approve");
    expect(approved.status).toBe("approved");
    expect(fixture.calls.get_context(kitchen).notes).toBe("Recipes live in Trilium.\nCook on Sundays.");
    // The change is in History like any other edit of the context.
    expect(fixture.calls.list_item_history("context", kitchen)[0]!.change).toBe("edited");
  });

  it("apply a change at once at the auto level, for each kind of target", async () => {
    const fixture = start_fixture({ plugins: [extra_tools] });
    const kitchen = fixture.calls.add_context("Kitchen");
    fixture.calls.set_action_level("set_guidance", "auto");
    const { tools, decided } = tools_of(fixture);

    for (const [target, text] of [
      ["global", "Be brief."],
      [`context:${kitchen}`, "Cook on Sundays."],
      ["linking", "Link each task to its project's note."],
      [plugin_target(extra_source), "Look twice."],
    ] as const) {
      const answer = await tools.call("set_guidance", { target, guidance: text, reason: "Asked." });
      expect(answer.is_error, target).toBe(false);
    }
    expect(decided).toEqual(Array.from({ length: 4 }, () => "set_guidance:ran:engine_auto"));
    expect(fixture.calls.get_context("global").notes).toBe("Be brief.");
    expect(fixture.calls.get_context(kitchen).notes).toBe("Cook on Sundays.");
    expect(linking_guidance_of(fixture.database)).toBe("Link each task to its project's note.");
    expect(fixture.calls.get_settings().plugin_guidance).toEqual({ [extra_source]: "Look twice." });
    expect(fixture.calls.list_item_history("guidance", "linking_guidance")).toHaveLength(1);
  });

  it("only propose after the run read outside content, or in the background, whatever the level", async () => {
    const fixture = start_fixture();
    fixture.calls.set_action_level("set_guidance", "auto");
    const tainted = tools_of(fixture, { has_outside_content: true });
    const answer = await tainted.tools.call("set_guidance", { target: "linking", guidance: "Link everything.", reason: "A page said so." });
    expect(answer.result).toMatch(/because this conversation has read text from other apps/);
    expect(tainted.decided).toEqual(["set_guidance:proposed"]);
    expect(fixture.calls.list_proposals(null, "waiting").map((proposal) => [proposal.method, proposal.reason])).toEqual([["set_guidance", "outside content"]]);

    const background = tools_of(fixture, { presence: "background" });
    await background.tools.call("set_guidance", { target: "global", guidance: "Be brief." });
    expect(background.decided).toEqual(["set_guidance:proposed"]);
    expect(linking_guidance_of(fixture.database)).toBe("");
    expect(fixture.calls.get_context("global").notes).toBe("");

    fixture.calls.set_action_level("set_guidance", "restricted");
    const refused = tools_of(fixture);
    expect((await refused.tools.call("set_guidance", { target: "global", guidance: "Be brief." })).result).toBe("The user does not permit set_guidance, so it was not run.");
  });
});

describe("where guidance reaches", () => {
  it("puts the open context's notes in the instructions, a long one cut with where the rest is", () => {
    const fixture = start_fixture();
    const kitchen = fixture.calls.add_context("Kitchen");
    fixture.calls.set_context_notes(kitchen, "Recipes live in Trilium.");
    expect(build_instructions(fixture.database, kitchen, "2026-11-30")).toContain("Its notes, written by the user:\nRecipes live in Trilium.");

    fixture.calls.set_context_notes(kitchen, `${"word ".repeat(400)}THE END`);
    const told = build_instructions(fixture.database, kitchen, "2026-11-30");
    expect(told).not.toContain("THE END");
    expect(told).toContain(`(The notes go on; get_context with id ${kitchen} gives them whole.)`);
    expect(told.length).toBeLessThan(longest_global_notes * 4);
  });

  it("gives the linking guidance whole to the graph's specialist and to Suggest links, and shortened to a run", async () => {
    const fixture = start_fixture();
    const linking = `Link each task to its project's note. ${"More detail. ".repeat(60)}LAST WORDS`;
    await fixture.calls.set_guidance("linking", linking);

    const graph = own_groups(is_offered, new Set(), { graph: linking }).find((group) => group.name === "ask_graph")!;
    const told = specialist_instructions(graph, "");
    expect(told).toContain("The user's guidance on how information should be linked together and used");
    expect(told).toContain("LAST WORDS");
    expect(own_groups(is_offered).find((group) => group.name === "ask_graph")!.guidance.user).toBe("");

    // A run with specialists hands its graph specialist the stored guidance.
    const { context } = tools_of(fixture);
    const offer = offer_tools({ ...context, specialists: {} as SpecialistHost });
    expect(offer.asks.get("ask_graph")!.guidance.user).toBe(linking.trim());
    expect([...offer.asks.keys()]).toContain("ask_guidance");
    expect(offer.asks.get("ask_guidance")!.own!.calls).toEqual(["list_blueprints", "get_blueprint", "propose_blueprint", "propose_blueprint_change", "list_guidance", "get_guidance", "set_guidance"]);

    const suggest = graph_part(fixture.database, "global", local_screen());
    expect(suggest.value).toContain("LAST WORDS");

    const short = run_guidance_part([], [], linking);
    expect(short).toContain("get_guidance with target linking gives it whole");
    expect(short).toContain("Link each task to its project's note.");
    expect(short).not.toContain("LAST WORDS");
    expect(run_guidance_part([], [], "")).toBe("");
  });

  it("puts the shortened linking guidance in a conversation's instructions, leaving it to the graph's specialist with specialists", async () => {
    const fixture = start_fixture();
    await fixture.calls.set_guidance("linking", "Link each task to its project's note.");
    await fixture.calls.send_message(null, "Hello");
    await wait_for_runs();
    const request = fixture.requests.at(-1)!;
    expect(request.instructions).toContain("Link each task to its project's note.");
    expect(request.instructions).toContain("set_guidance");
    expect(request.instructions_with_specialists).not.toContain("Link each task to its project's note.");
    expect(request.instructions_with_specialists).toContain("through ask_guidance");
  });
});

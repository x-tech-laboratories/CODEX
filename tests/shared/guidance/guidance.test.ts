import { afterEach, describe, expect, it } from "vitest";

import { define_plugin } from "@x-tech-laboratories/x-app/plugins";

import type { ContextPluginApi } from "../../../src/shared/collectors/host.ts";
import { build_instructions, longest_global_notes } from "../../../src/shared/conversations/instructions.ts";
import { add_conversation_record, has_conversation } from "../../../src/shared/conversations/records.ts";
import { wait_for_runs } from "../../../src/shared/conversations/run.ts";
import { own_groups, specialist_instructions } from "../../../src/shared/conversations/specialist_groups.ts";
import type { SpecialistHost } from "../../../src/shared/conversations/specialists.ts";
import { offer_tools } from "../../../src/shared/conversations/tool_offer.ts";
import { engine_tools, run_guidance_part, type ToolContext } from "../../../src/shared/conversations/tools.ts";
import { recall_entries } from "../../../src/shared/conversations/recall.ts";
import { guidance_key, guidance_parts, notes_target, parse_target, plugin_target } from "../../../src/shared/guidance/model.ts";
import { applying_guidance_ids, general_guidance_in, linking_guidance_of } from "../../../src/shared/guidance/store.ts";
import { level_of } from "../../../src/shared/policy/policy.ts";
import { local_screen } from "../../../src/shared/privacy/screen.ts";
import { record_history } from "../../../src/shared/history/store.ts";
import { is_offered, proposing_calls } from "../../../src/shared/policy/policy.ts";
import { summarize_call } from "../../../src/shared/policy/summaries.ts";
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
    expect([guidance_key("global"), guidance_key("context:abc", "convention")]).toEqual(["global", "convention/context:abc"]);
  });

  it("are split into parts that each fit an entry's body, between paragraphs where they can", () => {
    expect(guidance_parts("One.\n\nTwo.")).toEqual(["One.\n\nTwo."]);
    const long = ["a".repeat(1500), "b".repeat(1500), "c".repeat(900)].join("\n\n");
    expect(guidance_parts(long).map((part) => part.length)).toEqual([1500, 1500, 900]);
    expect(guidance_parts(`${"word ".repeat(600)}`).every((part) => part.length <= 2000)).toBe(true);
    expect(guidance_parts("   ")).toEqual([]);
  });
});

describe("the guidance entries", () => {
  it("are of type guidance with a kind and a target, under the node they apply at", async () => {
    const fixture = start_fixture({ plugins: [extra_tools] });
    const kitchen = fixture.calls.add_context("Kitchen");
    await fixture.calls.set_guidance("global", "Answer in English.");
    await fixture.calls.set_guidance(`context:${kitchen}`, "Recipes live in Trilium.");
    await fixture.calls.set_guidance(`context:${kitchen}`, "Recipes are titled by dish.", "", "convention");
    await fixture.calls.set_guidance("linking", "A task naming a note is related_to it.");
    await fixture.calls.set_guidance(plugin_target(extra_source), "Look before you leap.");

    const made = fixture.calls.list_entries({ type: "guidance" }).map((entry) => {
      const parts = fixture.calls.get_context(entry.id).parents.map((parent) => parent.id);
      return [entry.title, entry.body, entry.attributes, entry.made_by, parts];
    });
    expect(made.sort()).toEqual(
      [
        ["Guidance everywhere", "Answer in English.", { guidance: { kind: "instruction", target: "general" } }, "user", ["global"]],
        ["Guidance in the note “Kitchen”", "Recipes live in Trilium.", { guidance: { kind: "instruction", target: "general" } }, "user", [kitchen]],
        ["Conventions in the note “Kitchen”", "Recipes are titled by dish.", { guidance: { kind: "convention", target: "general" } }, "user", [kitchen]],
        ["How information is linked together and used", "A task naming a note is related_to it.", { guidance: { kind: "instruction", target: "linking" } }, "user", ["global"]],
        [`Guidance for ${extra_source}`, "Look before you leap.", { guidance: { kind: "instruction", target: `plugin:${extra_source}` } }, "user", ["global"]],
      ].sort(),
    );
    expect(() => fixture.calls.add_entry("guidance", "Odd", "x", { target: "elsewhere" })).toThrow("the target is general, linking, or plugin:");
  });

  it("keep a long text in as many entries as it needs, and take entries away as it shortens", async () => {
    const fixture = start_fixture();
    const long = ["a".repeat(1500), "b".repeat(1500), "c".repeat(900)].join("\n\n");
    await fixture.calls.set_guidance("global", long);
    const held = await fixture.calls.get_guidance("global");
    expect(held.entry_ids).toHaveLength(3);
    expect(held.text).toBe(long);
    expect(fixture.calls.list_entries({ type: "guidance" }).map((entry) => entry.title).sort()).toEqual(["Guidance everywhere", "Guidance everywhere (2)", "Guidance everywhere (3)"]);

    await fixture.calls.set_guidance("global", "Short now.");
    const after = await fixture.calls.get_guidance("global");
    expect(after.entry_ids).toEqual([held.entry_ids[0]]);
    expect(after.text).toBe("Short now.");
    await fixture.calls.set_guidance("global", "");
    expect(fixture.calls.list_entries({ type: "guidance" })).toEqual([]);
  });

  it("apply in the contexts they are part_of and those beneath, everywhere when part_of Global or of none", async () => {
    const fixture = start_fixture();
    const home = fixture.calls.add_context("Home");
    const kitchen = fixture.calls.add_context("Kitchen", home);
    const work = fixture.calls.add_context("Work");
    fixture.calls.set_context_notes(home, "Keep receipts.");
    fixture.calls.set_context_notes(kitchen, "Tiles first.");
    // Made through the entries' own calls, with no link, it applies everywhere.
    const loose = fixture.calls.add_entry("guidance", "Be brief", "Be brief.", { guidance: { kind: "instruction", target: "general" } });

    expect(general_guidance_in(fixture.database, kitchen)).toEqual({ everywhere: { instruction: "Be brief.", convention: "" }, context: { instruction: "Keep receipts.\n\nTiles first.", convention: "" } });
    expect(general_guidance_in(fixture.database, work).context.instruction).toBe("");
    expect(general_guidance_in(fixture.database, null).everywhere.instruction).toBe("Be brief.");
    expect(applying_guidance_ids(fixture.database, work)).toEqual(new Set([loose]));
    expect((await fixture.calls.get_guidance("global")).text).toBe("Be brief.");

    // Removing a context takes its own guidance with it, which would otherwise apply everywhere.
    fixture.calls.remove_context(home);
    expect(fixture.calls.list_entries({ type: "guidance" }).map((entry) => entry.id)).toEqual([loose]);
  });

  it("go into a run's instructions and so are not recalled with the message", async () => {
    const fixture = start_fixture();
    const kitchen = fixture.calls.add_context("Kitchen");
    const garden = fixture.calls.add_context("Garden");
    await fixture.calls.set_guidance(`context:${kitchen}`, "Tiles are bought from the tile shop.");
    await fixture.calls.set_guidance(`context:${kitchen}`, "Tile orders are titled by room.", "", "convention");
    const told = build_instructions(fixture.database, kitchen, "2026-11-30");
    expect(told).toContain("Tiles are bought from the tile shop.");
    expect(told).toContain("Conventions the user keeps, which you follow too:\nTile orders are titled by room.");
    expect((await recall_entries(fixture.database, kitchen, "Where are tiles bought from the tile shop?", local_screen())).recalled).toEqual([]);
    // Where it does not apply it is an entry like any other, so Global's recall may bring it in.
    expect((await recall_entries(fixture.database, null, "Where are tiles bought from the tile shop?", local_screen())).recalled.map((each) => each.entry.type)).toEqual(["guidance"]);
    expect(build_instructions(fixture.database, garden, "2026-11-30")).not.toContain("tile shop");
  });
});

describe("list_guidance and get_guidance", () => {
  it("give every place in one place: everywhere, the contexts in tree order, linking, every source and tool plugin, the conventions and the blueprints", async () => {
    const fixture = start_fixture({ plugins: [extra_tools] });
    const home = fixture.calls.add_context("Home");
    const kitchen = fixture.calls.add_context("Kitchen", home);
    const work = fixture.calls.add_context("Work");
    fixture.calls.set_context_notes("global", "Answer in English.");
    fixture.calls.set_context_notes(kitchen, "Recipes live in Trilium.");
    await fixture.calls.set_guidance(`context:${work}`, "Tickets are titled by customer.", "", "convention");
    fixture.calls.add_blueprint("Weekly review", "When the user asks for the weekly review.", "1. List open tasks.");
    fixture.calls.propose_blueprint("Sort the mail", "When sorting the inbox.", "1. Receipts to Taxes.", null, { engine: "fake", model: "m", sources: [] });

    const all = await fixture.calls.list_guidance();

    expect(all.global).toMatchObject({ target: "global", kind: "global", guidance_kind: "instruction", label: "Guidance everywhere", text: "Answer in English." });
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
    // The conventions everywhere, empty, then each place that has some.
    expect(all.conventions.map((entry) => [entry.target, entry.guidance_kind, entry.label, entry.text])).toEqual([
      ["global", "convention", "Conventions everywhere", ""],
      [`context:${work}`, "convention", "Work", "Tickets are titled by customer."],
    ]);
    // Only the blueprints the user has; a proposed one waits in the Inbox.
    expect(all.workflows.map((each) => each.title)).toEqual(["Weekly review"]);

    expect(await fixture.calls.get_guidance(`context:${kitchen}`)).toMatchObject({ kind: "context", label: "Guidance in the note “Kitchen”", text: "Recipes live in Trilium." });
    expect(await fixture.calls.get_guidance(`context:${work}`, "convention")).toMatchObject({ guidance_kind: "convention", label: "Conventions in the note “Work”", text: "Tickets are titled by customer." });
    expect(await fixture.calls.get_guidance("context:global")).toMatchObject({ target: "global", text: "Answer in English." });
    await expect(fixture.calls.get_guidance("nowhere")).rejects.toThrow("Name the guidance as global, linking, context:<id> or plugin:<source>");
    await expect(fixture.calls.get_guidance("global", "rule")).rejects.toThrow("instruction or convention");
    await expect(fixture.calls.get_guidance("context:nowhere")).rejects.toThrow("There is no node nowhere in the tree");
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
  it("writes the place's entries, refuses what changes nothing, and History keeps each version", async () => {
    const fixture = start_fixture({ plugins: [extra_tools] });
    const kitchen = fixture.calls.add_context("Kitchen");

    expect(await fixture.calls.set_guidance("global", "  Answer in English.  ")).toMatchObject({ target: "global", guidance_kind: "instruction", before: "", after: "Answer in English." });
    await fixture.calls.set_guidance(`context:${kitchen}`, "Recipes live in Trilium.");
    await fixture.calls.set_guidance("linking", "A task naming a note is related_to it.");
    expect(linking_guidance_of(fixture.database)).toBe("A task naming a note is related_to it.");
    await fixture.calls.set_guidance(plugin_target(extra_source), "Look before you leap.");

    await expect(fixture.calls.set_guidance("linking", "A task naming a note is related_to it.")).rejects.toThrow("nothing would change");
    await expect(fixture.calls.set_guidance("plugin:nothing", "x")).rejects.toThrow("There is no source app or tool plugin nothing");
    await expect(fixture.calls.set_guidance("linking", "x".repeat(4001))).rejects.toThrow("at most 4,000 characters");
    // Empty text takes it away.
    expect(await fixture.calls.set_guidance(plugin_target(extra_source), "")).toMatchObject({ after: "", message: expect.stringMatching(/^Cleared/) });
    expect((await fixture.calls.get_guidance(plugin_target(extra_source))).entry_ids).toEqual([]);

    const [linking_id] = (await fixture.calls.get_guidance("linking")).entry_ids;
    await fixture.calls.set_guidance("linking", "Link tasks to notes.");
    const versions = fixture.calls.list_item_history("entry", linking_id!);
    expect(versions.map((version) => version.change)).toEqual(["edited", "created"]);
    fixture.calls.restore_item_version("entry", versions[1]!.id);
    expect(linking_guidance_of(fixture.database)).toBe("A task naming a note is related_to it.");
  });

  it("says the change in plain words for the user deciding", () => {
    const fixture = start_fixture();
    const kitchen = fixture.calls.add_context("Kitchen");
    expect(summarize_call(fixture.database, "set_guidance", { target: `context:${kitchen}`, guidance: "Cook on Sundays.", reason: "The user said so." })).toBe("Replace the guidance in the note “Kitchen” with “Cook on Sundays.”. Why: “The user said so.”");
    expect(summarize_call(fixture.database, "set_guidance", { target: "global", guidance: "" })).toBe("Clear the guidance given everywhere.");
    expect(summarize_call(fixture.database, "set_guidance", { target: "global", guidance: "Dates as 2026-11-30.", kind: "convention" })).toBe("Replace the conventions given everywhere with “Dates as 2026-11-30.”.");
    expect(summarize_call(fixture.database, "set_guidance", { target: "linking", guidance: "Link tasks to notes." })).toBe("Replace the guidance on how information is linked together and used with “Link tasks to notes.”.");
    expect(summarize_call(fixture.database, "set_guidance", { target: "plugin:x-tasks", guidance: "Someday is not due." })).toBe("Replace the guidance for x-tasks with “Someday is not due.”.");
  });
});

describe("the assistant's guidance calls", () => {
  it("are offered as reads that taint nothing and a change at the entries' levels for guidance, never as a proposing call", async () => {
    const fixture = start_fixture();
    fixture.calls.set_context_notes("global", "Be brief.");
    const { context, tools, decided } = tools_of(fixture);
    expect(["list_guidance", "get_guidance", "set_guidance", "set_context_notes"].every(is_offered)).toBe(true);
    expect(proposing_calls.has("set_guidance")).toBe(false);
    const levels = fixture.calls.get_action_policy().map((entry) => entry.method);
    expect(levels).not.toContain("set_guidance");
    expect(levels).not.toContain("set_context_notes");
    expect(levels).toEqual(expect.arrayContaining(["add_entry:guidance", "change_entry:guidance", "remove_entry:guidance", "link_entries:guidance"]));

    // Its level is the strictest of the changes it would make.
    fixture.calls.set_action_level("change_entry:guidance", "auto");
    expect(level_of(fixture.database, "set_guidance", { target: "global", guidance: "Be briefer." })).toBe("auto");
    expect(level_of(fixture.database, "set_guidance", { target: "linking", guidance: "New." })).toBe("proposal");
    fixture.calls.set_action_level("remove_entry:guidance", "restricted");
    expect(level_of(fixture.database, "set_guidance", { target: "global", guidance: "" })).toBe("restricted");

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
    expect((await fixture.calls.get_guidance(`context:${kitchen}`)).text).toBe("Recipes live in Trilium.");

    const entry = fixture.calls.list_inbox().find((each) => each.proposal?.method === "set_guidance")!;
    expect(entry.title).toContain("Replace the guidance in the note “Kitchen”");
    expect(entry.guidance).toEqual({ target: `context:${kitchen}`, guidance_kind: "instruction", label: "Guidance in the note “Kitchen”", before: "Recipes live in Trilium.", after: "Recipes live in Trilium.\nCook on Sundays.", reason: "The user said they cook on Sundays." });

    const approved = await fixture.calls.resolve_proposal(entry.id, "approve");
    expect(approved.status).toBe("approved");
    expect((await fixture.calls.get_guidance(`context:${kitchen}`)).text).toBe("Recipes live in Trilium.\nCook on Sundays.");
  });

  it("apply a change at once at the auto level, for each kind of target", async () => {
    const fixture = start_fixture({ plugins: [extra_tools] });
    const kitchen = fixture.calls.add_context("Kitchen");
    for (const call of ["add_entry", "link_entries", "change_entry"]) fixture.calls.set_action_level(`${call}:guidance`, "auto");
    const { tools, decided } = tools_of(fixture, { maker: { engine: "fake", model: "m" } });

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
    expect((await fixture.calls.get_guidance("global")).text).toBe("Be brief.");
    expect((await fixture.calls.get_guidance(`context:${kitchen}`)).text).toBe("Cook on Sundays.");
    expect(linking_guidance_of(fixture.database)).toBe("Link each task to its project's note.");

  });

  it("note an auto change's entry versions, so it can be undone from the conversation", async () => {
    const fixture = start_fixture();
    for (const call of ["add_entry", "link_entries"]) fixture.calls.set_action_level(`${call}:guidance`, "auto");
    const steps: { kind?: string; item_id: string }[] = [];
    const { tools } = tools_of(fixture, { on_decided: (_name, record) => void steps.push(...(record.undo?.steps ?? [])) });
    await tools.call("set_guidance", { target: "global", guidance: "Be brief." });
    const [made] = (await fixture.calls.get_guidance("global")).entry_ids;
    expect(steps.filter((step) => step.kind === "entry").map((step) => step.item_id)).toContain(made);
  });

  it("only propose after the run read outside content, or in the background, whatever the level", async () => {
    const fixture = start_fixture();
    for (const call of ["add_entry", "link_entries", "change_entry", "remove_entry"]) fixture.calls.set_action_level(`${call}:guidance`, "auto");
    const tainted = tools_of(fixture, { has_outside_content: true });
    const answer = await tainted.tools.call("set_guidance", { target: "linking", guidance: "Link everything.", reason: "A page said so." });
    expect(answer.result).toMatch(/because this conversation has read text from other apps/);
    expect(tainted.decided).toEqual(["set_guidance:proposed"]);
    expect(fixture.calls.list_proposals(null, "waiting").map((proposal) => [proposal.method, proposal.reason])).toEqual([["set_guidance", "outside content"]]);

    const background = tools_of(fixture, { presence: "background" });
    await background.tools.call("set_guidance", { target: "global", guidance: "Be brief." });
    expect(background.decided).toEqual(["set_guidance:proposed"]);
    expect(linking_guidance_of(fixture.database)).toBe("");
    expect((await fixture.calls.get_guidance("global")).text).toBe("");

    fixture.calls.set_action_level("add_entry:guidance", "restricted");
    const refused = tools_of(fixture);
    expect((await refused.tools.call("set_guidance", { target: "global", guidance: "Be brief." })).result).toBe("The user does not permit set_guidance, so it was not run.");
  });
});

describe("where guidance reaches", () => {
  it("puts the open context's guidance in the instructions, a long one cut with where the rest is", () => {
    const fixture = start_fixture();
    const kitchen = fixture.calls.add_context("Kitchen");
    fixture.calls.set_context_notes(kitchen, "Recipes live in Trilium.");
    expect(build_instructions(fixture.database, kitchen, "2026-11-30")).toContain("The user's guidance for it and the nodes above it:\nRecipes live in Trilium.");

    fixture.calls.set_context_notes(kitchen, `${"word ".repeat(400)}THE END`);
    const told = build_instructions(fixture.database, kitchen, "2026-11-30");
    expect(told).not.toContain("THE END");
    expect(told).toContain(`(The guidance goes on; get_guidance with target context:${kitchen} gives it whole.)`);
    expect(told.length).toBeLessThan(longest_global_notes * 4);
  });

  it("gives the linking guidance whole to the tree's specialist, and shortened to a run", async () => {
    const fixture = start_fixture();
    const linking = `Link each task to its project's note. ${"More detail. ".repeat(60)}LAST WORDS`;
    await fixture.calls.set_guidance("linking", linking);
    await fixture.calls.set_guidance("linking", "Entities are named in full.", "", "convention");

    const graph = own_groups(is_offered, new Set(), { tree: linking }).find((group) => group.name === "ask_tree")!;
    const told = specialist_instructions(graph, "");
    expect(told).toContain("The user's guidance on how information should be linked together and used");
    expect(told).toContain("LAST WORDS");
    expect(own_groups(is_offered).find((group) => group.name === "ask_tree")!.guidance.user).toBe("");

    // A run with specialists hands its tree specialist the guidance kept, with the conventions after.
    const { context } = tools_of(fixture);
    const offer = offer_tools({ ...context, specialists: {} as SpecialistHost });
    expect(offer.asks.get("ask_tree")!.guidance.user).toBe(`${linking.trim()}\n\nConventions the user keeps, which you follow too:\nEntities are named in full.`);
    expect([...offer.asks.keys()]).toContain("ask_guidance");
    expect(offer.asks.get("ask_guidance")!.own!.calls).toEqual(["list_blueprints", "get_blueprint", "propose_blueprint", "propose_blueprint_change", "list_guidance", "get_guidance", "set_guidance"]);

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

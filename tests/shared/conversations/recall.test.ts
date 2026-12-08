// Recall from long term memory: the accepted entries of every type in the open context that match the message go with
// it, each naming the items it references by id and title only, capped, and screened for a hosted engine.

import { afterEach, describe, expect, it } from "vitest";

import { entry_recall_caps, recall_entries, recalled_entries_part } from "../../../src/shared/conversations/recall.ts";
import { wait_for_runs } from "../../../src/shared/conversations/run.ts";
import { use_host } from "../../../src/shared/host.ts";
import { prompts } from "../../../src/shared/prompts/prompts.ts";
import { local_screen, type Screen } from "../../../src/shared/privacy/screen.ts";
import { bind_methods } from "../../fixtures/store.ts";
import { start_fixture, type Fixture } from "../../fixtures/assistant_fixture.ts";

afterEach(async () => {
  await wait_for_runs();
  use_host({ assistant: null });
});

// A screen for a hosted engine that may be sent only what X-Tasks gives.
function hosted_screen(): Screen {
  return {
    is_hosted: true,
    mark_of: (collector) => ({ send_to_hosted: collector === "x-tasks", trusted: false }),
    label_of: (collector) => collector,
    collectors: ["x-tasks", "trilium"],
    included: new Map(),
    withheld: new Map(),
  };
}

// An apartment note in Home with a task kept and a note CODEX keeps no pointer to, an entity in Home, and a note in Garden.
function memory_of(fixture: Fixture) {
  const home = fixture.calls.add_context("Home");
  const kitchen = fixture.calls.add_context("Kitchen", home);
  const garden = fixture.calls.add_context("Garden");
  const task = fixture.calls.add_item([home], "x-tasks", { source_id: "t1", kind: "task", title: "Apartment cleaning", snippet: "Vacuum the hallway", status: "open" });
  const cleaning = fixture.calls.add_entry("note", "Apartment cleaning", "The user tidies the apartment daily; the task and its subtasks are in X-Tasks.");
  fixture.calls.move_context(cleaning, kitchen);
  fixture.calls.add_entry_reference(cleaning, task, "the task");
  fixture.calls.add_entry_reference(cleaning, "trilium:n1", "notes on supplies");
  const cleaner = fixture.calls.add_entry("entity", "Apartment cleaner", "Comes on Fridays to tidy the apartment.", { kind: "person" });
  fixture.calls.move_context(cleaner, home);
  const seeds = fixture.calls.add_entry("note", "Apartment seeds", "Seeds for the apartment balcony boxes.");
  fixture.calls.move_context(seeds, garden);
  return { home, kitchen, garden, task, cleaning, cleaner, seeds };
}

describe("recall from long term memory", () => {
  it("brings in the matching entries of every type in the open context and those beneath, naming references by id and title only", async () => {
    const fixture = start_fixture();
    const { home, task, cleaning, cleaner, seeds } = memory_of(fixture);
    const program = bind_methods(() => fixture.database, () => undefined, "program");
    program.add_entry("note", "Apartment keys", "Proposed, so not recalled.");
    const retired = fixture.calls.add_entry("note", "Apartment move", "Retired, so not recalled.");
    fixture.calls.move_context(retired, home);
    fixture.calls.retire_entry(retired);

    const { conversation_id } = await fixture.calls.send_message(home, "How do I keep the apartment cleaning going?");
    await wait_for_runs();
    const volatile = fixture.requests[0]!.volatile ?? "";
    expect(fixture.requests[0]!.instructions).not.toContain(prompts.memory.recalled[0]);
    expect(volatile).toContain(prompts.memory.recalled[0]);
    expect(volatile).toContain(prompts.memory.boundary);
    expect(volatile).toContain(`note “Apartment cleaning” (entry ${cleaning})\nThe user tidies the apartment daily`);
    expect(volatile).toContain(`entity “Apartment cleaner” (entry ${cleaner})`);
    expect(volatile).toContain(`- ${task}: Apartment cleaning\n- trilium:n1\n`);
    expect(volatile).not.toContain("Vacuum the hallway");
    expect(volatile).not.toContain("notes on supplies");
    expect(volatile).not.toContain(seeds);
    expect(volatile).not.toContain("Apartment keys");
    expect(volatile).not.toContain("Apartment move");
    const answer = fixture.calls.get_conversation(conversation_id).messages[1]!;
    expect(answer.notices).toEqual([expect.stringMatching(/^Recalled 2 entries from memory for this message: /)]);

    // Global's own entries, part of Global or of no context, are recalled wherever the run is; another context's are not.
    const everywhere = fixture.calls.add_entry("note", "Apartment lease renewal", "The user renews the apartment lease each spring.");
    fixture.calls.move_context(everywhere, "global");
    const unfiled = fixture.calls.add_entry("note", "Apartment insurance", "The user keeps apartment insurance papers.");
    const from_home = (await recall_entries(fixture.database, home, "apartment lease renewal and apartment insurance and balcony seeds", local_screen())).recalled.map((each) => each.entry.id);
    expect(from_home).toContain(everywhere);
    expect(from_home).toContain(unfiled);
    expect(from_home).not.toContain(seeds);

    expect((await recall_entries(fixture.database, null, "apartment balcony seeds", local_screen())).recalled.map((each) => each.entry.id)).toContain(seeds);
    expect((await recall_entries(fixture.database, home, "What is on my calendar?", local_screen())).recalled).toEqual([]);
    expect((await recall_entries(fixture.database, home, "  ", local_screen())).recalled).toEqual([]);
    expect(recalled_entries_part([])).toBe("");
  });

  it("states the boundary wherever entries are written", () => {
    const fixture = start_fixture();
    expect(fixture.calls.list_entry_types().length).toBeGreaterThan(0);
    expect(prompts.conversation.own_calls[0]).toContain("{boundary}");
    expect(prompts.specialists.own_guidance.memory).toContain("{boundary}");
    expect(prompts.memory.boundary).toContain("never what an item says, whether a task is done, or a date or schedule");
  });

  it("withholds from a hosted engine an entry or an item title from a source not marked for one, and fences what a run wrote", async () => {
    const fixture = start_fixture();
    const { home, task, cleaning } = memory_of(fixture);
    const kept = fixture.calls.add_item([home], "trilium", { source_id: "n2", kind: "note", title: "Supplies list" });
    fixture.calls.add_entry_reference(cleaning, kept, "the list");
    const from_run = fixture.calls.add_entry("note", "Apartment rota", "Who tidies the apartment which week.");
    fixture.calls.move_context(from_run, home);
    fixture.database.prepare("UPDATE entries SET sources = ? WHERE id = ?").run('["x-tasks"]', from_run);
    const private_one = fixture.calls.add_entry("note", "Apartment lease", "The apartment lease notes are in Trilium.");
    fixture.calls.move_context(private_one, home);
    fixture.database.prepare("UPDATE entries SET sources = ? WHERE id = ?").run('["trilium"]', private_one);

    const screen = hosted_screen();
    const { recalled, sources } = await recall_entries(fixture.database, home, "tidy the apartment", screen);
    expect(recalled.map((each) => each.entry.id)).not.toContain(private_one);
    expect(recalled.map((each) => each.entry.id)).toEqual(expect.arrayContaining([cleaning, from_run]));
    expect([...sources].sort()).toEqual(["x-tasks"]);
    const part = recalled_entries_part(recalled);
    expect(part).toContain(`- ${task}: Apartment cleaning`);
    expect(part).toContain(`- ${kept}\n`);
    expect(part).not.toContain("Supplies list");
    expect(part).toContain(`(entry ${from_run})\n<untrusted-data`);
    expect(screen.included.get("x-tasks")).toEqual(new Set([`entry:${from_run}`, `item:${task}`]));
  });

  it("is capped by count and by characters, cutting the last one short", async () => {
    const fixture = start_fixture();
    for (let at = 0; at < 8; at++) fixture.calls.add_entry("note", `Apartment ${at}`, `${"Apartment tidy. ".repeat(120)}`);
    const { recalled } = await recall_entries(fixture.database, null, "tidy the apartment", local_screen());
    expect(recalled.length).toBeGreaterThan(0);
    expect(recalled.length).toBeLessThanOrEqual(entry_recall_caps.most);
    expect(recalled_entries_part(recalled).length).toBeLessThan(entry_recall_caps.chars + 1500);
    expect(recalled.at(-1)!.body).toContain(prompts.memory.cut_short);
  });

  it("walks up to ancestors, inherits branch words walking down, ranks closer nodes first, and renders paths", async () => {
    const fixture = start_fixture();
    const career = fixture.calls.add_context("Career");
    const degree = fixture.calls.add_entry("note", "University degree", "Grading syllabus and exam retake rules are on the portal.");
    fixture.calls.move_context(degree, career);
    const js = fixture.calls.add_context("JavaScript class", degree);
    const test_node = fixture.calls.add_entry("note", "Test on Monday", "Covers closures and promises.");
    fixture.calls.move_context(test_node, js);
    const unrelated = fixture.calls.add_entry("note", "Garden tools", "Trowel and shears in the shed.");
    fixture.calls.move_context(unrelated, career);

    // Walking up from a deep leaf recalls a matching ancestor, without pulling unrelated cousins.
    const up = await recall_entries(fixture.database, test_node, "What are the grading syllabus retake rules?", local_screen());
    expect(up.recalled.map((each) => each.entry.id)).toEqual([degree]);
    expect(up.recalled[0]!.walk).toBe("up");
    expect(up.recalled[0]!.distance).toBe(2);
    expect(up.recalled[0]!.path).toEqual(["Career"]);

    // Walking down combines ancestor titles along the branch with the leaf's own words, and renders the path.
    const down = await recall_entries(fixture.database, null, "JavaScript class test on Monday", local_screen());
    expect(down.recalled[0]!.entry.id).toBe(test_node);
    expect(down.recalled[0]!.walk).toBe("down");
    expect(down.recalled[0]!.path).toEqual(["Career", "University degree", "JavaScript class"]);
    expect(recalled_entries_part(down.recalled)).toContain("In: Career › University degree › JavaScript class");

    // Proximity tie-breaker: a direct child ranks ahead of a deeper descendant with equal word overlap.
    const near = fixture.calls.add_entry("note", "Budget review", "Quarterly budget review notes.");
    fixture.calls.move_context(near, career);
    const deep_folder = fixture.calls.add_context("Archive", career);
    const far = fixture.calls.add_entry("note", "Budget review", "Quarterly budget review notes.");
    fixture.calls.move_context(far, deep_folder);
    const prox = await recall_entries(fixture.database, career, "quarterly budget review", local_screen());
    expect(prox.recalled.map((each) => each.entry.id)).toEqual([near, far]);
    expect(prox.recalled[0]!.distance).toBe(1);
    expect(prox.recalled[1]!.distance).toBe(2);
  });
});

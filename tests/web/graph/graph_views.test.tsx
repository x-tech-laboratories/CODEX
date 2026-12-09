// @vitest-environment jsdom
import "@x-tech-laboratories/x-app/web/react/test_stubs";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Client } from "@x-tech-laboratories/x-app/electron/bridge";
import { Dialogs } from "@x-tech-laboratories/x-app/web/react/dialog";

// force-graph draws on a canvas jsdom lacks, so a fake keeps what the widget hands it.
const drawings: { calls: Record<string, unknown[][]> }[] = [];
vi.mock("force-graph", () => ({
  default: class {
    calls: Record<string, unknown[][]> = {};
    constructor() {
      drawings.push(this);
      return new Proxy(this, {
        get: (target, name: string) =>
          name in target
            ? (target as unknown as Record<string, unknown>)[name]
            : (...args: unknown[]) => {
                (target.calls[name] ??= []).push(args);
                return name === "zoom" && args.length === 0 ? 1 : name === "centerAt" && args.length === 0 ? { x: 0, y: 0 } : target;
              },
      });
    }
  },
}));

import { wait_for_runs } from "../../../src/shared/conversations/run.ts";
import { index_now, settle_index } from "../../../src/shared/search/indexer.ts";
import { open_index } from "../../../src/shared/search/index_tables.ts";
import { bind_methods, type ContextMethods } from "../../fixtures/store.ts";
import { set_page_api } from "../../../src/web/api.ts";
import { NodePage } from "../../../src/web/contexts/NodePage.tsx";
import { GraphPage, graph_href } from "../../../src/web/graph/GraphPage.tsx";
import { drawn, kinds_of, maker_text, type_name } from "../../../src/web/graph/look.ts";
import { NodePanel, open_node } from "../../../src/web/graph/NodePanel.tsx";
import { start_fixture, type Fixture } from "../../fixtures/assistant_fixture.ts";
import { use_host } from "../../../src/shared/host.ts";
import "../../../src/web/graph/node_widget.tsx";

beforeEach(() => {
  drawings.length = 0;
});

afterEach(async () => {
  cleanup();
  await wait_for_runs();
  await settle_index();
  use_host({ index: null });
  use_host({ assistant: null });
});

function open_page(): Fixture {
  const fixture = start_fixture();
  const index = new DatabaseSync(":memory:");
  open_index(index);
  use_host({ index: { database: () => fixture.database, index: () => index } });
  const calls = Object.fromEntries(Object.entries(fixture.calls).map(([name, call]) => [name, async (...args: unknown[]) => (call as (...args: unknown[]) => unknown)(...args)]));
  set_page_api({ host: "web", calls: calls as unknown as Client<ContextMethods>, device: null, backups: null, on_change: () => () => undefined, on_event: () => () => undefined });
  return fixture;
}

// A garden with a bed inside it, a note of seed orders referencing a task, Ada, and a program's proposals among them.
function garden_of(fixture: Fixture) {
  const program = bind_methods(() => fixture.database, () => undefined, "program");
  const garden = fixture.calls.add_context("Garden");
  const beds = fixture.calls.add_context("Beds", garden);
  const task = fixture.calls.add_item([garden], "x-tasks", { source_id: "t1", kind: "task", title: "Order seeds", uri: "x-tasks://task/t1" });
  const shop = fixture.calls.add_item([garden], "links", { source_id: "https://example.org/seeds", kind: "link", title: "Seed shop", uri: "https://example.org/seeds" });
  const seeds = fixture.calls.add_entry("note", "Seed orders", "Where the **seed orders** are kept.");
  fixture.calls.move_context(seeds, garden);
  fixture.calls.add_entry_reference(seeds, task, "the order");
  const tools = fixture.calls.add_entry("note", "Tools");
  fixture.calls.move_context(tools, beds);
  const ada = fixture.calls.add_entry("entity", "Ada", "", { kind: "person" });
  fixture.calls.link_entries(seeds, ada, "about");
  const company = program.add_entry("entity", "Seed Co", "", { kind: "organisation" }, { item_id: shop, excerpt: "Seeds from Seed Co" });
  const about = program.link_entries(seeds, company, "about", "", "", { item_id: shop });
  const related = program.link_entries(seeds, tools, "related_to");
  fixture.calls.set_context_view(garden, "graph");
  return { garden, beds, task, shop, seeds, tools, ada, company, about, related };
}

// What the drawing was last given.
function drawn_data(): { nodes: { id: string; data: { label: string } }[]; links: { id: string; data: { style?: string } }[] } {
  const calls = drawings.at(-1)!.calls.graphData!;
  return calls.at(-1)![0] as never;
}

async function drawing_ready(): Promise<void> {
  await waitFor(() => expect(drawings.at(-1)?.calls.graphData).toBeTruthy());
}

function callback(name: string): (...args: unknown[]) => void {
  return drawings.at(-1)!.calls[name]!.at(-1)![0] as (...args: unknown[]) => void;
}

describe("a context's Graph view", () => {
  it("draws accepted nodes and links by default, overlays proposed dashed links when toggled, and opens NodePage on node click", async () => {
    const fixture = open_page();
    const { garden, seeds, about } = garden_of(fixture);
    render(<NodePage id={garden} />);
    await drawing_ready();
    expect(screen.getByRole("radio", { name: "Graph" }).getAttribute("aria-checked")).toBe("true");
    // By default only accepted nodes/links are drawn (proposed "Seed Co" is hidden until "Show proposed" is switched on).
    const accepted_labels = drawn_data().nodes.map((node) => node.data.label).sort();
    expect(accepted_labels).toEqual(["Ada", "Beds", "Garden", "Seed orders", "Tools"]);
    expect(accepted_labels).not.toContain("Order seeds");
    expect(screen.getByRole("img", { name: "Graph of Garden" })).toBeTruthy();
    expect(screen.getByRole("heading", { level: 2, name: "Graph" })).toBeTruthy();
    expect(screen.queryByRole("heading", { level: 2, name: /^Items filed here/ })).toBeNull();
    expect(screen.queryByRole("list", { name: "Proposals" })).toBeNull();

    // Toggling "Show proposed" overlays proposed nodes and dashed links.
    fireEvent.click(screen.getByRole("switch", { name: "Show proposed" }));
    await waitFor(() => expect(drawn_data().nodes.map((node) => node.data.label).sort()).toEqual(["Ada", "Beds", "Garden", "Seed Co", "Seed orders", "Tools"]));
    expect(drawn_data().links.find((link) => link.id === about)!.data.style).toBe("dashed");

    // Toggling "Show external items" includes external item nodes such as "Order seeds".
    fireEvent.click(screen.getByRole("switch", { name: "Show external items" }));
    await waitFor(() => expect(drawn_data().nodes.map((node) => node.data.label)).toContain("Order seeds"));
    fireEvent.click(screen.getByRole("switch", { name: "Show external items" }));
    await waitFor(() => expect(drawn_data().nodes.map((node) => node.data.label)).not.toContain("Order seeds"));

    // Clicking a node navigates to its full NodePage.
    act(() => callback("onNodeClick")({ id: seeds }, { detail: 1 }));
    expect(window.location.hash).toBe(`#/context/${seeds}`);
  });

  it("opens a LinkDialog when clicking a link and lets you accept it or jump to an endpoint", async () => {
    const fixture = open_page();
    const { garden, beds, seeds, tools, related } = garden_of(fixture);
    render(
      <>
        <NodePage id={garden} />
        <Dialogs />
      </>,
    );
    await drawing_ready();
    fireEvent.click(screen.getByRole("switch", { name: "Show proposed" }));
    await waitFor(() => expect(drawn_data().links.some((link) => link.id === related)).toBe(true));

    // A structure line opens nothing; a real link opens the LinkDialog.
    act(() => callback("onLinkClick")({ id: `structure:${garden}>${beds}` }));
    expect(screen.queryByRole("dialog")).toBeNull();

    act(() => callback("onLinkClick")({ id: related }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Accept" }));
    await waitFor(() => expect(fixture.calls.get_node_links(seeds).links.find((link) => link.id === related)!.status).toBe("accepted"));
    fireEvent.click(within(dialog).getByRole("button", { name: "Tools" }));
    expect(window.location.hash).toBe(`#/context/${tools}`);
  });

  it("filters by entry type, link type, proposed status, and shows everything when asked", async () => {
    const fixture = open_page();
    const { garden } = garden_of(fixture);
    const kitchen = fixture.calls.add_context("Kitchen");
    const tiles = fixture.calls.add_entry("note", "Tiles");
    fixture.calls.move_context(tiles, kitchen);
    render(<NodePage id={garden} />);
    await drawing_ready();
    await waitFor(() => expect((screen.getByLabelText("Entries") as HTMLSelectElement).options.length).toBeGreaterThan(2));
    fireEvent.change(screen.getByLabelText("Entries"), { target: { value: "note" } });
    await waitFor(() => expect(drawn_data().nodes.map((node) => node.data.label).sort()).toEqual(["Beds", "Garden", "Seed orders", "Tools"]));
    fireEvent.change(screen.getByLabelText("Entries"), { target: { value: "all" } });
    fireEvent.change(screen.getByLabelText("Links"), { target: { value: "about" } });
    fireEvent.click(screen.getByRole("switch", { name: "Show everything" }));
    await waitFor(() => expect(drawn_data().nodes.map((node) => node.data.label)).toContain("Tiles"));
  });

  it("shows an entry in NodePanel with its body and references, links it to another picked through search, and works an entity", async () => {
    const fixture = open_page();
    const { seeds, ada } = garden_of(fixture);
    const bob = fixture.calls.add_entry("entity", "Bob", "", { kind: "person" });
    fixture.calls.link_entries(seeds, bob, "about");
    await index_now();
    const on_pick = vi.fn();
    const on_close = vi.fn();
    const { rerender } = render(
      <>
        <NodePanel node_id={seeds} on_pick={on_pick} on_close={on_close} />
        <Dialogs />
      </>,
    );
    const note = await screen.findByRole("region", { name: "About Seed orders" });
    expect(note.textContent).toContain("Note");
    expect(note.querySelector("strong")!.textContent).toBe("seed orders");
    const references = within(note).getByRole("list", { name: "Items it references" });
    expect(within(references).getByRole("link", { name: "Order seeds" }).getAttribute("href")).toBe("x-tasks://task/t1");
    expect(references.textContent).toContain("the order");

    rerender(
      <>
        <NodePanel node_id={ada} on_pick={on_pick} on_close={on_close} />
        <Dialogs />
      </>,
    );
    const about = await screen.findByRole("region", { name: "About Ada" });
    expect(about.textContent).toContain("Person");
    expect(about.textContent).toContain("Seed orders");

    // Join with Bob, found by search, then undo the join.
    fireEvent.click(within(about).getByRole("button", { name: "Join with…" }));
    fireEvent.change(within(about).getByLabelText("Find the entity it is the same as"), { target: { value: "bob" } });
    fireEvent.click(await within(about).findByRole("button", { name: "Bob" }));
    await waitFor(() => expect(fixture.calls.get_node_links(bob).node.id).toBe(ada));
    fireEvent.click(await screen.findByRole("button", { name: "Undo join" }));
    await waitFor(() => expect(fixture.calls.get_node_links(bob).node.id).toBe(bob));

    // Link to the tools, picked through search.
    const panel = await screen.findByRole("region", { name: "About Ada" });
    fireEvent.change(within(panel).getByLabelText("Find what to link to"), { target: { value: "tools" } });
    fireEvent.click(await within(panel).findByRole("button", { name: "Tools" }));
    await waitFor(() => expect(fixture.calls.get_node_links(ada).links.map((link) => link.other.label).sort()).toEqual(["Seed orders", "Tools"]));

    // Close a link, rename the entity, then remove it after asking.
    const row = (await within(panel).findAllByRole("listitem")).find((each) => each.textContent!.includes("Tools") && each.querySelector("button"))!;
    fireEvent.click(within(row).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(fixture.calls.get_node_links(ada).links.find((link) => link.other.label === "Tools")!.valid_until).not.toBe(""));
    fireEvent.click(within(panel).getByRole("button", { name: "Rename…" }));
    const rename = await screen.findByRole("dialog");
    fireEvent.change(within(rename).getByLabelText("Name"), { target: { value: "Ada L" } });
    fireEvent.change(within(rename).getByLabelText("Other names, with commas between"), { target: { value: "Ada, Countess" } });
    fireEvent.click(within(rename).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(fixture.calls.get_node_links(ada).node).toMatchObject({ label: "Ada L", other_names: ["Ada", "Countess"] }));
    fireEvent.click(within(await screen.findByRole("region", { name: "About Ada L" })).getAllByRole("button", { name: "Remove" })[0]!);
    const confirm = await screen.findByRole("dialog");
    fireEvent.click(within(confirm).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(() => fixture.calls.get_node_links(ada)).toThrow());
  });
});

describe("working the graph by hand", () => {
  it("adds an entity from the Graph page", async () => {
    const fixture = open_page();
    garden_of(fixture);
    render(
      <>
        <GraphPage />
        <Dialogs />
      </>,
    );
    await drawing_ready();
    fireEvent.click(screen.getByRole("button", { name: "New entity…" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Kind"), { target: { value: "place" } });
    fireEvent.change(within(dialog).getByLabelText("Title"), { target: { value: "Allotment" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Add" }));
    await waitFor(() =>
      expect(fixture.calls.list_entries({ type: "entity" }).find((each) => each.title === "Allotment")!.attributes).toEqual({ entity: { kind: "place", other_names: [] } }),
    );
  });
});

describe("the Graph page", () => {
  it("draws every entry, finds one by name and opens its NodePage", async () => {
    const fixture = open_page();
    const { seeds, ada } = garden_of(fixture);
    fixture.calls.add_context("Kitchen");
    render(<GraphPage focus={seeds} />);
    await drawing_ready();
    expect(drawn_data().nodes.map((node) => node.data.label)).toEqual(expect.arrayContaining(["Global", "Kitchen", "Seed orders"]));
    fireEvent.change(screen.getByLabelText("Find an entry"), { target: { value: "ad" } });
    fireEvent.click(screen.getByRole("button", { name: "Ada" }));
    expect(window.location.hash).toBe(`#/context/${ada}`);
    fireEvent.change(screen.getByLabelText("Find an entry"), { target: { value: "nothing like it" } });
    expect(screen.getByText("No entry by that name is shown.")).toBeTruthy();
    expect(graph_href(seeds)).toBe(`#/graph/${seeds}`);
  });
});

describe("how graph things are named", () => {
  it("names types and makers, shapes each type, and draws the tree as plain lines", () => {
    expect(type_name({ type: "note", kind: "" })).toBe("Note");
    expect(type_name({ type: "entity", kind: "organisation" })).toBe("Organisation");
    expect(type_name({ type: "entity", kind: "" })).toBe("Entity");
    expect(type_name({ type: "test_thing", kind: "" })).toBe("Test thing");
    expect(maker_text({ made_by: "user", rule: "", engine: "", model: "" })).toBe("you");
    expect(maker_text({ made_by: "program", rule: "", engine: "", model: "" })).toBe("a program, through a token or MCP");
    expect(maker_text({ made_by: "rule", rule: "same_name", engine: "", model: "" })).toBe("a rule: they share a name");
    expect(maker_text({ made_by: "rule", rule: "new", engine: "", model: "" })).toBe("a rule (new)");
    expect(maker_text({ made_by: "engine", rule: "", engine: "fake", model: "m" })).toBe("fake (m)");
    expect(maker_text({ made_by: "engine", rule: "", engine: "", model: "" })).toBe("the assistant");
    const fixture = open_page();
    const { garden } = garden_of(fixture);
    const view = fixture.calls.get_graph(garden);
    const kinds = kinds_of(view.nodes);
    expect(kinds.map((kind) => [kind.label, kind.shape, kind.tone])).toEqual([
      ["Note", "circle", "series-3"],
      ["Organisation", "hexagon", "series-2"],
      ["Person", "hexagon", "success"],
    ]);
    expect(drawn(view).links.filter((link) => link.id.startsWith("structure:")).every((link) => link.tone === "neutral")).toBe(true);
    open_node({ id: garden });
    expect(window.location.hash).toBe(`#/context/${garden}`);
  });
});

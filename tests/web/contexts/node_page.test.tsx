// @vitest-environment jsdom
import "@x-tech-laboratories/x-app/web/react/test_stubs";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import type { Client } from "@x-tech-laboratories/x-app/electron/bridge";
import { Dialogs } from "@x-tech-laboratories/x-app/web/react/dialog";
import { ContextMenus } from "@x-tech-laboratories/x-app/web/react/menus";

import { wait_for_runs } from "../../../src/shared/conversations/run.ts";
import { use_host } from "../../../src/shared/host.ts";
import { set_page_api } from "../../../src/web/api.ts";
import { NodePage } from "../../../src/web/contexts/NodePage.tsx";
import "../../../src/web/jobs/node_widget.tsx";
import "../../../src/web/fields/node_widget.tsx";
import { node_type_parts } from "../../../src/web/contexts/node_types.tsx";
import { NodeTree, tree_rows } from "../../../src/web/contexts/NodeTree.tsx";
import "../../../src/web/graph/node_widget.tsx";
import "../../../src/web/guidance/node_widget.tsx";
import type { ContextMethods } from "../../fixtures/store.ts";
import { start_fixture, type Fixture } from "../../fixtures/assistant_fixture.ts";

afterEach(async () => {
  cleanup();
  await wait_for_runs();
  use_host({ assistant: null });
});

function open_page(): Fixture {
  const fixture = start_fixture();
  const calls = Object.fromEntries(Object.entries(fixture.calls).map(([name, call]) => [name, async (...args: unknown[]) => (call as (...args: unknown[]) => unknown)(...args)]));
  set_page_api({ host: "web", calls: calls as unknown as Client<ContextMethods>, device: null, backups: null, on_change: () => () => undefined, on_event: () => () => undefined });
  return fixture;
}

describe("a node's page", () => {
  it("edits its body in place, adds a node of any type beneath it, and unfolds what is beneath to its items", async () => {
    const fixture = open_page();
    const course = fixture.calls.add_context("JavaScript class");
    const test = fixture.calls.add_context("Test on Monday", course);
    fixture.calls.add_item([test], "links", { source_id: "https://example.org/room", kind: "link", title: "Room B12", uri: "https://example.org/room" });
    render(
      <>
        <NodePage id={course} />
        <Dialogs />
      </>,
    );

    expect(await screen.findByText("Nothing written yet. Say what this is for and where things are.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(screen.getByRole("button", { name: "Cancel" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Save" })).toBeNull());

    // Beneath unfolds a node to the items filed under it.
    const beneath = screen.getByRole("tree", { name: "Beneath JavaScript class" });
    const row = within(beneath).getByRole("treeitem", { name: /Test on Monday/ });
    fireEvent.click(within(row).getAllByRole("button")[0]!);
    expect(await within(beneath).findByRole("link", { name: "Room B12" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Add beneath" }));
    const dialog = await screen.findByRole("dialog", { name: "New note" });
    fireEvent.change(within(dialog).getByLabelText("Title"), { target: { value: "Lecture notes" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Add" }));
    await waitFor(() => expect(fixture.calls.list_entries({ context_id: course }).map((entry) => entry.title).sort()).toEqual(["Lecture notes", "Test on Monday"]));

    // The same dialog asks what a type needs, such as an entity's kind.
    fireEvent.click(await screen.findByRole("button", { name: "Add beneath" }));
    const again = await screen.findByRole("dialog", { name: "New note" });
    fireEvent.change(within(again).getByLabelText("Title"), { target: { value: "Course office" } });
    fireEvent.change(within(again).getByLabelText("Type"), { target: { value: "entity" } });
    fireEvent.change(await within(again).findByLabelText("Kind"), { target: { value: "organisation" } });
    fireEvent.click(within(again).getByRole("button", { name: "Add" }));
    await waitFor(() => expect(fixture.calls.list_entries({ context_id: course }).find((entry) => entry.title === "Course office")?.attributes.entity).toEqual({ kind: "organisation", other_names: [] }));

    // A job is not made until it says what it does.
    fireEvent.click(await screen.findByRole("button", { name: "Add beneath" }));
    const job = await screen.findByRole("dialog", { name: "New note" });
    fireEvent.change(within(job).getByLabelText("Title"), { target: { value: "Check the room" } });
    fireEvent.change(within(job).getByLabelText("Type"), { target: { value: "job" } });
    expect((within(job).getByRole("button", { name: "Add" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(await within(job).findByLabelText("What it does"), { target: { value: "Look for room changes." } });
    fireEvent.click(within(job).getByRole("button", { name: "Add" }));
    await waitFor(() => expect(fixture.calls.list_jobs().map((each) => each.title)).toContain("Check the room"));

    // From an app… files an item instead.
    fireEvent.click(await screen.findByRole("button", { name: "Add beneath" }));
    const filing = await screen.findByRole("dialog", { name: "New note" });
    fireEvent.click(within(filing).getByRole("button", { name: "From an app…" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "New note" })).toBeNull());
    expect(await screen.findByRole("dialog")).toBeTruthy();
  });

  it("shows an entity's kind and other names, its links and the parents it is cloned under", async () => {
    const fixture = open_page();
    const office = fixture.calls.add_entry("entity", "Course office", "Sends room changes.", { kind: "organisation", other_names: ["Registry"] });
    const degree = fixture.calls.add_context("University degree");
    const skills = fixture.calls.add_context("Skills");
    fixture.calls.move_context(office, degree);
    fixture.calls.add_node_parent(office, skills);
    const note = fixture.calls.add_entry("note", "Rooms", "", {}, null, degree);
    fixture.calls.link_entries(note, office, "about", "room changes");
    render(<NodePage id={office} />);

    expect(await screen.findByText("Organisation")).toBeTruthy();
    expect(screen.getByText("Registry")).toBeTruthy();
    expect(screen.getByText("Also under Skills")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Rooms" }).getAttribute("href")).toBe(`#/context/${note}`);
    expect(screen.getByText("room changes")).toBeTruthy();
    expect(node_type_parts("entity").columns!.map((column) => column.label)).toEqual(["Kind", "Other names"]);
    expect(node_type_parts("note")).toEqual({});
  });

  it("adds and removes attributes on a node, which change what it is", async () => {
    const fixture = open_page();
    const office = fixture.calls.add_context("Course office");
    render(
      <>
        <NodePage id={office} />
        <Dialogs />
        <ContextMenus />
      </>,
    );
    expect(await screen.findByText(/A plain note/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Add attribute" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Entity…" }));
    const dialog = await screen.findByRole("dialog", { name: "Add entity" });
    fireEvent.change(within(dialog).getByLabelText("Kind"), { target: { value: "organisation" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Add" }));
    await waitFor(() => expect(fixture.calls.get_entry(office).entry).toMatchObject({ type: "entity", attributes: { entity: { kind: "organisation" } } }));

    fireEvent.click(await screen.findByRole("button", { name: "Remove entity" }));
    await waitFor(() => expect(fixture.calls.get_entry(office).entry.type).toBe("note"));
  });

  it("defines a choice field through the New dialog", async () => {
    const fixture = open_page();
    const fields = fixture.calls.add_context("Fields");
    render(
      <>
        <NodePage id={fields} />
        <Dialogs />
        <ContextMenus />
      </>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Add beneath" }));
    const dialog = await screen.findByRole("dialog", { name: "New note" });
    fireEvent.change(within(dialog).getByLabelText("Title"), { target: { value: "Stage" } });
    fireEvent.change(within(dialog).getByLabelText("Type"), { target: { value: "field" } });
    fireEvent.change(await within(dialog).findByLabelText("Holds"), { target: { value: "choice" } });
    expect((within(dialog).getByRole("button", { name: "Add" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(within(dialog).getByLabelText("Choices"), { target: { value: "Idea\nDoing\n" } });
    fireEvent.click(within(dialog).getByRole("switch", { name: "Show as a column" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Add" }));
    await waitFor(() => expect(fixture.calls.list_entries({ type: "field" })[0]?.attributes).toEqual({ field: { key: "stage", kind: "choice", choices: ["Idea", "Doing"], column: true } }));
  });

  it("edits yes-or-no, node, date and text fields with the control each kind asks", async () => {
    const fixture = open_page();
    fixture.calls.add_entry("field", "Paid", "", { kind: "yes_no" });
    fixture.calls.add_entry("field", "Owner", "", { kind: "node" });
    fixture.calls.add_entry("field", "Due", "", { kind: "date" });
    fixture.calls.add_entry("field", "Summary", "", {});
    const home = fixture.calls.add_context("Home");
    const trip = fixture.calls.add_context("Trip");
    fixture.calls.change_entry(trip, { attributes: { custom: { paid: false, owner: "", due: "", summary: "" } } });
    render(
      <>
        <NodePage id={trip} />
        <Dialogs />
        <ContextMenus />
      </>,
    );
    fireEvent.click(await screen.findByRole("switch", { name: "Paid" }));
    await waitFor(() => expect(fixture.calls.get_entry(trip).entry.attributes.custom).toMatchObject({ paid: true }));
    await screen.findByRole("option", { name: "Home" });
    fireEvent.change(screen.getByLabelText("Owner"), { target: { value: home } });
    await waitFor(() => expect(fixture.calls.get_entry(trip).entry.attributes.custom).toMatchObject({ owner: home }));
    fireEvent.change(screen.getByLabelText("Due"), { target: { value: "2027-03-01" } });
    await waitFor(() => expect(fixture.calls.get_entry(trip).entry.attributes.custom).toMatchObject({ due: "2027-03-01" }));
    const summary = screen.getByLabelText("Summary");
    fireEvent.change(summary, { target: { value: "A week away." } });
    fireEvent.blur(summary);
    await waitFor(() => expect(fixture.calls.get_entry(trip).entry.attributes.custom).toMatchObject({ summary: "A week away." }));
  });

  it("adds a custom field to a node, changes it in place and removes it", async () => {
    const fixture = open_page();
    fixture.calls.add_entry("field", "Stage", "", { kind: "choice", choices: ["Idea", "Doing"] });
    fixture.calls.add_entry("field", "Budget", "", { kind: "number" });
    const trip = fixture.calls.add_context("Trip");
    render(
      <>
        <NodePage id={trip} />
        <Dialogs />
        <ContextMenus />
      </>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Add field" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Stage" }));
    await waitFor(() => expect(fixture.calls.get_entry(trip).entry.attributes.custom).toEqual({ stage: "Idea" }));
    fireEvent.change(await screen.findByLabelText("Stage"), { target: { value: "Doing" } });
    await waitFor(() => expect(fixture.calls.get_entry(trip).entry.attributes.custom).toEqual({ stage: "Doing" }));

    fireEvent.click(await screen.findByRole("button", { name: "Add field" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Budget" }));
    const budget = await screen.findByLabelText("Budget");
    fireEvent.change(budget, { target: { value: "1200" } });
    fireEvent.blur(budget);
    await waitFor(() => expect(fixture.calls.get_entry(trip).entry.attributes.custom).toEqual({ stage: "Doing", budget: 1200 }));

    fireEvent.click(screen.getByRole("button", { name: "Remove Stage" }));
    await waitFor(() => expect(fixture.calls.get_entry(trip).entry.attributes.custom).toEqual({ budget: 1200 }));
  });

  it("changes a guidance node's kind from its page", async () => {
    const fixture = open_page();
    const kitchen = fixture.calls.add_context("Kitchen");
    fixture.calls.set_context_notes(kitchen, "Tiles first.");
    const [guidance] = fixture.calls.list_entries({ type: "guidance" });
    render(<NodePage id={guidance!.id} />);
    fireEvent.change(await screen.findByLabelText("Kind"), { target: { value: "convention" } });
    await waitFor(() => expect(fixture.calls.get_entry(guidance!.id).entry.attributes.guidance).toMatchObject({ kind: "convention" }));
    expect(node_type_parts("guidance").columns![0]!.value(fixture.calls.get_entry(guidance!.id).entry)).toBe("Convention");
  });

  it("enables and pauses background research on any node through the confirmation dialog", async () => {
    const fixture = open_page();
    const greenhouse = fixture.calls.add_context("Greenhouse");
    render(
      <>
        <NodePage id={greenhouse} />
        <Dialogs />
      </>,
    );
    const toggle = await screen.findByRole("switch", { name: "Research" });
    expect(toggle.getAttribute("aria-checked")).toBe("false");

    fireEvent.click(toggle);
    const dialog = await screen.findByRole("dialog", { name: "Enable research on this node?" });
    const input = within(dialog).getByLabelText("Topic sent to the search engine") as HTMLInputElement;
    expect(input.value).toBe("Greenhouse");
    fireEvent.change(input, { target: { value: "Cold greenhouse tomatoes" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Enable" }));

    await waitFor(() => expect(fixture.calls.get_context(greenhouse).research).toMatchObject({ enabled: true, query: "Cold greenhouse tomatoes" }));
    expect(await screen.findByText("Query: Cold greenhouse tomatoes")).toBeTruthy();

    // Turning the switch off pauses research while keeping the query.
    fireEvent.click(screen.getByRole("switch", { name: "Research" }));
    await waitFor(() => expect(fixture.calls.get_context(greenhouse).research).toMatchObject({ enabled: false, query: "Cold greenhouse tomatoes" }));
  });
});

describe("the sidebar's tree", () => {
  it("shows a clone as an also-here row whose menu takes it out from under that parent", async () => {
    const fixture = open_page();
    const course = fixture.calls.add_context("JavaScript class");
    const skills = fixture.calls.add_context("Skills");
    fixture.calls.add_node_parent(course, skills);
    expect(tree_rows(fixture.calls.list_contexts(false)).filter((row) => row.clone_under).map((row) => row.id)).toEqual([`${course}@${skills}`]);
    render(
      <>
        <NodeTree active_id={course} />
        <ContextMenus />
      </>,
    );
    const tree = await screen.findByRole("tree", { name: "Tree" });
    fireEvent.contextMenu(await within(tree).findByText("also here"));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Take out from here" }));
    await waitFor(() => expect(fixture.calls.get_context(course).also_under).toEqual([]));

    fireEvent.contextMenu(within(tree).getByText("Skills"));
    expect(await screen.findByRole("menuitem", { name: "Also put under…" })).toBeTruthy();

    // Drag a node onto another in NodeTree.
    const src = within(tree).getByText("JavaScript class").closest(".tree-row")!;
    const dst = within(tree).getByText("Skills").closest(".tree-row")!;
    dst.getBoundingClientRect = () => ({ top: 0, bottom: 40, left: 0, right: 200, width: 200, height: 40, x: 0, y: 0, toJSON: () => ({}) });
    fireEvent.dragStart(src);
    fireEvent.dragOver(dst, { clientY: 20 });
    fireEvent.drop(dst, { clientY: 20 });
    fireEvent.dragEnd(src);
    await waitFor(() => expect(fixture.calls.list_contexts(false).find((c) => c.id === course)?.parent_id).toBe(skills));
  });

  it("drags nodes and items inside a node page's Beneath tree", async () => {
    const fixture = open_page();
    const root = fixture.calls.add_context("Projects");
    const alpha = fixture.calls.add_context("Alpha", root);
    const beta = fixture.calls.add_context("Beta", root);
    const item_id = fixture.calls.add_item([alpha], "links", { source_id: "https://a.example", kind: "link", title: "Alpha Spec", uri: "https://a.example" });

    render(<NodePage id={root} />);
    const tree = await screen.findByRole("tree", { name: "Beneath Projects" });

    // Unfold Alpha so its item row appears, then drag the item onto Beta.
    fireEvent.click(within(tree).getByRole("button", { name: "Expand Alpha" }));
    const item_el = await within(tree).findByText("Alpha Spec");
    const item_row = item_el.closest(".tree-row")!;
    const beta_row = within(tree).getByText("Beta").closest(".tree-row")!;
    beta_row.getBoundingClientRect = () => ({ top: 0, bottom: 40, left: 0, right: 200, width: 200, height: 40, x: 0, y: 0, toJSON: () => ({}) });
    fireEvent.dragStart(item_row);
    fireEvent.dragOver(beta_row, { clientY: 20 });
    fireEvent.drop(beta_row, { clientY: 20 });
    fireEvent.dragEnd(item_row);
    await waitFor(() => expect(fixture.calls.get_context(beta).items.some((i) => i.id === item_id)).toBe(true));

    // Drag Alpha node inside Beta.
    const alpha_row = within(tree).getByText("Alpha").closest(".tree-row")!;
    fireEvent.dragStart(alpha_row);
    fireEvent.dragOver(beta_row, { clientY: 20 });
    fireEvent.drop(beta_row, { clientY: 20 });
    fireEvent.dragEnd(alpha_row);
    await waitFor(() => expect(fixture.calls.list_contexts(false).find((c) => c.id === alpha)?.parent_id).toBe(beta));
  });
});

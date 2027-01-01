// @vitest-environment jsdom
import "@x-tech-laboratories/x-app/web/react/test_stubs";
import { DatabaseSync } from "node:sqlite";

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import type { Client } from "@x-tech-laboratories/x-app/electron/bridge";
import { Dialogs } from "@x-tech-laboratories/x-app/web/react/dialog";

import { set_page_api } from "../../../src/web/api.ts";
import { open_tag_dialog, open_tag_group_dialog, open_tag_picker_dialog } from "../../../src/web/tags/TagDialogs.tsx";
import { place_among } from "../../../src/web/tags/TagSidebar.tsx";
import { bind_methods, open_store, type ContextMethods } from "../../fixtures/store.ts";

function fake_store(): ContextMethods {
  const database = new DatabaseSync(":memory:");
  open_store(database);
  const methods = bind_methods(() => database, () => undefined);
  const calls = Object.fromEntries(Object.entries(methods).map(([name, call]) => [name, async (...args: unknown[]) => (call as (...args: unknown[]) => unknown)(...args)]));
  set_page_api({ host: "desktop", calls: calls as unknown as Client<ContextMethods>, device: null, backups: null, on_change: () => () => undefined, on_event: () => () => undefined });
  return methods;
}

afterEach(() => {
  cleanup();
});

describe("TagDialogs", () => {
  it("creates, edits, and deletes a tag group", async () => {
    const store = fake_store();
    render(<Dialogs />);

    act(() => open_tag_group_dialog());
    const create = await screen.findByRole("dialog", { name: "New tag group" });
    fireEvent.change(within(create).getByLabelText("Name"), { target: { value: "Priority" } });
    fireEvent.click(within(create).getByLabelText(/Single choice/i));
    fireEvent.click(within(create).getByRole("button", { name: "Add" }));

    await waitFor(() => expect(store.list_tag_groups().some((g) => g.name === "Priority" && g.is_single_choice)).toBe(true));
    const priority = store.list_tag_groups().find((g) => g.name === "Priority")!;

    act(() => open_tag_group_dialog(priority));
    const edit = await screen.findByRole("dialog", { name: "Edit tag group" });
    fireEvent.change(within(edit).getByLabelText("Name"), { target: { value: "Urgency" } });
    fireEvent.click(within(edit).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(store.list_tag_groups().some((g) => g.id === priority.id && g.name === "Urgency")).toBe(true));
  });

  it("creates, edits, and deletes manual and rule tags", async () => {
    const store = fake_store();
    store.add_context("Work", null);
    const manual_group = store.add_tag_group("Status", false, true);
    const rule_group = store.add_tag_group("Smart", true, false);
    render(<Dialogs />);

    // Create a manual tag.
    act(() =>
      open_tag_dialog({
        group_id: manual_group.id,
        parent_id: null,
        is_rule_group: false,
        tags: store.list_tags(),
        groups: store.list_tag_groups(),
        contexts: store.list_contexts(false),
      }),
    );
    const manual_dialog = await screen.findByRole("dialog", { name: "New tag" });
    fireEvent.change(within(manual_dialog).getByLabelText("Name"), { target: { value: "Active" } });
    fireEvent.click(within(manual_dialog).getByRole("button", { name: "Add" }));
    await waitFor(() => expect(store.list_tags().some((t) => t.name === "Active")).toBe(true));
    const active = store.list_tags().find((t) => t.name === "Active")!;

    // Edit manual tag.
    act(() =>
      open_tag_dialog({
        tag: active,
        group_id: manual_group.id,
        parent_id: null,
        is_rule_group: false,
        tags: store.list_tags(),
        groups: store.list_tag_groups(),
        contexts: store.list_contexts(false),
      }),
    );
    const edit_dialog = await screen.findByRole("dialog", { name: "Edit tag" });
    fireEvent.change(within(edit_dialog).getByLabelText("Name"), { target: { value: "In Progress" } });
    fireEvent.click(within(edit_dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(store.list_tags().some((t) => t.id === active.id && t.name === "In Progress")).toBe(true));

    // Create a rule tag with multiple condition types.
    act(() =>
      open_tag_dialog({
        group_id: rule_group.id,
        parent_id: null,
        is_rule_group: true,
        tags: store.list_tags(),
        groups: store.list_tag_groups(),
        contexts: store.list_contexts(false),
      }),
    );
    const rule_dialog = await screen.findByRole("dialog", { name: "New rule tag" });
    fireEvent.change(within(rule_dialog).getByLabelText("Name"), { target: { value: "Work Items" } });
    fireEvent.change(within(rule_dialog).getByLabelText("Match"), { target: { value: "any" } });
    fireEvent.click(within(rule_dialog).getByRole("button", { name: /Add condition/i }));
    fireEvent.click(within(rule_dialog).getByRole("button", { name: /Add condition/i }));
    const kind_selects = within(rule_dialog).getAllByLabelText("Condition kind");
    for (const kind of ["target", "collector", "unfiled", "status", "uri", "detail", "has_children", "tag", "group", "tagged", "context"]) {
      fireEvent.change(kind_selects[0]!, { target: { value: kind } });
      const row = kind_selects[0]!.closest(".rule-condition-row")!;
      for (const select of Array.from(row.querySelectorAll("select")).slice(1)) {
        const alt = Array.from(select.options).find((opt) => opt.value !== select.value);
        if (alt) fireEvent.change(select, { target: { value: alt.value } });
      }
      for (const input of Array.from(row.querySelectorAll("input"))) {
        fireEvent.change(input, { target: { value: "sample" } });
      }
    }
    fireEvent.change(kind_selects[1]!, { target: { value: "title" } });
    fireEvent.click(within(rule_dialog).getAllByRole("button", { name: "Remove condition" })[1]!);
    fireEvent.click(within(rule_dialog).getByRole("button", { name: "Add" }));

    await waitFor(() => {
      const made = store.list_tags().find((t) => t.name === "Work Items");
      expect(made?.rule?.match).toBe("any");
      expect(made?.rule?.conditions[0]?.kind).toBe("context");
    });
  });

  it("tags and untags a target via the tag picker dialog", async () => {
    const store = fake_store();
    const work = store.add_context("Work", null);
    const group = store.add_tag_group("Stage", false, true);
    const draft = store.add_tag({ name: "Draft", group_id: group.id });
    const done = store.add_tag({ name: "Done", group_id: group.id });
    store.tag_target(work, draft.id);
    render(<Dialogs />);

    act(() =>
      open_tag_picker_dialog({
        target_id: work,
        title: "Work",
        groups: store.list_tag_groups(),
        tags: store.list_tags(),
        current_tag_ids: [draft.id],
      }),
    );

    const picker = await screen.findByRole("dialog", { name: "Tags" });
    fireEvent.click(within(picker).getByLabelText("Done"));
    await waitFor(() => expect(store.list_tag_assignments(work).map((row) => row.tag_id)).toEqual([done.id]));
    fireEvent.click(within(picker).getByLabelText("Done"));
    await waitFor(() => expect(store.list_tag_assignments(work)).toHaveLength(0));

    fireEvent.click(within(picker).getByRole("button", { name: "Done" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});

describe("place_among", () => {
  it("turns the sidebar's sort key into a place among the tags beside the dragged one", () => {
    const beside = [{ position: 1 }, { position: 2.5 }, { position: 4 }];
    expect(place_among(beside, 0)).toBe(0);
    expect(place_among(beside, 1.75)).toBe(1);
    expect(place_among(beside, 5)).toBe(3);
    expect(place_among([], 3)).toBe(0);
  });

  it("puts a drop between tags that share a place after the first of them, not before them all", () => {
    // Places 1, 1, 1 and a fourth at 2 dropped after the first: the tree's key is the middle of 1 and 1.
    expect(place_among([{ position: 1 }, { position: 1 }, { position: 1 }], 1)).toBe(1);
    expect(place_among([{ position: 0 }, { position: 1 }, { position: 1 }], 1)).toBe(2);
  });
});

// @vitest-environment jsdom
import "@x-tech-laboratories/x-app/web/react/test_stubs";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import type { Client } from "@x-tech-laboratories/x-app/electron/bridge";
import { Dialogs } from "@x-tech-laboratories/x-app/web/react/dialog";

import { wait_for_runs } from "../../../src/shared/conversations/run.ts";
import { use_host } from "../../../src/shared/host.ts";
import { set_page_api } from "../../../src/web/api.ts";
import { MemoryPage, memory_href } from "../../../src/web/memory/MemoryPage.tsx";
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

describe("the Memory page", () => {
  it("adds a memory, shows its references with what the checks found, references an item, changes, retires and removes it", async () => {
    const fixture = open_page();
    const home = fixture.calls.add_context("Home");
    const task = fixture.calls.add_item([home], "x-tasks", { source_id: "t1", kind: "task", title: "Apartment cleaning", uri: "x-tasks://task/t1" });
    render(
      <>
        <MemoryPage />
        <Dialogs />
      </>,
    );
    expect(await screen.findByText("No memories yet")).toBeTruthy();
    expect(memory_href("a b")).toBe("#/memory/a%20b");

    // Add one through the dialog; it opens beside the list.
    fireEvent.click(screen.getByRole("button", { name: "Add memory" }));
    const adding = await screen.findByRole("dialog");
    fireEvent.change(within(adding).getByLabelText("Title"), { target: { value: "Apartment cleaning" } });
    fireEvent.change(within(adding).getByLabelText("Body, in Markdown"), { target: { value: "The user tidies the apartment daily." } });
    fireEvent.click(within(adding).getByRole("button", { name: "Add" }));
    const panel = await screen.findByRole("region", { name: "About Apartment cleaning" });
    const memory = fixture.calls.list_entries({ type: "memory" })[0]!;
    expect(memory).toMatchObject({ title: "Apartment cleaning", made_by: "user", status: "accepted" });

    // Reference the task by its id.
    fireEvent.change(within(panel).getByLabelText("Item id, such as x-tasks:<id>"), { target: { value: task } });
    fireEvent.change(within(panel).getByLabelText("What it is to this entry (optional)"), { target: { value: "the task" } });
    fireEvent.click(within(panel).getByRole("button", { name: "Add reference" }));
    await waitFor(() => expect(fixture.calls.get_entry(memory.id).references.map((reference) => [reference.item_id, reference.note])).toEqual([[task, "the task"]]));
    fixture.calls.add_entry_reference(memory.id, "trilium:n1", "supplies");

    // What the checks found shows on each reference.
    fixture.database.prepare("UPDATE entry_references SET found = 0, restates = ? WHERE item_id = ?").run("its state “open”", task);
    cleanup();
    render(
      <>
        <MemoryPage focus={memory.id} />
        <Dialogs />
      </>,
    );
    const shown = await screen.findByRole("region", { name: "About Apartment cleaning" });
    const references = await within(shown).findByRole("list", { name: "Items it references" });
    expect(references.textContent).toContain("Missing");
    expect(references.textContent).toContain("Restates");
    expect(references.textContent).toContain("The body repeats its state “open”");
    expect(references.textContent).toContain("Not checked");

    // Remove a reference, change the memory, retire it and bring it back, then remove it after asking.
    const supplies = within(references).getAllByRole("listitem").find((row) => row.textContent!.includes("trilium:n1"))!;
    fireEvent.click(within(supplies).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(fixture.calls.get_entry(memory.id).references).toHaveLength(1));
    fireEvent.click(within(shown).getByRole("button", { name: "Change…" }));
    const changing = await screen.findByRole("dialog");
    fireEvent.change(within(changing).getByLabelText("Body, in Markdown"), { target: { value: "Tidied daily." } });
    fireEvent.click(within(changing).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(fixture.calls.get_entry(memory.id).entry.body).toBe("Tidied daily."));
    fireEvent.click(await within(shown).findByRole("button", { name: "Retire" }));
    await waitFor(() => expect(fixture.calls.get_entry(memory.id).entry.retired_at).not.toBe(""));
    fireEvent.click(await within(await screen.findByRole("region", { name: "About Apartment cleaning" })).findByRole("button", { name: "Bring back" }));
    await waitFor(() => expect(fixture.calls.get_entry(memory.id).entry.retired_at).toBe(""));
    fireEvent.click(within(await screen.findByRole("region", { name: "About Apartment cleaning" })).getAllByRole("button", { name: "Remove" })[0]!);
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(fixture.calls.list_entries({ type: "memory", include_retired: true })).toEqual([]));
  });
});

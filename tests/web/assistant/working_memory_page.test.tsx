// @vitest-environment jsdom
// The working memory page: a conversation's task tree, notes and decisions and the text the model reads, the conversation
// used last when none is named, following each change as it is kept; and the summary the Assistant links it by.
import "@x-tech-laboratories/x-app/web/react/test_stubs";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import type { Client } from "@x-tech-laboratories/x-app/electron/bridge";

import { add_conversation_record } from "../../../src/shared/conversations/records.ts";
import { wait_for_runs } from "../../../src/shared/conversations/run.ts";
import { empty_memory } from "../../../src/shared/conversations/working_memory.ts";
import { use_host } from "../../../src/shared/host.ts";
import { set_page_api } from "../../../src/web/api.ts";
import { MemoryPanel } from "../../../src/web/assistant/MemoryPanel.tsx";
import { WorkingMemoryPage, working_memory_route, working_memory_summary } from "../../../src/web/assistant/WorkingMemoryPage.tsx";
import { start_fixture, type Fixture } from "../../fixtures/assistant_fixture.ts";
import type { ContextMethods } from "../../fixtures/store.ts";

afterEach(async () => {
  cleanup();
  await wait_for_runs();
  use_host({ assistant: null });
});

// The page against a fresh store, with a way to tell it a change was kept.
function open_page(): { fixture: Fixture; changed: () => void } {
  const fixture = start_fixture();
  const listeners = new Set<(change: null) => void>();
  const calls = Object.fromEntries(Object.entries(fixture.calls).map(([name, call]) => [name, async (...args: unknown[]) => (call as (...args: unknown[]) => unknown)(...args)]));
  set_page_api({
    host: "desktop",
    calls: calls as unknown as Client<ContextMethods>,
    device: null,
    backups: null,
    on_change: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    on_event: () => () => undefined,
  });
  return { fixture, changed: () => listeners.forEach((listener) => listener(null)) };
}

describe("the working memory page", () => {
  it("says so when there is no conversation", async () => {
    open_page();
    render(<WorkingMemoryPage conversation_id={null} />);
    expect(await screen.findByText("No conversations yet")).toBeTruthy();
  });

  it("shows the tree, the notes and the model's text, and follows a change", async () => {
    const { fixture, changed } = open_page();
    const id = add_conversation_record(fixture.database, null);
    fixture.calls.add_working_task(id, "Plan the trip");
    fixture.calls.add_working_task(id, "Book the train", "t1", null, "done", "booked");
    fixture.calls.add_working_note(id, "Go by train.", "decision");
    render(<WorkingMemoryPage conversation_id={null} />);

    expect(await screen.findByText("Plan the trip")).toBeTruthy();
    expect(screen.getByText("Book the train")).toBeTruthy();
    expect(screen.getByText("— booked")).toBeTruthy();
    expect(screen.getByText("Go by train.")).toBeTruthy();
    expect(screen.getByText("decision")).toBeTruthy();
    expect(document.querySelector("pre")!.textContent).toContain("t1 [todo] Plan the trip\n  t2 [done] Book the train — booked");

    fixture.calls.add_working_task(id, "Book the hotel", "t1");
    changed();
    expect(await screen.findByText("Book the hotel")).toBeTruthy();
  });

  it("shows empty parts plainly for the conversation named", async () => {
    const { fixture } = open_page();
    const id = add_conversation_record(fixture.database, null);
    render(<WorkingMemoryPage conversation_id={id} />);
    expect(await screen.findByText("No tasks yet")).toBeTruthy();
    expect(screen.getByText("No notes yet")).toBeTruthy();
    await waitFor(() => expect(screen.getByRole("combobox", { name: "Conversation" })).toBeTruthy());
  });

  it("sums it up and routes to it", () => {
    expect(working_memory_summary(empty_memory())).toBe("no tasks · 0 notes");
    const memory = { ...empty_memory(), tasks: [{ id: "t1", parent: null, text: "a", status: "done" as const, note: "" }, { id: "t2", parent: null, text: "b", status: "todo" as const, note: "" }], notes: [{ id: "n1", kind: "note" as const, text: "x" }] };
    expect(working_memory_summary(memory)).toBe("1 of 2 tasks closed · 1 note");
    expect(working_memory_route("a b")).toBe("#/working-memory/a%20b");
  });
});

describe("the Assistant pane's working memory", () => {
  it("shows nothing while empty, then the tasks indented with a link and Clear once no reply is written", async () => {
    const { fixture } = open_page();
    const id = add_conversation_record(fixture.database, null);
    const { container, rerender } = render(<MemoryPanel conversation_id={id} memory={empty_memory()} is_running={false} />);
    expect(container.innerHTML).toBe("");

    fixture.calls.add_working_task(id, "Tidy the tree");
    const memory = fixture.calls.add_working_task(id, "Merge Uni", "t1", null, "done", "merged");
    rerender(<MemoryPanel conversation_id={id} memory={memory} is_running={true} />);
    expect(screen.getByText(/Working memory: 1 of 2 tasks closed/)).toBeTruthy();
    expect(screen.getByText("Merge Uni").closest("li")!.getAttribute("style")).toContain("1rem");
    expect(screen.getByRole("link", { name: "Open working memory" }).getAttribute("href")).toBe(working_memory_route(id));
    expect(screen.queryByRole("button", { name: "Clear" })).toBeNull();

    rerender(<MemoryPanel conversation_id={id} memory={memory} is_running={false} />);
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    await waitFor(() => expect(fixture.calls.get_working_memory(id).tasks).toEqual([]));
  });
});

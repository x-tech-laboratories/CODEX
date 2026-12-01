// @vitest-environment jsdom
import "@x-tech-laboratories/x-app/web/react/test_stubs";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Client } from "@x-tech-laboratories/x-app/electron/bridge";

import { add_conversation_record } from "../../../src/shared/conversations/records.ts";
import { wait_for_runs } from "../../../src/shared/conversations/run.ts";
import { guidance_anchor, guidance_key } from "../../../src/shared/guidance/model.ts";
import { record_history } from "../../../src/shared/history/store.ts";
import { add_proposal } from "../../../src/shared/policy/proposals.ts";
import type { ContextMethods } from "../../fixtures/store.ts";
import { set_page_api } from "../../../src/web/api.ts";
import { NodePage } from "../../../src/web/contexts/NodePage.tsx";
import { GuidancePage } from "../../../src/web/guidance/GuidancePage.tsx";
import { InboxPage } from "../../../src/web/inbox/InboxPage.tsx";
import "../../../src/web/guidance/node_widget.tsx";
import { start_fixture, type Fixture } from "../../fixtures/assistant_fixture.ts";
import { use_host } from "../../../src/shared/host.ts";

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

describe("the Guidance page", () => {
  it("shows every kind of guidance in its section, each linking back to where else it is edited", async () => {
    const fixture = open_page();
    const home = fixture.calls.add_context("Home");
    const kitchen = fixture.calls.add_context("Kitchen", home);
    fixture.calls.set_context_notes("global", "Answer in English.");
    fixture.calls.set_context_notes(kitchen, "Recipes live in Trilium.");
    await fixture.calls.set_guidance("linking", "Link each task to its project's note.");
    await fixture.calls.set_guidance(`context:${kitchen}`, "Recipes are titled by dish.", "", "convention");
    const blueprint = fixture.calls.add_blueprint("Weekly review", "When the user asks for the weekly review.", "1. List open tasks.");
    render(<GuidancePage />);

    const [global, global_conventions] = await screen.findAllByRole("article", { name: "Everywhere" });
    expect(within(global!).getByRole("link", { name: "Open Global" }).getAttribute("href")).toBe("#/context/global");
    expect(within(global!).getByRole("textbox", { name: "Everywhere" })).toBeTruthy();
    expect(global_conventions!.id).toBe(guidance_anchor(guidance_key("global", "convention")));
    expect(within(global_conventions!).getByText("No guidance yet.")).toBeTruthy();

    const [kitchen_entry, kitchen_conventions] = screen.getAllByRole("article", { name: "Kitchen" });
    expect(kitchen_entry!.id).toBe(guidance_anchor(`context:${kitchen}`));
    expect(within(kitchen_entry!).getByRole("link", { name: "Open the context" }).getAttribute("href")).toBe(`#/context/${kitchen}`);
    // The conventions have a section of their own.
    expect(kitchen_conventions!.id).toBe(guidance_anchor(guidance_key(`context:${kitchen}`, "convention")));
    expect(within(kitchen_conventions!).getByRole("textbox", { name: "Kitchen" })).toBeTruthy();

    const linking = screen.getByRole("article", { name: "How information is linked together and used" });
    expect(within(linking).getByRole("link", { name: "Open the graph" })).toBeTruthy();

    expect(screen.getByText("Weekly review").closest("a")!.getAttribute("href")).toBe(`#/blueprint/${encodeURIComponent(blueprint)}`);
    expect(screen.getByText("When the user asks for the weekly review.")).toBeTruthy();
  });

  it("shows an entry with none yet as such, with Add opening its field, and scrolls to and marks the entry its route names", async () => {
    const fixture = open_page();
    const home = fixture.calls.add_context("Home");
    const scrolled = vi.fn();
    Element.prototype.scrollIntoView = scrolled;
    render(<GuidancePage focus={`context:${home}`} />);

    const entry = await screen.findByRole("article", { name: "Home" });
    expect(entry.className).toContain("picked");
    await waitFor(() => expect(scrolled).toHaveBeenCalled());
    expect(within(entry).getByText("No guidance yet.")).toBeTruthy();
    expect(within(entry).queryByRole("textbox")).toBeNull();
    fireEvent.click(within(entry).getByRole("button", { name: /Add/ }));
    expect(await within(entry).findByRole("textbox", { name: "Home" })).toBeTruthy();
    expect(screen.getAllByRole("article", { name: "Everywhere" })[0]!.className).not.toContain("picked");
  });
});

describe("the portals", () => {
  it("show a node's guidance beneath it on its page, a guidance node with its kind", async () => {
    const fixture = open_page();
    const kitchen = fixture.calls.add_context("Kitchen");
    fixture.calls.set_context_notes(kitchen, "Tiles first.");
    const [guidance] = fixture.calls.list_entries({ type: "guidance", context_id: kitchen });
    render(<NodePage id={kitchen} />);
    const link = await screen.findByRole("link", { name: "Guidance in the note “Kitchen”" });
    expect(link.getAttribute("href")).toBe(`#/context/${guidance!.id}`);
    cleanup();
    render(<NodePage id={guidance!.id} />);
    expect(await screen.findByText("Tiles first.")).toBeTruthy();
    expect(screen.getByLabelText("Kind")).toBeTruthy();
  });
});

describe("a proposed change to guidance in the Inbox", () => {
  it("shows which guidance, why, what would change, and opens its entry on the Guidance page", async () => {
    const fixture = open_page();
    fixture.calls.set_context_notes("global", "Answer in English.");
    add_conversation_record(fixture.database, null, "general");
    record_history(fixture.database);
    const args = { target: "global", guidance: "Answer in English.\nBe brief.", reason: "The user asked for shorter answers." };
    add_proposal(fixture.database, { conversation_id: "general", method: "set_guidance", arguments: args, summary: "Replace the guidance given everywhere.", reason: "level", sources: [] });
    render(<InboxPage />);

    expect(await screen.findByText(/What would change in Guidance everywhere/)).toBeTruthy();
    expect(screen.getByText("Why: The user asked for shorter answers.")).toBeTruthy();
    expect(screen.getByLabelText("What would change").textContent).toContain("+ Be brief.");
    expect(screen.getByRole("link", { name: "Open in Guidance" }).getAttribute("href")).toBe("#/guidance/global");

    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    await waitFor(async () => expect((await fixture.calls.get_guidance("global")).text).toBe("Answer in English.\nBe brief."));
  });
});

// @vitest-environment jsdom
import "@x-tech-laboratories/x-app/web/react/test_stubs";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import type { Client } from "@x-tech-laboratories/x-app/electron/bridge";

import type { ContextMethods } from "../../fixtures/store.ts";
import { set_page_api } from "../../../src/web/api.ts";
import { call_words } from "../../../src/web/assistant/AssistantSettings.tsx";
import { day_words } from "../../../src/web/mood/MoodSettings.tsx";
import { forget_page_plugins } from "../../../src/web/plugins/plugins.tsx";
import { SettingsView } from "../../../src/web/settings/SettingsView.tsx";
import { start_fixture, type Fixture } from "../../fixtures/assistant_fixture.ts";
import { use_host } from "../../../src/shared/host.ts";

afterEach(() => {
  cleanup();
  forget_page_plugins();
  use_host({ assistant: null });
});

function open_settings(choose_engine: boolean): Fixture {
  const fixture = start_fixture({ choose_engine });
  const calls = Object.fromEntries(Object.entries(fixture.calls).map(([name, call]) => [name, async (...args: unknown[]) => (call as (...args: unknown[]) => unknown)(...args)]));
  set_page_api({ host: "web", calls: calls as unknown as Client<ContextMethods>, device: null, backups: null, on_change: () => () => undefined, on_event: () => () => undefined });
  render(<SettingsView />);
  return fixture;
}

function section(heading: string): HTMLElement {
  return screen.getByRole("heading", { name: heading }).closest("section")!;
}

describe("the mood's settings", () => {
  it("switch the mood and its tone, show it now, and keep dates the user adds and removes", async () => {
    const fixture = open_settings(true);
    const mood = await waitFor(() => section("Mood"));
    fireEvent.click(await within(mood).findByLabelText("Mood colours the tone of replies"));
    await waitFor(() => expect(fixture.calls.get_settings()["mood.tone"]).toBe(false));
    fireEvent.click(within(mood).getByLabelText("Mood"));
    await waitFor(() => expect(fixture.calls.get_settings()["mood.enabled"]).toBe(false));

    fireEvent.change(within(mood).getByLabelText("Day"), { target: { value: "2026-11-27" } });
    fireEvent.change(within(mood).getByLabelText("What it is"), { target: { value: "My birthday" } });
    fireEvent.click(within(mood).getByRole("button", { name: "Add" }));
    await waitFor(() => expect(fixture.calls.list_mood_dates()).toEqual([{ day: "11-27", label: "My birthday", kind: "birthday" }]));
    expect(await within(mood).findByText(/: My birthday$/)).toBeTruthy();
    fireEvent.click(within(mood).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(fixture.calls.list_mood_dates()).toEqual([]));
    expect(day_words("11-27")).toMatch(/27/);
  });
});

describe("the assistant's settings", () => {
  it("choose the engine that answers, and list each bundled engine with its own settings", async () => {
    const fixture = open_settings(false);

    // Two or three choices are a row of radio buttons since X-App 0.222.
    const choice = await screen.findByRole("radiogroup", { name: "Answering" });
    await waitFor(() => expect(within(choice).getAllByRole("radio").map((option) => option.textContent)).toEqual(["None", "Fake"]));
    fireEvent.click(within(choice).getByRole("radio", { name: "Fake" }));
    await waitFor(() => expect(fixture.calls.get_settings().engine).toBe("fake"));

    const engine = section("Engine");
    expect(await within(engine).findByText("Anthropic")).toBeTruthy();
    expect(within(engine).getByText("OpenAI-compatible")).toBeTruthy();
    // The engines are not listed again among the collectors.
    expect(within(section("Plugins")).queryByText("Anthropic")).toBeNull();
  });

  it("keep each reply's thinking until the user turns Keep thinking off", async () => {
    const fixture = open_settings(true);

    const keep = await within(await waitFor(() => section("Engine"))).findByLabelText("Keep thinking");
    expect(keep.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(keep);

    await waitFor(() => expect(fixture.calls.get_settings().keep_thinking).toBe(false));
  });

  it("keep a chosen engine that is not running in the choice", async () => {
    const fixture = open_settings(false);
    fixture.calls.set_setting("engine", "gone");
    cleanup();
    render(<SettingsView />);
    const choice = await screen.findByRole("radiogroup", { name: "Answering" });
    expect(within(choice).getByRole("radio", { name: "gone (not running)" }).getAttribute("aria-checked")).toBe("true");
  });

  it("set each change's level in plain words, marking the riskier ones", async () => {
    const fixture = open_settings(true);
    const policy = await waitFor(() => section("Action policy"));

    const rename = (await within(policy).findByLabelText("Rename context")) as HTMLSelectElement;
    expect([...rename.options].map((option) => option.text)).toEqual(["Never", "Ask me first", "Allowed while I'm in the conversation", "Allowed, even in the background"]);
    expect(rename.value).toBe("proposal");
    expect(within(policy).queryByText("risky")).toBeNull();
    // A change to entries has a level per entry type.
    expect(((await within(policy).findByLabelText("Add entry (note)")) as HTMLSelectElement).value).toBe("proposal");
    expect(within(policy).getAllByText("deletes").length).toBeGreaterThan(0);

    fireEvent.change(rename, { target: { value: "auto" } });
    await waitFor(() => expect(fixture.calls.get_action_policy().find((entry) => entry.method === "rename_context")!.level).toBe("auto"));
    expect(await within(policy).findByText("risky")).toBeTruthy();
    fireEvent.change(within(policy).getByLabelText("Remove context"), { target: { value: "background" } });
    expect(await within(policy).findByText("most risky")).toBeTruthy();
  });

  it("name each call in words", () => {
    expect(call_words("add_contexts_from_feed_group")).toBe("Add contexts from feed group");
    expect(call_words("add_entry_reference:note")).toBe("Add entry reference (note)");
  });
});

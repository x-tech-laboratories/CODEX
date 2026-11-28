// @vitest-environment jsdom
import "@x-tech-laboratories/x-app/web/react/test_stubs";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Client } from "@x-tech-laboratories/x-app/electron/bridge";
import { Dialogs } from "@x-tech-laboratories/x-app/web/react/dialog";

import type { SyncDeviceClient, SyncStatus } from "@x-tech-laboratories/x-app/sync_protocol";
import { method_names, setting_defaults, type ContextMethods } from "../../../src/shared/store.ts";
import { set_page_api } from "../../../src/web/api.ts";
import { forget_page_plugins } from "../../../src/web/plugins/plugins.tsx";
import { SettingsView } from "../../../src/web/settings/SettingsView.tsx";

afterEach(() => {
  cleanup();
  forget_page_plugins();
});

// The two settings calls, and every other call failing as a call this test does not answer.
function fake_calls(saved: Record<string, unknown>): Client<ContextMethods> {
  const known = {
    get_settings: vi.fn(async () => ({ ...setting_defaults, ...saved })),
    set_setting: vi.fn(async (key: string, value: unknown) => {
      saved[key] = value;
    }),
  };
  const unanswered = Object.fromEntries(method_names.map((name) => [name, async () => Promise.reject(new Error(`${name} is not answered here`))]));
  return { ...unanswered, ...known } as unknown as Client<ContextMethods>;
}

describe("settings", () => {
  it("saves how often items refresh, and shows no Sync in a browser", async () => {
    const calls = fake_calls({});
    set_page_api({ host: "web", calls, device: null, backups: null, on_change: () => () => undefined, on_event: () => () => undefined });
    render(<SettingsView />);

    const minutes = await screen.findByLabelText("Refresh every");
    expect((minutes as HTMLInputElement).value).toBe("30");
    fireEvent.change(minutes, { target: { value: "10" } });
    fireEvent.blur(minutes);
    await waitFor(() => expect(calls.set_setting).toHaveBeenCalledWith("refresh_minutes", 10));
    expect(screen.queryByText("Sync")).toBeNull();
  });

  it("lists every collector with whether it is set up", async () => {
    const calls = fake_calls({ plugins: { "codex.trilium": { enabled: true, settings: { address: "https://notes.example.org", token: "hidden" } } } });
    set_page_api({ host: "web", calls, device: null, backups: null, on_change: () => () => undefined, on_event: () => () => undefined });
    render(<><SettingsView /><Dialogs /></>);

    for (const name of ["Files", "X-Tasks", "Trilium", "Web links", "Email"]) expect(await screen.findByText(name)).toBeTruthy();
    const trilium_row = screen.getByText("Trilium").closest(".setting-row") as HTMLElement;
    expect(within(trilium_row).getByText("On")).toBeTruthy();
    const tasks_row = screen.getByText("X-Tasks").closest(".setting-row") as HTMLElement;
    expect(within(tasks_row).getByText("Not set up")).toBeTruthy();
  });

  it("offers sync with the paired devices on a device, through the base app's Sync", async () => {
    const status: SyncStatus = { state: "off", device: "laptop-device-id", name: "CODEX on a test", addresses: [], peers: [], last_synced_at: "", pending_changes: 0, error: "" };
    const device = { get_sync_status: vi.fn(async () => status) } as unknown as SyncDeviceClient;
    set_page_api({ host: "desktop", calls: fake_calls({}), device, backups: null, on_change: () => () => undefined, on_event: () => () => undefined });
    render(<><SettingsView /><Dialogs /></>);

    expect((await screen.findAllByText("Sync")).length).toBeGreaterThan(0);
    await waitFor(() => expect(device.get_sync_status).toHaveBeenCalled());
  });

  it("shows the server's backups in a browser and takes one by hand", async () => {
    const taken = { name: "context-2026-11-10T09-30-00Z.db", taken_at: "2026-11-10T09:30:00Z", is_automatic: false, size_bytes: 4096 };
    const backups = {
      list_backups: vi.fn(async () => [taken]),
      create_backup: vi.fn(async () => taken),
      restore_backup: vi.fn(),
      remove_backup: vi.fn(),
      get_backup_schedule: vi.fn(async () => ({ automatic: true, to_keep: 14 })),
      set_backup_schedule: vi.fn(),
    };
    set_page_api({ host: "web", calls: fake_calls({}), device: null, backups, on_change: () => () => undefined, on_event: () => () => undefined });
    render(<><SettingsView /><Dialogs /></>);

    expect((await screen.findAllByText("Server")).length).toBeGreaterThan(0);
    expect((await screen.findAllByText("Backups")).length).toBeGreaterThan(0);
    expect(screen.queryByText("Sync")).toBeNull();
    await waitFor(() => expect(backups.list_backups).toHaveBeenCalled());
    fireEvent.click(await screen.findByRole("button", { name: "Back up" }));
    await waitFor(() => expect(backups.create_backup).toHaveBeenCalled());
  });
});

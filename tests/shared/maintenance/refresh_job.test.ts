import { DatabaseSync } from "node:sqlite";

import { afterEach, describe, expect, it, vi } from "vitest";

import { define_plugin } from "@x-tech-laboratories/x-app/plugins";

import { app_info } from "../../../src/shared/collectors/collector.ts";
import type { ContextPluginApi } from "../../../src/shared/collectors/host.ts";
import type { RefreshReport } from "../../../src/shared/contexts/model.ts";
import { clear_host, use_host } from "../../../src/shared/host.ts";
import { register_device } from "../../../src/shared/jobs/records.ts";
import { keep_maintaining, run_due_jobs, tick, type MaintenanceHost } from "../../../src/shared/maintenance/loop.ts";
import { open_index } from "../../../src/shared/search/index_tables.ts";
import { bind_methods, open_store, start_assistant } from "../../fixtures/store.ts";

// A collector whose app says each item's title, or fails when asked to.
function tasks_plugin(answer: () => Promise<Record<string, { source_id: string; kind: string; title: string }>>) {
  return define_plugin<ContextPluginApi>({
    id: "tests.tasks",
    name: "Tasks",
    version: "1.0.0",
    app: app_info.id,
    start: (context) => context.provide("collector", "tasks", { label: "Tasks", kinds: ["task"], resolve: async () => answer() }),
  });
}

const renamed = async () => ({ t1: { source_id: "t1", kind: "task", title: "Order more seeds" } });

// A store on the device that runs background work, holding one task, with the assistant and maintenance hosts set.
function open_device(clock = { now: 60 * 60_000 }) {
  const database = new DatabaseSync(":memory:");
  open_store(database);
  const index = new DatabaseSync(":memory:");
  open_index(index);
  const store = bind_methods(() => database, () => undefined);
  register_device(database, "Test laptop", "desktop", Date.now());
  const garden = store.add_context("Garden", null);
  store.add_item([garden], "tasks", { source_id: "t1", kind: "task", title: "Order seeds" }, "");
  start_assistant({ database: () => database, announce: () => undefined, emit: () => undefined });
  const reports: RefreshReport[] = [];
  const host: MaintenanceHost = { database: () => database, index: () => index, device: "Test laptop", kind: "desktop", now: () => clock.now, wait_ms: 1, on_refreshed: (report) => reports.push(report) };
  use_host({ maintenance: host });
  return { database, store, garden, reports, clock, host };
}

afterEach(() => {
  clear_host();
  vi.restoreAllMocks();
});

describe("refreshing the items as a maintenance job", () => {
  it("refreshes once its minutes have passed, and not again before", async () => {
    use_host({ plugins: [tasks_plugin(renamed)] });
    const { store, garden, reports, clock } = open_device();

    await run_due_jobs();
    expect(reports.map((report) => report.updated)).toEqual([1]);
    expect(store.get_context(garden).items[0]!.title).toBe("Order more seeds");

    clock.now += 29 * 60_000;
    await run_due_jobs();
    expect(reports).toHaveLength(1);
    clock.now += 60_000;
    await run_due_jobs();
    expect(reports.map((report) => report.updated)).toEqual([1, 0]);
  });

  it("is left out of the tick, which keeps to the jobs without a clock of their own", async () => {
    use_host({ plugins: [tasks_plugin(renamed)] });
    const { reports } = open_device();

    const report = await tick();

    expect(report.jobs.map((job) => job.key)).not.toContain("refresh");
    expect(reports).toEqual([]);
  });

  it("refreshes only on the device chosen for background work, and not while it is paused or turned off", async () => {
    use_host({ plugins: [tasks_plugin(renamed)] });
    const { store, reports } = open_device();

    store.set_setting("background.paused", true);
    await run_due_jobs();
    store.set_setting("background.paused", false);
    store.set_setting("background.device", "another-device");
    await run_due_jobs();
    store.set_setting("refresh_minutes", 0);
    await run_due_jobs();

    expect(reports).toEqual([]);
  });

  it("keeps the run with what it found, and logs each collector that could not answer", async () => {
    use_host({ plugins: [tasks_plugin(async () => Promise.reject(new Error("Tasks is down")))] });
    const { store, reports } = open_device();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    const [outcome] = await run_due_jobs();

    expect(warn.mock.calls.flat().join(" ")).toContain("Tasks is down");
    expect(reports).toHaveLength(1);
    expect(outcome?.ran).toBe(true);
    const job = store.list_maintenance_jobs().find((each) => each.key === "refresh")!;
    expect(job.last_run?.note).toContain("Tasks is down");
  });

  it("is looked at each minute by the maintenance loop", async () => {
    vi.useFakeTimers();
    try {
      const { reports, host } = open_device();
      const loop = keep_maintaining(host, 60_000);
      await vi.advanceTimersByTimeAsync(60_000);
      await vi.waitFor(() => expect(reports).toHaveLength(1));
      await loop.stop();
    } finally {
      vi.useRealTimers();
    }
  });
});

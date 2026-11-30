// The self-maintenance loop: built-in jobs chosen by what changed, each with a budget, skipped when there is nothing
// to do, run by the one device chosen, paused by a switch, waiting for a live conversation, under the action policy,
// with background model work on a local engine unless a hosted one is allowed.

import { DatabaseSync } from "node:sqlite";

import { afterEach, describe, expect, it } from "vitest";

import { define_plugin } from "@x-tech-laboratories/x-app/plugins";

import type { FoundItem } from "../../../src/shared/collectors/collector.ts";
import type { ContextPlugin, ContextPluginApi } from "../../../src/shared/collectors/host.ts";

import { wait_for_runs } from "../../../src/shared/conversations/run.ts";
import { check_jobs, wait_for_job } from "../../../src/shared/jobs/runner.ts";
import { device_id_of } from "../../../src/shared/devices.ts";
import { register_device, runs_here } from "../../../src/shared/jobs/records.ts";
import { digest_lines } from "../../../src/shared/maintenance/digest.ts";
import { keep_maintaining, run_maintenance_job, settle_maintenance, tick, type MaintenanceHost } from "../../../src/shared/maintenance/loop.ts";
import { maintenance_jobs } from "../../../src/shared/maintenance/model.ts";
import { mood_state } from "../../../src/shared/mood/mood.ts";
import { page_only_methods } from "../../fixtures/store.ts";
import { open_index } from "../../../src/shared/search/index_tables.ts";
import { settle_index } from "../../../src/shared/search/indexer.ts";
import { page_only, settings_store } from "../../fixtures/store.ts";
import { start_fixture, type Fixture } from "../../fixtures/assistant_fixture.ts";
import { use_host } from "../../../src/shared/host.ts";

afterEach(async () => {
  await settle_maintenance();
  await settle_index();
  await wait_for_job();
  await wait_for_runs();
  use_host({ maintenance: null });
  use_host({ jobs: null });
  use_host({ index: null });
  use_host({ assistant: null });
});

// ── Fakes ────────────────────────────────────────────────────────────────────

const day = 86_400_000;

// A collector of notes whose text it gives for the index, counting each read.
function notes_plugin(texts: Map<string, string>, reads: string[][]): ContextPlugin {
  return define_plugin<ContextPluginApi>({
    id: "tests.notes",
    name: "Notes",
    version: "1.0.0",
    start: (context) =>
      context.provide("collector", "notes", {
        label: "Notes",
        kinds: ["note"],
        resolve: async (ids) => Object.fromEntries(ids.map((id): [string, FoundItem] => [id, { source_id: id, kind: "note", title: id }])),
        content: async (ids) => {
          reads.push(ids);
          return Object.fromEntries(ids.filter((id) => texts.has(id)).map((id) => [id, texts.get(id)!]));
        },
      }),
  });
}

// An embedder giving each text the same vector, which can be held until the test lets it go.
function embedder_plugin(calls: string[][], hold: { until?: (signal: AbortSignal) => Promise<void> }): ContextPlugin {
  return define_plugin<ContextPluginApi>({
    id: "tests.fake-embedder",
    name: "Fake embedder",
    version: "1.0.0",
    start: (context) =>
      context.provide("embedder", "fake-embedder", {
        label: "Fake embedder",
        model: () => "m",
        dimensions: () => 4,
        is_local: () => true,
        embed: async (texts, signal) => {
          await hold.until?.(signal ?? new AbortController().signal);
          calls.push(texts);
          return texts.map(() => [1, 0, 0, 0]);
        },
      }),
  });
}

interface Setup extends Fixture {
  index: DatabaseSync;
  clock: { now: number };
  host: MaintenanceHost;
  reads: string[][];
  texts: Map<string, string>;
  embedded: string[][];
  hold: { until?: (signal: AbortSignal) => Promise<void> };
  changes: { count: number };
}

// A store with notes, an embedder, a scripted engine and an index, and this device the one that runs background work.
function set_up(options: { embedder?: boolean; hosted?: boolean; chosen?: boolean } = {}): Setup {
  const texts = new Map<string, string>();
  const reads: string[][] = [];
  const embedded: string[][] = [];
  const hold: Setup["hold"] = {};
  const fixture = start_fixture({ plugins: [notes_plugin(texts, reads), embedder_plugin(embedded, hold)], hosted: options.hosted });
  const index = new DatabaseSync(":memory:");
  open_index(index);
  use_host({ index: { database: () => fixture.database, index: () => index } });
  if (options.embedder) fixture.calls.set_setting("embedder", "fake-embedder");
  const clock = { now: Date.parse("2026-11-27T10:00:00") };
  const changes = { count: 0 };
  const host: MaintenanceHost = { database: () => fixture.database, index: () => index, device: "Test laptop", kind: "desktop", now: () => clock.now, on_change: () => void (changes.count += 1), wait_ms: 5 };
  use_host({ maintenance: host });
  if (options.chosen !== false) register_device(fixture.database, host.device, host.kind, clock.now);
  return { ...fixture, index, clock, host, reads, texts, embedded, hold, changes };
}

function job(setup: Setup, key: string) {
  return setup.calls.list_maintenance_jobs().find((each) => each.key === key)!;
}

// Turns every job off but the ones named, so a tick looks only at those.
function only(setup: Setup, ...keys: string[]): void {
  for (const key of Object.keys(maintenance_jobs)) setup.calls.set_maintenance_job(key as never, { on: keys.includes(key) });
}

// ── Devices ──────────────────────────────────────────────────────────────────

describe("the device that runs background work", () => {
  it("is the first desktop app or server to start with none chosen, and changes only when the user chooses another", () => {
    const setup = set_up({ chosen: false });
    expect(runs_here(setup.database)).toBe(false);
    const own = register_device(setup.database, "Test laptop", "desktop", setup.clock.now);
    expect(setup.calls.get_background_state()).toMatchObject({ chosen_device: own, devices: [{ id: own, name: "Test laptop", kind: "desktop" }] });
    expect(runs_here(setup.database)).toBe(true);

    // Another device starting later, such as the server, leaves the choice alone.
    setup.database.prepare("INSERT INTO background_devices (id, name, kind, started_at) VALUES ('server-1', 'server on home', 'server', ?)").run(new Date().toISOString());
    register_device(setup.database, "Test laptop, renamed", "desktop", setup.clock.now);
    expect(setup.calls.get_background_state().chosen_device).toBe(own);
    expect(setup.calls.get_background_state().devices.map((device) => device.name)).toEqual(["Test laptop, renamed", "server on home"]);

    setup.calls.set_background_device("server-1");
    expect(runs_here(setup.database)).toBe(false);
    expect(() => setup.calls.set_background_device("nowhere")).toThrow("Choose one of the devices");
    expect(device_id_of(setup.database)).toBe(own);
  });

  it("is the only one that runs the assistant's jobs, and none runs while background work is paused", async () => {
    const setup = set_up();
    use_host({ jobs: { database: () => setup.database, device: "Test laptop", now: () => setup.clock.now } });
    setup.calls.set_setting("background.enabled", true);
    setup.calls.add_job({ title: "Look", instruction: "Look.", context_id: null, schedule: { kind: "every", every: 1, unit: "hours" }, only_when_changed: false, limits: { max_rounds: 2, max_tokens: 5000, max_runs_per_day: 4 } });
    setup.clock.now += 2 * 3_600_000;
    setup.calls.set_setting("background.paused", true);
    expect(check_jobs()).toBeNull();
    setup.database.prepare("INSERT INTO background_devices (id, name, kind, started_at) VALUES ('server-1', 'server on home', 'server', ?)").run(new Date().toISOString());
    setup.calls.set_setting("background.paused", false);
    setup.calls.set_background_device("server-1");
    expect(check_jobs()).toBeNull();
    setup.calls.set_background_device(device_id_of(setup.database));
    expect(await check_jobs()).toMatchObject({ outcome: "done", device: "Test laptop" });
  });

  it("runs only its own index and embeddings on a device not chosen", async () => {
    const setup = set_up({ embedder: true });
    setup.database.prepare("INSERT INTO background_devices (id, name, kind, started_at) VALUES ('server-1', 'server on home', 'server', ?)").run(new Date().toISOString());
    setup.calls.set_background_device("server-1");
    setup.calls.add_context("Garden");
    const report = await tick();
    expect(report.jobs.map((each) => each.key)).toEqual(["index", "embed"]);
    expect(report.jobs.every((each) => each.ran)).toBe(true);
  });
});

// ── Chosen by what changed ───────────────────────────────────────────────────

describe("a tick", () => {
  it("runs only the jobs with work, and a job with nothing to do leaves no run, only a count and why", async () => {
    const setup = set_up({ embedder: true });
    setup.calls.add_context("Garden");
    const first = await tick();
    expect(first.jobs.filter((each) => each.ran).map((each) => each.key)).toEqual(["index", "embed", "digest"]);
    // Research is off until turned on, so it is not looked at.
    expect(first.jobs.some((each) => each.key === "research")).toBe(false);
    const runs = setup.calls.list_job_runs("maintenance:index");
    // Global and the garden.
    expect(runs).toMatchObject([{ outcome: "done", device: "Test laptop", items: 2, applied: ["Brought 2 documents of the index up to date."] }]);

    setup.clock.now += 30 * 60_000;
    const second = await tick();
    expect(second.jobs.filter((each) => each.ran)).toEqual([]);
    expect(setup.calls.list_job_runs("maintenance:index")).toHaveLength(1);
    expect(job(setup, "index")).toMatchObject({ skips_today: 1, skip_reason: "Nothing changed, so there was nothing to do.", today: { runs: 1, items: 2 } });
    // The assistant's own jobs' list and caps leave the maintenance runs out.
    expect(setup.calls.list_job_runs()).toEqual([]);
    expect(setup.calls.get_background_state().runs_today).toBe(0);
  });

  it("does nothing while background work is paused", async () => {
    const setup = set_up();
    setup.calls.set_setting("background.paused", true);
    setup.calls.add_context("Garden");
    expect(await tick()).toEqual({ reason: "Background work is paused.", jobs: [] });
    expect(setup.calls.list_job_runs("maintenance:index")).toEqual([]);
  });

  it("waits while a reply is being written, and gives up at a pause meanwhile", async () => {
    const setup = set_up();
    only(setup, "index");
    let release = () => undefined as void;
    setup.set_script(async function* () {
      await new Promise<void>((resolve) => (release = resolve));
      yield { type: "done", text: "Done." };
    });
    await setup.calls.send_message(null, "Hello");
    setup.calls.add_context("Garden");
    const waiting = tick();
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(setup.calls.list_job_runs("maintenance:index")).toEqual([]);
    release();
    expect((await waiting).jobs).toMatchObject([{ key: "index", ran: true }]);

    setup.set_script(async function* () {
      await new Promise<void>((resolve) => (release = resolve));
      yield { type: "done", text: "Done." };
    });
    await setup.calls.send_message(null, "Again");
    setup.calls.add_context("Shed");
    const paused = tick();
    setup.calls.set_setting("background.paused", true);
    expect(await paused).toEqual({ reason: "Background work is paused.", jobs: [] });
    release();
  });

  it("comes every so many minutes, as the setting says, once the loop starts", async () => {
    const setup = set_up();
    use_host({ maintenance: null });
    const loop = keep_maintaining(setup.host, 5);
    setup.calls.add_context("Garden");
    await new Promise((resolve) => setTimeout(resolve, 40));
    await settle_maintenance();
    expect(setup.calls.list_job_runs("maintenance:index")).toHaveLength(1);
    setup.calls.add_context("Shed");
    await new Promise((resolve) => setTimeout(resolve, 40));
    // Not yet: the next tick is 30 minutes on.
    expect(setup.calls.list_job_runs("maintenance:index")).toHaveLength(1);
    setup.clock.now += 30 * 60_000;
    await new Promise((resolve) => setTimeout(resolve, 40));
    await settle_maintenance();
    expect(setup.calls.list_job_runs("maintenance:index")).toHaveLength(2);
    await loop.stop();
  });
});

// ── Budgets ──────────────────────────────────────────────────────────────────

describe("budgets", () => {
  it("stop a job for the day once its runs are used, and it runs again the next day", async () => {
    const setup = set_up();
    only(setup, "index");
    setup.calls.set_maintenance_job("index", { budget: { runs_per_day: 1 } });
    setup.calls.add_context("Garden");
    await tick();
    setup.calls.add_context("Shed");
    const second = await tick();
    expect(second.jobs).toMatchObject([{ key: "index", ran: false, reason: "It used today's 1 run; it runs again tomorrow." }]);
    expect(job(setup, "index").used_up).toContain("It used today's 1 run");
    setup.clock.now += day;
    expect((await tick()).jobs).toMatchObject([{ key: "index", ran: true }]);
    expect(job(setup, "index").today.runs).toBe(1);
  });

  it("handle at most so many in one run, the rest waiting for the next", async () => {
    const setup = set_up();
    only(setup, "index");
    const garden = setup.calls.add_context("Garden");
    for (const id of ["a", "b", "c"]) {
      setup.texts.set(id, `Text of ${id}`);
      setup.calls.add_item([garden], "notes", { source_id: id, kind: "note", title: id });
    }
    setup.calls.set_maintenance_job("index", { budget: { items_per_run: 1 } });
    await tick();
    expect(setup.reads).toEqual([["a"]]);
    expect(setup.calls.list_job_runs("maintenance:index")[0]!.note).toBe("2 items' text wait for the next run.");
    setup.clock.now += 60_000;
    await tick();
    setup.clock.now += 60_000;
    await tick();
    expect(setup.reads).toEqual([["a"], ["b"], ["c"]]);
  });

  it("are checked and set by the user alone", () => {
    const setup = set_up();
    expect(() => setup.calls.set_maintenance_job("index", { budget: { runs_per_day: 1000 } })).toThrow("runs_per_day is a whole number from 0 to 288");
    expect(() => setup.calls.set_maintenance_job("index", { budget: { loud: 1 } as never })).toThrow("A budget holds");
    expect(() => setup.calls.set_maintenance_job("nothing" as never, { on: true })).toThrow("A maintenance job is one of");
    expect(() => setup.calls.set_maintenance_job("index", { on: "yes" as never })).toThrow("Turn a job on with true");
    setup.calls.set_maintenance_job("embed", { budget: { items_per_run: 10 } });
    setup.calls.set_maintenance_job("embed", { on: false });
    expect(job(setup, "embed")).toMatchObject({ on: false, budget: { items_per_run: 10, runs_per_day: 48 } });
    expect(page_only_methods.has("set_maintenance_job")).toBe(true);
    expect(page_only.is_page_only_call("set_maintenance_job", [])).toBe(true);
    for (const key of ["maintenance.jobs", "background.paused", "background.device", "background.tick_minutes", "background.hosted"]) expect(settings_store.user_only.has(key)).toBe(true);
    expect(page_only.is_page_only_call("list_maintenance_jobs", [])).toBe(false);
  });
});

// ── The jobs ─────────────────────────────────────────────────────────────────

describe("embedding", () => {
  it("is skipped with a plain reason without an embedder, embeds within its budget, and stops at a pause", async () => {
    const setup = set_up();
    only(setup, "index", "embed");
    setup.calls.add_context("Garden", null);
    expect((await tick()).jobs[1]).toMatchObject({ key: "embed", ran: false, reason: expect.stringContaining("No embedder is chosen") });

    setup.calls.set_setting("embedder", "fake-embedder");
    setup.calls.set_maintenance_job("embed", { budget: { items_per_run: 1 } });
    setup.calls.add_context("Shed", null);
    setup.clock.now += 60_000;
    await tick();
    expect(setup.embedded.flat()).toHaveLength(1);
    expect(setup.calls.list_job_runs("maintenance:embed")[0]).toMatchObject({ items: 1, note: "2 pieces wait for the next run." });

    // Held by the embedder, the run gives way when background work is paused.
    setup.hold.until = (signal) => new Promise((resolve) => signal.addEventListener("abort", () => resolve(), { once: true }));
    setup.clock.now += 60_000;
    const running = run_maintenance_job(setup.host, "embed");
    await new Promise((resolve) => setTimeout(resolve, 20));
    setup.calls.set_setting("background.paused", true);
    await running;
    expect(setup.calls.list_job_runs("maintenance:embed")[0]).toMatchObject({ outcome: "gave_way", note: expect.stringContaining("It stopped for a pause or a conversation") });
  });
});

describe("tidying the graph", () => {
  it("proposes joining entities of one kind that share a name, once", async () => {
    const setup = set_up();
    only(setup, "tidy");
    const first = setup.calls.add_entry("entity", "Ada Lovelace", "", { kind: "person" });
    const second = setup.calls.add_entry("entity", "Ada King", "", { kind: "person" });
    // Two of one name can be made apart, such as on two devices, or by giving one another name later.
    setup.calls.change_entry(second, { attributes: { other_names: ["ada  lovelace"] } });
    setup.calls.add_entry("entity", "Ada Lovelace", "", { kind: "topic" });
    await tick();
    const proposed = setup.calls.list_entry_proposals().links;
    expect(proposed).toMatchObject([{ type: "same_as", made_by: "rule", rule: "same_name", status: "proposed" }]);
    // Finding something new leaves the assistant mildly curious.
    expect(mood_state(setup.database, setup.clock.now)).toMatchObject({ mood: "curious", reason: "Tidy the graph found something new.", strength: 0.4 });
    expect([proposed[0]!.from, proposed[0]!.to].sort()).toEqual([first, second].sort());
    expect(setup.calls.list_inbox().find((entry) => entry.kind === "link")).toMatchObject({ made_by: "the rule same_name" });
    setup.calls.reject_entry_proposals([proposed[0]!.id]);
    setup.clock.now += day;
    expect((await tick()).jobs).toMatchObject([{ key: "tidy", ran: false, reason: "Nothing changed, so there was nothing to do." }]);
  });
});

describe("the digest", () => {
  it("is one Inbox entry a day saying what the loop did and what waits, and skipped when there is nothing to say", async () => {
    const setup = set_up();
    only(setup, "digest");
    expect(digest_lines(setup.database, setup.clock.now)).toEqual([]);
    expect((await tick()).jobs).toMatchObject([{ key: "digest", ran: false, reason: "Nothing changed, so there was nothing to do." }]);

    only(setup, "index", "tidy", "digest");
    setup.calls.add_context("Garden");
    setup.calls.add_entry("entity", "Ada", "", { kind: "person" });
    const byron = setup.calls.add_entry("entity", "Ada Byron", "", { kind: "person" });
    setup.calls.change_entry(byron, { attributes: { other_names: ["Ada"] } });
    setup.calls.set_maintenance_job("index", { budget: { runs_per_day: 1 } });
    await tick();
    setup.calls.add_context("Shed");
    setup.clock.now += 60_000;
    await tick();
    const digest = setup.calls.list_inbox().find((entry) => entry.kind === "digest")!;
    expect(digest.title).toMatch(/^Background work, 2026-11-2\d$/);
    expect(digest.run!.applied).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^Refresh the index: Brought \d+ documents of the index up to date\./),
        "Tidy the graph: Proposed joining 1 pair of entities that share a name.",
        expect.stringMatching(/^Refresh the index stopped for the day on Test laptop: It used today's 1 run/),
        "Waiting for you in the Inbox: 1.",
      ]),
    );
    // Once a day.
    setup.clock.now += 60_000;
    expect((await tick()).jobs.find((each) => each.key === "digest")).toMatchObject({ ran: false, reason: "It used today's 1 run; it runs again tomorrow." });
    expect(await setup.calls.dismiss_job_runs([digest.id])).toBe(1);
    expect(setup.calls.list_inbox().some((entry) => entry.kind === "digest")).toBe(false);
  });
});

describe("a job that fails", () => {
  it("is kept as failed and listed in the Inbox, opening Settings", async () => {
    const setup = set_up({ embedder: true });
    only(setup, "index", "embed");
    setup.hold.until = async () => {
      throw new Error("the model is away");
    };
    setup.calls.add_context("Garden");
    await tick();
    expect(setup.calls.list_job_runs("maintenance:embed")[0]).toMatchObject({ outcome: "error", note: "the model is away" });
    expect(mood_state(setup.database, setup.clock.now)).toMatchObject({ mood: "concerned", reason: "Embed documents failed.", by: "event" });
    expect(setup.calls.list_inbox()).toMatchObject([{ kind: "job_run", title: "Failed: Embed documents", made_by: "background maintenance", route: "#/settings" }]);
    // The Jobs page's list of the assistant's runs leaves them out.
    expect(setup.calls.list_job_runs()).toEqual([]);
  });
});

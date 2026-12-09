import { afterEach, describe, expect, it } from "vitest";

import { checked_schedule, describe_schedule, is_due, next_due } from "@x-tech-laboratories/x-app/cron";

import { wait_for_runs } from "../../../src/shared/conversations/run.ts";
import { emit_app_event } from "../../../src/shared/events.ts";
import { job_schedule_limits, type JobFields } from "../../../src/shared/jobs/model.ts";
import { check_jobs, context_mark, job_running, keep_running_jobs, wait_for_job } from "../../../src/shared/jobs/runner.ts";
import { register_device } from "../../../src/shared/jobs/records.ts";
import { page_only_methods } from "../../fixtures/store.ts";
import { bind_methods, settings_store } from "../../fixtures/store.ts";
import { start_fixture, type Fixture } from "../../fixtures/assistant_fixture.ts";
import { use_host } from "../../../src/shared/host.ts";

afterEach(async () => {
  await wait_for_job();
  await wait_for_runs();
  use_host({ jobs: null });
  use_host({ assistant: null });
});

// ── Helpers ──────────────────────────────────────────────────────────────────

const minute = 60_000;
const hour = 60 * minute;

// A store with a scripted engine and jobs run here on a clock the test moves.
function with_jobs(): Fixture & { clock: { now: number }; finished: string[] } {
  const fixture = start_fixture();
  const clock = { now: Date.now() };
  const finished: string[] = [];
  use_host({ jobs: { database: () => fixture.database, device: "Test laptop", now: () => clock.now, on_finished: (run) => finished.push(run.outcome) } });
  return { ...fixture, clock, finished };
}

function job_of(context_id: string | null, more: Partial<JobFields> = {}): JobFields {
  return { title: "Tidy the kitchen", instruction: "Rename the kitchen to Cooking.", context_id, schedule: { kind: "every", every: 1, unit: "hours" }, only_when_changed: false, limits: { max_rounds: 4, max_tokens: 10_000, max_runs_per_day: 6 }, ...more };
}

// Background work on, and this device the one that runs it.
function turn_on(fixture: Fixture): void {
  fixture.calls.set_setting("background.enabled", true);
  fixture.calls.set_background_device(register_device(fixture.database, "Test laptop", "desktop", Date.now()));
}

async function check(): Promise<string | null> {
  const started = check_jobs();
  if (!started) return null;
  return (await started).outcome;
}

// ── Schedules ────────────────────────────────────────────────────────────────

describe("schedules", () => {
  it("are checked with CODEX's 5-minute floor and said in plain words", () => {
    expect(describe_schedule(checked_schedule({ kind: "every", every: 2, unit: "hours" }, job_schedule_limits))).toBe("every 2 hours");
    expect(describe_schedule(checked_schedule({ kind: "every", every: 1, unit: "days" }, job_schedule_limits))).toBe("every day");
    expect(describe_schedule(checked_schedule({ kind: "at", time: "7:30", weekdays: [5, 1, 1] }, job_schedule_limits))).toBe("at 07:30 on Monday and Friday");
    expect(describe_schedule(checked_schedule({ kind: "at", time: "18:00", weekdays: [1, 2, 3, 4, 5] }, job_schedule_limits))).toBe("at 18:00 on weekdays");
    expect(describe_schedule(checked_schedule({ kind: "at", time: "18:00", weekdays: [0, 1, 2, 3, 4, 5, 6] }, job_schedule_limits))).toBe("at 18:00 every day");
    expect(() => checked_schedule({ kind: "every", every: 2, unit: "weeks" }, job_schedule_limits)).toThrow("unit is");
    expect(() => checked_schedule({ kind: "every", every: 1, unit: "minutes" }, job_schedule_limits)).toThrow("at most every 5 minutes");
    expect(() => checked_schedule({ kind: "every", every: 1.5, unit: "hours" }, job_schedule_limits)).toThrow("whole number");
    expect(() => checked_schedule({ kind: "at", time: "25:00", weekdays: [1] }, job_schedule_limits)).toThrow("24-hour time");
    expect(() => checked_schedule({ kind: "at", time: "07:00", weekdays: [] }, job_schedule_limits)).toThrow("one weekday or more");
    expect(() => checked_schedule(null, job_schedule_limits)).toThrow("A schedule is");
  });

  it("fall due once however many times they were missed", () => {
    const every = checked_schedule({ kind: "every", every: 2, unit: "hours" }, job_schedule_limits);
    const since = Date.parse("2026-11-26T09:00:00");
    expect(is_due(every, since, since + hour)).toBe(false);
    expect(is_due(every, since, since + 2 * hour)).toBe(true);
    expect(is_due(every, since, since + 20 * hour)).toBe(true);
    expect(next_due(every, since)).toBe(since + 2 * hour);

    // 2026-11-26 is a Thursday.
    const thursdays = checked_schedule({ kind: "at", time: "08:00", weekdays: [4] }, job_schedule_limits);
    expect(is_due(thursdays, Date.parse("2026-11-26T07:00:00"), Date.parse("2026-11-26T07:59:00"))).toBe(false);
    expect(is_due(thursdays, Date.parse("2026-11-26T07:00:00"), Date.parse("2026-11-26T08:00:00"))).toBe(true);
    expect(is_due(thursdays, Date.parse("2026-11-26T08:00:00"), Date.parse("2026-11-27T12:00:00"))).toBe(false);
    expect(is_due(thursdays, Date.parse("2026-11-10T08:30:00"), Date.parse("2026-11-27T12:00:00"))).toBe(true);
    expect(new Date(next_due(thursdays, Date.parse("2026-11-26T08:00:00"))).toString()).toContain("Thu Dec 03 2026 08:00");
  });
});

// ── Jobs ─────────────────────────────────────────────────────────────────────

describe("jobs", () => {
  it("are made, changed, turned off and removed, with History, and a program's starts off", () => {
    const fixture = with_jobs();
    const kitchen = fixture.calls.add_context("Kitchen");
    const id = fixture.calls.add_job(job_of(kitchen));
    expect(fixture.calls.get_job(id)).toMatchObject({ title: "Tidy the kitchen", is_on: true, made_by: "user", context_name: "Kitchen", when: "every hour", last_run: null, runs: [] });
    expect(fixture.calls.list_jobs(kitchen).map((job) => job.id)).toEqual([id]);
    expect(fixture.calls.list_jobs(null)).toEqual([]);

    fixture.calls.change_job(id, { schedule: { kind: "every", every: 3, unit: "hours" }, limits: { max_runs_per_day: 2 } as never });
    expect(fixture.calls.get_job(id)).toMatchObject({ when: "every 3 hours", limits: { max_rounds: 4, max_tokens: 10_000, max_runs_per_day: 2 } });
    expect(() => fixture.calls.change_job(id, { title: " " })).toThrow("needs a title");
    expect(() => fixture.calls.change_job(id, { context_id: "nowhere" })).toThrow("There is no node nowhere in the tree");
    expect(() => fixture.calls.change_job(id, { limits: { max_rounds: 99 } as never })).toThrow("most rounds a run");
    expect(() => fixture.calls.add_job({ ...job_of(null), instruction: "" })).toThrow("needs an instruction");

    fixture.calls.set_job_on(id, false);
    expect(fixture.calls.get_job(id).is_on).toBe(false);
    expect(fixture.calls.get_entry(id).entry).toMatchObject({ id, type: "job", title: "Tidy the kitchen", status: "accepted" });
    // The generic calls write a job under its own rules: its instruction stays required.
    expect(() => fixture.calls.change_entry(id, { attributes: { instruction: "" } })).toThrow("needs an instruction");
    expect(fixture.calls.list_item_history("entry", id).map((version) => version.change)).toEqual(["edited", "edited", "created"]);

    const program = bind_methods(() => fixture.database, () => undefined, "program");
    const by_program = program.add_job(job_of(null, { title: "From a script" }));
    expect(fixture.calls.get_job(by_program)).toMatchObject({ is_on: false, made_by: "program" });

    fixture.calls.remove_job(id);
    expect(() => fixture.calls.get_job(id)).toThrow("There is no job");

    for (const name of ["set_job_on", "run_job_now", "set_background_device"]) expect(page_only_methods.has(name)).toBe(true);
    for (const key of ["background.enabled", "background.daily_runs", "background.daily_tokens"]) expect(settings_store.user_only.has(key)).toBe(true);
  });

  it("are asked for by the engine as changes under the action policy, which the user approves", async () => {
    const fixture = with_jobs();
    const kitchen = fixture.calls.add_context("Kitchen");
    fixture.set_script(async function* (request) {
      await request.tools.call("add_job", { fields: { title: "Morning review", instruction: "List what is due today.", context_id: kitchen, schedule: { kind: "at", time: "07:30", weekdays: [1, 2, 3, 4, 5] } } });
      yield { type: "done", text: "I proposed the job." };
    });
    const { conversation_id } = await fixture.calls.send_message(kitchen, "Review my morning every weekday");
    await wait_for_runs();
    const [proposal] = fixture.calls.list_proposals(conversation_id);
    expect(proposal).toMatchObject({ method: "add_job", summary: "Add the job “Morning review”, at 07:30 on weekdays, in the note “Kitchen”, doing “List what is due today.”." });
    expect(fixture.calls.list_jobs()).toEqual([]);
    await fixture.calls.resolve_proposal(proposal!.id, "approve");
    expect(fixture.calls.list_jobs()).toMatchObject([{ title: "Morning review", is_on: true, made_by: "user" }]);

    // At a level that lets it, the engine makes it itself.
    fixture.calls.set_action_level("add_job", "auto");
    fixture.set_script(async function* (request) {
      await request.tools.call("add_job", { fields: { title: "Evening", instruction: "Say good night.", schedule: { kind: "every", every: 1, unit: "days" } } });
      yield { type: "done", text: "Made." };
    });
    await fixture.calls.send_message(kitchen, "And every evening", conversation_id);
    await wait_for_runs();
    expect(fixture.calls.list_jobs().find((job) => job.title === "Evening")!.made_by).toBe("engine");
  });
});

// ── Running ──────────────────────────────────────────────────────────────────

describe("background runs", () => {
  it("run nothing until background work is on and this device runs it, and Run now says why", async () => {
    const fixture = with_jobs();
    const id = fixture.calls.add_job(job_of(null));
    fixture.clock.now += 2 * hour;
    expect(check_jobs()).toBeNull();
    await expect(fixture.calls.run_job_now(id)).rejects.toThrow("The assistant's jobs are off");
    fixture.calls.set_setting("background.enabled", true);
    expect(check_jobs()).toBeNull();
    expect(fixture.calls.get_background_state()).toMatchObject({ enabled: true, runs_here: false, device: "Test laptop", daily_runs: 24, daily_tokens: 200_000, runs_today: 0 });
    fixture.calls.set_background_device(register_device(fixture.database, "Test laptop", "desktop", Date.now()));
    expect(await check()).toBe("done");
    expect(fixture.requests).toHaveLength(1);
  });

  it("start an ordinary run in the job's own conversation, applying only background-level changes and proposing the rest", async () => {
    const fixture = with_jobs();
    turn_on(fixture);
    const kitchen = fixture.calls.add_context("Kitchen");
    fixture.calls.set_action_level("rename_context", "auto");
    fixture.calls.set_action_level("add_entry:guidance", "background");
    fixture.calls.set_action_level("link_entries:guidance", "background");
    fixture.set_script(async function* (request) {
      await request.tools.call("rename_context", { id: kitchen, name: "Cooking" });
      await request.tools.call("set_context_notes", { id: kitchen, notes: "Checked." });
      yield { type: "usage", input_tokens: 300, output_tokens: 50 };
      yield { type: "done", text: "Done what I may." };
    });
    const id = fixture.calls.add_job(job_of(kitchen));
    fixture.clock.now += hour;
    expect(await check()).toBe("done");

    const job = fixture.calls.get_job(id);
    expect(job.runs[0]).toMatchObject({ outcome: "done", device: "Test laptop", engine: "Fake", model: "fake-model", rounds: 1, input_tokens: 300, output_tokens: 50, proposed: ["Rename the note “Kitchen” to “Cooking”."] });
    expect(job.runs[0]!.applied).toHaveLength(1);
    expect(fixture.calls.get_context(kitchen)).toMatchObject({ name: "Kitchen" });
    expect((await fixture.calls.get_guidance(`context:${kitchen}`)).text).toBe("Checked.");
    const conversation = fixture.calls.get_conversation(job.conversation_id);
    expect(conversation).toMatchObject({ title: "Tidy the kitchen", contexts: [{ id: kitchen, name: "Kitchen" }] });
    expect(conversation.messages[0]!.text).toBe("Rename the kitchen to Cooking.");
    expect(fixture.finished).toEqual(["done"]);

    // Not again until it is due; then once, however long it waited.
    expect(check_jobs()).toBeNull();
    fixture.clock.now += 5 * hour;
    expect(await check()).toBe("done");
    expect(check_jobs()).toBeNull();
    expect(fixture.calls.get_job(id).runs).toHaveLength(2);
    expect(fixture.calls.get_job(id).conversation_id).toBe(job.conversation_id);
  });

  it("make no engine call when the job runs only on change and nothing changed", async () => {
    const fixture = with_jobs();
    turn_on(fixture);
    const kitchen = fixture.calls.add_context("Kitchen");
    fixture.calls.add_job(job_of(kitchen, { only_when_changed: true }));
    fixture.clock.now += hour;
    expect(await check()).toBe("done");
    fixture.clock.now += hour;
    expect(check_jobs()).toBeNull();
    expect(fixture.requests).toHaveLength(1);
    // Checked unchanged, it waits a whole interval again.
    fixture.calls.add_item([kitchen], "links", { source_id: "https://example.org", kind: "link", title: "Recipes" });
    fixture.clock.now += 30 * minute;
    expect(check_jobs()).toBeNull();
    fixture.clock.now += 30 * minute;
    expect(await check()).toBe("done");
    expect(fixture.requests).toHaveLength(2);
    const mark = context_mark(fixture.database, kitchen, "");
    expect(context_mark(fixture.database, kitchen, "")).toBe(mark);
  });

  it("stop at the round and token limits with a plain note, and an error is kept", async () => {
    const fixture = with_jobs();
    turn_on(fixture);
    const id = fixture.calls.add_job(job_of(null, { limits: { max_rounds: 2, max_tokens: 5000, max_runs_per_day: 6 } }));
    fixture.set_script(async function* (request) {
      expect(request.limits).toEqual({ max_rounds: 2 });
      yield { type: "usage", input_tokens: 4000, output_tokens: 1500 };
      yield { type: "done", text: "Never reached." };
    });
    await fixture.calls.run_job_now(id);
    await wait_for_job();
    expect(fixture.calls.get_job(id).runs[0]).toMatchObject({ outcome: "limit", note: "Stopped: it reached its limit of 5,000 tokens for one run." });

    fixture.set_script(async function* () {
      for (let round = 0; round < 3; round++) yield { type: "usage", input_tokens: 10, output_tokens: 10 };
      yield { type: "done", text: "Too many rounds." };
    });
    await fixture.calls.run_job_now(id);
    await wait_for_job();
    expect(fixture.calls.get_job(id).runs[0]).toMatchObject({ outcome: "limit", note: "Stopped: it reached its limit of 2 rounds for one run." });

    fixture.set_script(async function* () {
      yield { type: "usage", input_tokens: 10, output_tokens: 10 };
      yield { type: "usage", input_tokens: 10, output_tokens: 10 };
      yield { type: "error", message: "The model was still calling tools after 2 rounds." };
    });
    await fixture.calls.run_job_now(id);
    await wait_for_job();
    expect(fixture.calls.get_job(id).runs[0]!.outcome).toBe("limit");

    fixture.set_script(async function* () {
      yield { type: "error", message: "The engine could not answer." };
    });
    await fixture.calls.run_job_now(id);
    await wait_for_job();
    expect(fixture.calls.get_job(id).runs[0]).toMatchObject({ outcome: "error", note: "The engine could not answer." });
    // A failed job leaves the assistant mildly concerned, and nothing more.
    expect(fixture.calls.get_settings()["mood.current"]).toMatchObject({ mood: "concerned", strength: 0.4, by: "event" });
  });

  it("hold to today's caps, each job's and every job's together", async () => {
    const fixture = with_jobs();
    turn_on(fixture);
    const id = fixture.calls.add_job(job_of(null, { limits: { max_rounds: 4, max_tokens: 10_000, max_runs_per_day: 1 } }));
    await fixture.calls.run_job_now(id);
    await wait_for_job();
    await expect(fixture.calls.run_job_now(id)).rejects.toThrow("as often as it may today");
    const other = fixture.calls.add_job(job_of(null, { title: "Other" }));
    fixture.calls.set_setting("background.daily_runs", 1);
    await expect(fixture.calls.run_job_now(other)).rejects.toThrow("Today's cap on background runs");
    fixture.calls.set_setting("background.daily_runs", 10);
    fixture.calls.set_setting("background.daily_tokens", 0);
    await expect(fixture.calls.run_job_now(other)).rejects.toThrow("Today's cap on background tokens");
    // A new day starts the counts again.
    fixture.calls.set_setting("background.daily_tokens", 1000);
    fixture.clock.now += 24 * hour;
    await fixture.calls.run_job_now(id);
    await wait_for_job();
    expect(fixture.calls.get_background_state()).toMatchObject({ runs_today: 1 });
  });

  it("never run twice at once, wait for a live conversation, and give way to one that starts", async () => {
    const fixture = with_jobs();
    turn_on(fixture);
    const kitchen = fixture.calls.add_context("Kitchen");
    const id = fixture.calls.add_job(job_of(kitchen));
    let release: () => void = () => undefined;
    fixture.set_script(async function* (_request, signal) {
      await new Promise<void>((resolve) => {
        release = resolve;
        signal.addEventListener("abort", () => resolve());
      });
      yield { type: "done", text: "Background." };
    });
    fixture.clock.now += hour;
    const started = check_jobs()!;
    await new Promise((resolve) => setTimeout(resolve, 0));
    await expect(fixture.calls.run_job_now(id)).rejects.toThrow("This job is running now.");
    expect(fixture.calls.get_background_state().is_running).toBe(true);

    fixture.set_script(async function* () {
      yield { type: "done", text: "Live." };
    });
    await fixture.calls.send_message(kitchen, "Hello");
    expect((await started).outcome).toBe("gave_way");
    expect((await started).note).toContain("give way to a conversation");
    release();
    await wait_for_runs();

    // It runs again at its next turn, the run that gave way not counting.
    expect(await check()).toBe("done");
    expect(fixture.calls.get_job(id).runs.map((run) => run.outcome)).toEqual(["done", "gave_way"]);

    // While a live reply is written, nothing starts.
    fixture.set_script(async function* (_request, signal) {
      await new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve()));
      yield { type: "done", text: "Stopped." };
    });
    const { conversation_id } = await fixture.calls.send_message(kitchen, "Wait");
    fixture.clock.now += 2 * hour;
    expect(check_jobs()).toBeNull();
    fixture.calls.stop_reply(conversation_id);
  });
});

// ── Inbox ────────────────────────────────────────────────────────────────────

describe("the Inbox", () => {
  it("lists what waits across the app, newest first, and runs that failed until set aside", async () => {
    const fixture = with_jobs();
    turn_on(fixture);
    const kitchen = fixture.calls.add_context("Kitchen");
    fixture.set_script(async function* (request) {
      await request.tools.call("rename_context", { id: kitchen, name: "Cooking" });
      yield { type: "done", text: "Proposed." };
    });
    const { conversation_id } = await fixture.calls.send_message(kitchen, "Rename it");
    await wait_for_runs();
    const maker = { engine: "fake", model: "fake-model", sources: [] };
    fixture.calls.propose_blueprint("Sort the mail", "When sorting mail.", "1. Read.", null, maker);
    bind_methods(() => fixture.database, () => undefined, "program").add_entry("entity", "Ada", "", { kind: "person" });
    const id = fixture.calls.add_job(job_of(kitchen));
    fixture.set_script(async function* () {
      yield { type: "error", message: "The engine could not answer." };
    });
    fixture.clock.now = Date.now() + minute;
    await fixture.calls.run_job_now(id);
    await wait_for_job();

    const inbox = fixture.calls.list_inbox();
    expect(inbox.map((entry) => entry.kind).sort()).toEqual(["blueprint", "change", "entry", "job_run"]);
    expect(fixture.calls.get_inbox_count()).toBe(4);
    const change = inbox.find((entry) => entry.kind === "change")!;
    expect(change).toMatchObject({ title: "Rename the note “Kitchen” to “Cooking”.", conversation_id, conversation_title: "Rename it", route: `#/conversation/${conversation_id}` });
    expect(change.proposal!.evidence.asked_by).not.toBe("");
    expect(inbox.find((entry) => entry.kind === "job_run")).toMatchObject({ title: "Failed: Tidy the kitchen", detail: "The engine could not answer.", job_title: "Tidy the kitchen", route: `#/jobs/${id}` });
    expect(inbox.find((entry) => entry.kind === "entry")).toMatchObject({ title: "New person: Ada", made_by: "a program" });
    expect(inbox[0]!.kind).toBe("job_run");

    const run = inbox.find((entry) => entry.kind === "job_run")!;
    expect(fixture.calls.dismiss_job_runs([run.id, "nothing"])).toBe(1);
    expect(fixture.calls.dismiss_job_runs([run.id])).toBe(0);
    expect(fixture.calls.get_inbox_count()).toBe(3);
  });

  it("names who made each proposal and what a change to a blueprint or a run at its limit is", async () => {
    const fixture = with_jobs();
    turn_on(fixture);
    const garden = fixture.calls.add_context("Garden");
    const program = bind_methods(() => fixture.database, () => undefined, "program");
    const seeds = fixture.calls.add_entry("note", "Seeds", "Where the seed packets are noted.");
    program.link_entries(seeds, garden, "related_to");
    program.add_entry("entity", "Sowing", "", { kind: "topic" });
    const blueprint = fixture.calls.add_blueprint("Sow", "When sowing.", "1. Sow.");
    fixture.calls.propose_blueprint_change(blueprint, "1. Sow thinly.", "Thinner.", undefined, undefined, { engine: "fake", model: "fake-model", sources: [] });
    const id = fixture.calls.add_job(job_of(null, { limits: { max_rounds: 4, max_tokens: 1000, max_runs_per_day: 6 } }));
    fixture.set_script(async function* () {
      yield { type: "usage", input_tokens: 2000, output_tokens: 10 };
      yield { type: "done", text: "Never." };
    });
    fixture.clock.now = Date.now() + minute;
    await fixture.calls.run_job_now(id);
    await wait_for_job();

    const inbox = fixture.calls.list_inbox();
    expect(inbox.find((entry) => entry.kind === "link")).toMatchObject({ made_by: "a program", route: `#/graph/${seeds}` });
    expect(inbox.find((entry) => entry.kind === "entry")).toMatchObject({ title: "New topic: Sowing", made_by: "a program", route: "#/graph/" + inbox.find((entry) => entry.kind === "entry")!.id });
    expect(inbox.find((entry) => entry.kind === "blueprint_change")).toMatchObject({ title: "Change to the blueprint “Sow”", detail: "Thinner.", route: `#/blueprint/${blueprint}` });
    expect(inbox.find((entry) => entry.kind === "job_run")).toMatchObject({ title: "Stopped at a limit: Tidy the kitchen" });
  });
});

describe("the job calls an engine proposes", () => {
  it("say a change and a removal in plain words, and the runner checks on a timer until stopped", async () => {
    const fixture = with_jobs();
    const kitchen = fixture.calls.add_context("Kitchen");
    const id = fixture.calls.add_job(job_of(kitchen));
    fixture.set_script(async function* (request) {
      await request.tools.call("change_job", { id, fields: { context_id: null, only_when_changed: true, limits: { max_rounds: 2 }, schedule: { kind: "every", every: 0, unit: "hours" } } });
      await request.tools.call("change_job", { id: "nothing", fields: { title: "Other" } });
      await request.tools.call("remove_job", { id });
      yield { type: "done", text: "Proposed." };
    });
    const { conversation_id } = await fixture.calls.send_message(kitchen, "Change the job");
    await wait_for_runs();
    expect(fixture.calls.list_proposals(conversation_id).map((proposal) => proposal.summary)).toEqual([
      'Change the job “Tidy the kitchen”: on the schedule {"kind":"every","every":0,"unit":"hours"}, in the note “Global”, only when its context changed, within {"max_rounds":2}.',
      "Change the job that does not exist (nothing): “Other”.",
      "Remove the job “Tidy the kitchen”; its runs and conversation stay.",
    ]);

    turn_on(fixture);
    fixture.clock.now += 2 * hour;
    const running = keep_running_jobs({ database: () => fixture.database, device: "Timer", now: () => fixture.clock.now }, 5);
    await new Promise((resolve) => setTimeout(resolve, 30));
    await wait_for_job();
    expect(fixture.calls.list_job_runs(id)[0]).toMatchObject({ device: "Timer", outcome: "done" });
    expect(job_running()).toBeNull();
    await running.stop();
    expect(() => check_jobs()).toThrow("Jobs run only where the store runs");
  });
});

describe("a run that cannot start", () => {
  it("is kept as failed with why, and the user writing in the job's conversation makes a running job give way", async () => {
    const fixture = with_jobs();
    turn_on(fixture);
    const id = fixture.calls.add_job(job_of(null));
    fixture.calls.set_setting("engine", "");
    await fixture.calls.run_job_now(id);
    await wait_for_job();
    expect(fixture.calls.get_job(id).runs[0]).toMatchObject({ outcome: "error", note: "No engine is set up; choose one under Settings → Assistant → Engine." });

    fixture.calls.set_setting("engine", "fake");
    fixture.set_script(async function* (_request, signal) {
      await new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve()));
      yield { type: "done", text: "Stopped." };
    });
    fixture.clock.now += hour;
    await fixture.calls.run_job_now(id);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const conversation_id = fixture.calls.get_job(id).conversation_id;
    fixture.set_script(async function* () {
      yield { type: "done", text: "Here." };
    });
    await fixture.calls.send_message(null, "I am here", conversation_id);
    await wait_for_runs();
    expect(fixture.calls.get_job(id).runs[0]!.outcome).toBe("gave_way");
    expect(fixture.calls.get_conversation(conversation_id).messages.at(-1)!.text).toBe("Here.");
  });
});

describe("one-shot and event-triggered jobs", () => {
  it("runs a one-shot job once at or after its timestamp and validates trigger shapes", async () => {
    const fixture = with_jobs();
    turn_on(fixture);
    const due_at = new Date(fixture.clock.now + hour).toISOString();
    const id = fixture.calls.add_job(job_of(null, { title: "One-off check", schedule: { kind: "once", at: due_at } }));
    expect(fixture.calls.get_job(id)).toMatchObject({ when: `once at ${due_at.slice(0, 16).replace("T", " ")} UTC`, next_due_at: due_at });
    expect(check_jobs()).toBeNull();

    fixture.clock.now += hour;
    await check_jobs();
    await wait_for_job();
    expect(fixture.calls.list_job_runs(id)).toHaveLength(1);
    expect(fixture.calls.get_job(id).next_due_at).toBe("");

    // Does not run a second time after finishing.
    fixture.clock.now += 2 * hour;
    expect(check_jobs()).toBeNull();

    expect(() => fixture.calls.add_job(job_of(null, { schedule: { kind: "once", at: "not-a-date" } }))).toThrow("valid ISO date");
    expect(() => fixture.calls.add_job(job_of(null, { schedule: { kind: "event", source: "other" as never, event: "item_appeared" } }))).toThrow('source is "source_app" or "codex"');
    expect(() => fixture.calls.add_job(job_of(null, { schedule: { kind: "event", source: "codex", event: "item_appeared" } }))).toThrow("event must be one of");
    expect(() => fixture.calls.add_job(job_of(null, { schedule: { kind: "event", source: "codex", event: "entry_added", filter: "bad" as never } }))).toThrow("filter is an object");
  });

  it("wakes event-triggered jobs on matching CODEX and source-app events within branch and filter scope", async () => {
    const fixture = with_jobs();
    turn_on(fixture);
    const home = fixture.calls.add_context("Home");
    const kitchen = fixture.calls.add_context("Kitchen", home);
    const garden = fixture.calls.add_context("Garden");

    const on_note = fixture.calls.add_job(
      job_of(home, {
        title: "React to Home notes",
        schedule: { kind: "event", source: "codex", event: "entry_added", filter: { entry_type: "note" } },
      }),
    );
    const on_item = fixture.calls.add_job(
      job_of(null, {
        title: "React to new tasks",
        schedule: { kind: "event", source: "source_app", event: "item_appeared", filter: { collector: "x-tasks" } },
      }),
    );
    expect(fixture.calls.get_job(on_note)).toMatchObject({ when: "when an entry is added (note)", next_due_at: "" });
    expect(fixture.calls.get_job(on_item)).toMatchObject({ when: "when an item appears (x-tasks)", next_due_at: "" });

    // Adding a note in an unrelated branch (Garden) or a different entry type in Kitchen does not trigger on_note.
    fixture.calls.add_entry("note", "Compost", "Garden note.", {}, null, garden);
    fixture.calls.add_entry("entity", "Fridge", "", { kind: "other" }, null, kitchen);
    expect(check_jobs()).toBeNull();

    // Adding a note under Kitchen (beneath Home) queues and runs on_note once.
    const meal_note = fixture.calls.add_entry("note", "Meals", "Weekly menu.", {}, null, kitchen);
    await check_jobs();
    await wait_for_job();
    expect(fixture.calls.list_job_runs(on_note)).toHaveLength(1);
    expect(check_jobs()).toBeNull();

    // Unrelated collector does not trigger on_item; matching collector does.
    emit_app_event(fixture.database, { source: "source_app", event: "item_appeared", collector: "email", node_id: kitchen, ref_id: "email:1" });
    expect(check_jobs()).toBeNull();
    emit_app_event(fixture.database, { source: "source_app", event: "item_appeared", collector: "x-tasks", node_id: kitchen, ref_id: "x-tasks:1" });
    await check_jobs();
    await wait_for_job();
    expect(fixture.calls.list_job_runs(on_item)).toHaveLength(1);

    // entry_changed triggers an entry_changed job.
    const on_edit = fixture.calls.add_job(job_of(null, { title: "On edit", schedule: { kind: "event", source: "codex", event: "entry_changed" } }));
    fixture.calls.change_entry(meal_note, { body: "Updated menu." });
    await check_jobs();
    await wait_for_job();
    expect(fixture.calls.list_job_runs(on_edit)).toHaveLength(1);
  });
});



describe("jobs through the generic calls", () => {
  it("are added and removed with add_entry and remove_entry under the job's own rules", () => {
    const fixture = with_jobs();
    expect(() => fixture.calls.add_entry("job", "Empty", "", {})).toThrow("needs an instruction");
    const id = fixture.calls.add_entry("job", "Water the plants", "Check the plants and water the dry ones.", { schedule: { kind: "every", every: 2, unit: "days" } });
    const job = fixture.calls.get_job(id);
    expect(job).toMatchObject({ title: "Water the plants", instruction: "Check the plants and water the dry ones.", is_on: true });
    expect(fixture.calls.get_entry(id).entry.body).toBe("Check the plants and water the dry ones.");
    fixture.calls.remove_entry(id);
    expect(() => fixture.calls.get_job(id)).toThrow();
  });
});

describe("generic writes of jobs and blueprints", () => {
  it("start a program's job off, check a blueprint's parts, and clear what each keeps when removed", () => {
    const fixture = with_jobs();
    const program = bind_methods(() => fixture.database, () => undefined, "program");
    const by_program = program.add_entry("job", "From a script", "Look around.", {});
    expect((fixture.calls.get_entry(by_program).entry.attributes.job as { is_on?: boolean }).is_on).toBe(false);
    expect(() => fixture.calls.change_entry(by_program, { title: "Renamed" })).not.toThrow();

    expect(() => fixture.calls.add_entry("blueprint", "No when", "", { steps: "1. Go." })).toThrow("needs when it applies");
    expect(() => fixture.calls.add_entry("blueprint", "No steps", "", { applies_when: "Always." })).toThrow("needs its rules and steps");
    const blueprint = fixture.calls.add_entry("blueprint", "Sort the post", "", { applies_when: "When  sorting   the post.", steps: "1. Open it." });
    expect(fixture.calls.get_entry(blueprint).entry).toMatchObject({ body: "When sorting the post." });
    expect(fixture.calls.get_blueprint(blueprint)).toMatchObject({ applies_when: "When sorting the post.", body: "1. Open it." });
    fixture.calls.remove_entry(blueprint);
    expect(() => fixture.calls.get_blueprint(blueprint)).toThrow("There is no blueprint");
  });
});

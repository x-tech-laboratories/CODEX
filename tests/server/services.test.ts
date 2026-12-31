import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { afterEach, describe, expect, it, vi } from "vitest";

import { backup_schedule_key } from "@x-tech-laboratories/x-app/app/define";
import type { HostContext } from "@x-tech-laboratories/x-app/app/services";
import { read_setting } from "@x-tech-laboratories/x-app/settings";

import { codex_services, device_of, move_backup_schedule, waiting_words } from "../../src/server/services.ts";
import type { JobRun } from "../../src/shared/jobs/model.ts";
import { bind_methods, open_store } from "../fixtures/store.ts";

// ============================================================================
// Helpers
// ============================================================================

const opened: DatabaseSync[] = [];

afterEach(() => {
  for (const database of opened.splice(0)) database.close();
});

// What a host hands CODEX's services, on a throwaway database and profile folder.
function host(kind: HostContext["kind"] = "server"): HostContext & { emitted: [string, unknown][] } {
  const profile = mkdtempSync(join(tmpdir(), "codex-services-"));
  const database = new DatabaseSync(":memory:");
  open_store(database);
  const index = new DatabaseSync(":memory:");
  opened.push(database, index);
  const emitted: [string, unknown][] = [];
  return {
    kind,
    database: () => database,
    profile,
    device_name: "CODEX test",
    config: {},
    plugins_folder: null,
    declared_file: "",
    announce: vi.fn(),
    emit: (event: string, data: unknown) => void emitted.push([event, data]),
    side_database: () => index,
    back_up: vi.fn(async () => undefined),
    window_in_front: () => false,
    icon_path: null,
    emitted,
  } as unknown as HostContext & { emitted: [string, unknown][] };
}

const run = (fields: Partial<JobRun>): JobRun => ({ title: "Sort the mail", outcome: "done", note: "", proposed: [], ...fields }) as JobRun;

// ============================================================================
// Services
// ============================================================================

describe("CODEX's services", () => {
  it("start on the host's database with the index beside it, and stop", async () => {
    const context = host();

    const services = await codex_services({ context, calls_as: (caller) => ({ commands: bind_methods(context.database, context.announce, caller), entities: {} }) });
    await services.stop();

    expect(context.database().prepare("SELECT name FROM sqlite_master WHERE name = 'contexts'").get()).toBeDefined();
    expect(services.before_restore).toBeTypeOf("function");
  });

  it("name this host as background work has always recorded it, so the device chosen for jobs stays chosen", () => {
    expect(device_of("server")).toBe(`server on ${hostname()}`);
    expect(device_of("desktop")).toBe(`CODEX on ${hostname()}`);
  });

  it("move an older CODEX's backup schedule file into the base app's setting once, keeping a schedule already set", () => {
    const context = host("desktop");
    writeFileSync(join(context.profile, "backup-schedule.json"), JSON.stringify({ automatic: false, to_keep: 3 }));

    move_backup_schedule(context);
    move_backup_schedule(context);

    expect(read_setting(context.database(), backup_schedule_key)).toEqual({ automatic: false, to_keep: 3 });
    expect(existsSync(join(context.profile, "backup-schedule.json"))).toBe(false);
    expect(existsSync(join(context.profile, "backup-schedule.json.moved"))).toBe(true);
  });

  it("say in a line what a finished job left waiting, and nothing when it left nothing", () => {
    expect(waiting_words(run({ outcome: "error", note: "No engine." }))).toBe("“Sort the mail” failed: No engine.");
    expect(waiting_words(run({ outcome: "limit" }))).toBe("“Sort the mail” stopped at a limit.");
    expect(waiting_words(run({ proposed: [{} as never] }))).toBe("“Sort the mail” proposed a change for you to decide.");
    expect(waiting_words(run({ proposed: [{} as never, {} as never] }))).toBe("“Sort the mail” proposed 2 changes for you to decide.");
    expect(waiting_words(run({}))).toBe("");
  });
});

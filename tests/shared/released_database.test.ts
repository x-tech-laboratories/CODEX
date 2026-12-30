// A database the released CODEX left opens in this one with its rows, settings and history, and both kinds of undo work
// on it. tests/fixtures/make_released_database.ts says how the database was made.

// ── Imports ──────────────────────────────────────────────────────────────────

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { gunzipSync } from "node:zlib";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { bind_methods, features, open_store } from "../fixtures/store.ts";

// ── Helpers ──────────────────────────────────────────────────────────────────

const packed_database = join(import.meta.dirname, "../fixtures/released_database.db.gz");

// The day after the database was made, so nothing in it is old enough to be cleared away.
const day_of_opening = new Date("2026-12-31T12:00:00Z");

// Tables older layouts used, whose rows moved into the entries, so they stay empty.
const emptied_tables = ["contexts", "context_views", "context_seeds"];

// Tables X-App counts and numbers its own work in, whose rows may change when the database is brought up to date.
const bookkeeping_tables = ["schema_versions", "permission_upgrade", "sync_state", "sync_peers", "sync_cells"];

type Row = Record<string, unknown>;

let folder: string;
let database: DatabaseSync;

function read_tables(): Map<string, Row[]> {
  const names = database.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all();
  return new Map(names.map(({ name }) => [String(name), database.prepare(`SELECT * FROM "${String(name)}"`).all()]));
}

// The rows as text in one order, holding only the columns given.
function rows_as_text(rows: Row[], columns: string[]): string[] {
  return rows.map((row) => JSON.stringify(columns.map((column) => row[column]))).sort();
}

function open_released() {
  open_store(database);
  return bind_methods(() => database, () => undefined);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: day_of_opening });
  folder = mkdtempSync(join(tmpdir(), "codex-released-"));
  const path = join(folder, "codex.db");
  writeFileSync(path, gunzipSync(readFileSync(packed_database)));
  database = new DatabaseSync(path);
});

afterEach(() => {
  database.close();
  rmSync(folder, { recursive: true, force: true });
  vi.useRealTimers();
});

// ── Tests ────────────────────────────────────────────────────────────────────

describe("a database of the released CODEX", () => {
  it("has rows in every table CODEX's own features keep", () => {
    const tables = read_tables();
    const synced = features.flatMap((feature) => feature.tables.map((table) => table.name)).filter((name) => !name.startsWith("command_"));
    const kept_here = ["binding_runs", "item_marks", "item_source_cursors", "item_source_stamps", "job_checks", "job_device", "job_events", "entry_history_versions"];

    const empty = [...synced, ...kept_here].filter((name) => !emptied_tables.includes(name) && !tables.get(name)?.length);
    expect(empty).toEqual([]);
  });

  it("keeps every row of every table when it is opened, and when it is opened again", () => {
    const before = read_tables();

    for (const round of ["first", "second"]) {
      open_store(database);
      const after = read_tables();
      for (const [name, rows] of before) {
        if (rows.length === 0) continue;
        expect(after.get(name)?.length, `rows of ${name} on the ${round} opening`).toBeGreaterThanOrEqual(rows.length);
        if (bookkeeping_tables.includes(name)) continue;
        const columns = Object.keys(rows[0]!);
        const kept = new Set(rows_as_text(after.get(name)!, columns));
        const lost = rows_as_text(rows, columns).filter((row) => !kept.has(row));
        expect(lost, `rows of ${name} lost or changed on the ${round} opening`).toEqual([]);
      }
    }
  });

  it("answers its calls with what was kept", async () => {
    const calls = open_released();

    const contexts = calls.list_contexts(true);
    expect(contexts.map((context) => context.name)).toEqual(expect.arrayContaining(["Home renovation", "Kitchen", "Garden", "Taxes 2026", "Books to read", "Boiler", "Shelves"]));
    const kitchen = contexts.find((context) => context.name === "Kitchen")!;
    expect(calls.get_context(kitchen.id).items.map((item) => item.title)).toEqual(expect.arrayContaining(["Pick worktop colour", "Your kitchen quote", "floor-plan.pdf"]));
    expect((await calls.get_guidance("global")).text).toBe("Answer in short sentences.");
    expect(calls.list_jobs()).toMatchObject([{ title: "Morning review", is_on: true }]);
    expect(calls.list_proposals(null, "waiting")).toMatchObject([{ method: "remove_context" }]);
    expect(calls.list_pending_moves("pending")).toHaveLength(1);
    expect(calls.list_mcp_servers()).toMatchObject([{ id: "recipes", address: "https://mcp.example.org/mcp", enabled: false }]);
  });

  it("keeps the settings away from their defaults", () => {
    const calls = open_released();

    expect(calls.get_settings()).toMatchObject({
      refresh_minutes: 45,
      history_days: 365,
      routing_conflict_policy: "ordered_priority",
      engine: "fake",
      action_policy: { rename_context: "auto", "add_entry:note": "auto" },
      source_marks: { "tests.sample-app": { send_to_hosted: false, trusted: true } },
      "background.enabled": true,
      "background.daily_runs": 12,
      "interests.max_accepted": 3,
      "mood.dates": [{ day: "06-01", label: "Garden day", kind: "celebrate" }],
      "maintenance.jobs": { digest: { on: true } },
    });
  });

  it("keeps its history, and brings a deleted node back from it", async () => {
    const calls = open_released();
    const deleted = calls.list_recent_changes(20).find((change) => change.change === "deleted" && change.item_name === "Skip list")!;
    expect(calls.list_item_history("entry", deleted.item_id).map((version) => [version.change, version.item_name])).toEqual([
      ["deleted", "Skip list"],
      ["edited", "Skip list"],
      ["created", "Scrap list"],
    ]);

    calls.restore_item_version("entry", deleted.id);

    expect(calls.get_context(deleted.item_id)).toMatchObject({ name: "Skip list" });
    expect((await calls.get_guidance(`context:${deleted.item_id}`)).text).toBe("Old cupboards first.");
    expect(calls.list_item_history("entry", deleted.item_id)).toHaveLength(4);
  });

  it("undoes the changes the assistant applied before", () => {
    const calls = open_released();
    const conversation_id = String(database.prepare("SELECT conversation_id FROM conversation_messages WHERE text LIKE 'Note the book club%'").get()!.conversation_id);
    const undos = calls.list_change_undos(conversation_id);
    expect(undos).toMatchObject([
      { call_id: "t1", state: "possible" },
      { call_id: "t2", state: "possible" },
    ]);

    for (const undo of undos) calls.undo_change(undo.message_id, undo.call_id);

    const names = calls.list_contexts(true).map((context) => context.name);
    expect(names).toContain("Reading list");
    expect(names).not.toContain("Books to read");
    expect(names).not.toContain("Book club");
  });
});

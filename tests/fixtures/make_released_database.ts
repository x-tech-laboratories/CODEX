// Makes tests/fixtures/released_database.db.gz, a database as the released CODEX leaves it, from made-up data only.
// The committed file was made at de27a12 with x-app 0.226.10 by `node tests/fixtures/make_released_database.ts`; it
// stands for that release, so it is not made again with newer code.

// ── Imports ──────────────────────────────────────────────────────────────────

import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { gzipSync } from "node:zlib";

import { define_plugin } from "@x-tech-laboratories/x-app/plugins";
import { write_setting } from "@x-tech-laboratories/x-app/settings";

import { seed_samples } from "../../src/dev/seed.ts";
import type { ContextPlugin, ContextPluginApi } from "../../src/shared/collectors/host.ts";
import { wait_for_runs } from "../../src/shared/conversations/run.ts";
import { use_host } from "../../src/shared/host.ts";
import { register_device } from "../../src/shared/jobs/records.ts";
import { wait_for_job } from "../../src/shared/jobs/runner.ts";
import type { McpServerRecord } from "../../src/shared/mcp/model.ts";
import { start_fixture, type Fixture } from "./assistant_fixture.ts";
import { bind_methods, open_store, sync_engine } from "./store.ts";

// ── Files ────────────────────────────────────────────────────────────────────

const data_folder = "/tmp/codex-released-fixture";
const database_path = join(data_folder, "codex.db");
const packed_path = join(data_folder, "packed.db");
const output_path = join(import.meta.dirname, "released_database.db.gz");

rmSync(data_folder, { recursive: true, force: true });
mkdirSync(data_folder, { recursive: true });
const seeded = new DatabaseSync(database_path);
seeded.exec("PRAGMA journal_mode = WAL");
open_store(seeded);
seed_samples({ commands: bind_methods(() => seeded, () => undefined) }, join(data_folder, "sample-files"));
seeded.close();

// ── A made-up app ────────────────────────────────────────────────────────────

// Bookmarks in one folder, which a binding pulls from and a routing rule moves into.
const shelf_item = { source_id: "shelf-1", kind: "link", title: "Shelf brackets", uri: "https://example.org/shelf-brackets" };
const sample_plugin: ContextPlugin = define_plugin<ContextPluginApi>({
  id: "tests.sample-app",
  name: "Sample app",
  version: "1.0.0",
  start: (context) =>
    context.provide("collector", "sample_app", {
      label: "Sample app",
      kinds: ["link"],
      resolve: async (ids) => Object.fromEntries(ids.map((id) => [id, { ...shelf_item, source_id: id }])),
      feeds: { list: async () => [{ id: "folder:shelves", label: "Shelves", kind: "Folder" }], items: async () => [shelf_item] },
      containers: { single_home: true, list: async () => [{ id: "folder:shelves", label: "Shelves", kind: "Folder" }], place: async () => undefined },
    }),
});

// ── Helpers ──────────────────────────────────────────────────────────────────

// Has the scripted engine make the calls given, as the assistant would, and gives back the conversation's id.
async function ask(fixture: Fixture, context_id: string, message: string, steps: { name: string; arguments: Record<string, unknown> }[]): Promise<string> {
  fixture.set_script(async function* (request) {
    for (const [index, step] of steps.entries()) {
      yield { type: "tool_call", id: `t${index + 1}`, name: step.name, arguments: step.arguments };
      const outcome = await request.tools.call(step.name, step.arguments);
      yield { type: "tool_result", id: `t${index + 1}`, ...outcome };
    }
    yield { type: "done", text: "Done." };
  });
  const { conversation_id } = await fixture.calls.send_message(context_id, message);
  await wait_for_runs();
  return conversation_id;
}

function insert_row(database: DatabaseSync, table: string, row: Record<string, SQLInputValue>): void {
  const columns = Object.keys(row);
  database.prepare(`INSERT INTO ${table} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`).run(...Object.values(row));
}

// ── Data ─────────────────────────────────────────────────────────────────────

const database = new DatabaseSync(database_path);
const fixture = start_fixture({ database, plugins: [sample_plugin] });
const { calls } = fixture;
const now = new Date().toISOString();
const node_named = (name: string): string => calls.list_contexts(true).find((context) => context.name === name)!.id;
const kitchen = node_named("Kitchen");
const garden = node_named("Garden");
const reading_list = node_named("Reading list");

// Settings away from their defaults
calls.set_setting("refresh_minutes", 45);
calls.set_setting("history_days", 365);
calls.set_setting("routing_conflict_policy", "ordered_priority");
calls.set_setting("background.enabled", true);
calls.set_setting("background.daily_runs", 12);
calls.set_action_level("rename_context", "auto");
calls.set_action_level("add_entry:note", "auto");
calls.set_source_mark("tests.sample-app", "trusted", true);
calls.set_mood_dates([{ day: "06-01", label: "Garden day", kind: "celebrate" }]);
calls.set_maintenance_job("digest", { on: true });
calls.set_max_interests(3);
const sample_server: McpServerRecord = { id: "recipes", name: "Recipes", transport: "http", address: "https://mcp.example.org/mcp", token: "", command: "", args: [], variables: [], device: "", enabled: false, tools: [{ name: "find_recipe", description: "Finds a recipe.", input_schema: { type: "object", properties: {} }, read_only: true }], listed_at: now };
write_setting(database, "mcp_servers", [sample_server]);

// The tree, its entries, links, guidance and tags
const boiler = calls.add_entry("entity", "Boiler", "In the utility room.", { entity: { kind: "topic" } });
calls.link_entries(boiler, kitchen, "about", "heats");
await calls.set_guidance("global", "Answer in short sentences.", "");
await calls.set_guidance("linking", "Link a quote to the room it is for.", "");
calls.set_context_view(kitchen, "cards");
const tag_group = calls.add_tag_group("Room", false, true) as unknown;
const tag_group_id = typeof tag_group === "string" ? tag_group : (tag_group as { id: string }).id;
const tag = calls.add_tag({ name: "Downstairs", group_id: tag_group_id, color: "#336699" }) as unknown;
calls.tag_target(kitchen, typeof tag === "string" ? tag : (tag as { id: string }).id);
calls.set_node_research(garden, true, "raised bed soil mix");

// A binding, a routing rule and a move waiting for approval
const shelves = calls.add_container("Shelves", null);
const binding = await calls.add_binding(shelves, "sample_app", "folder:shelves", "Shelves", "both");
await calls.sync_bindings([binding.id]);
calls.add_item([garden], "links", { source_id: "https://example.org/shed-shelf", kind: "link", title: "Shed shelf", uri: "https://example.org/shed-shelf" }, "");
calls.add_routing_rule({ name: "Shelf links", target_node_id: shelves, mode: "preview", condition: { match: "all", conditions: [{ kind: "title", text: "shed shelf", matches: true }] } });
await calls.run_routing({});

// Interests and blueprints
calls.add_interest("growing tomatoes in a cold greenhouse", "The garden has one.");
const blueprint = calls.add_blueprint("Compare quotes", "When several quotes came in", "1. List each quote.\n2. Compare the totals.", kitchen) as unknown;
const blueprint_id = typeof blueprint === "string" ? blueprint : (blueprint as { id: string }).id;
calls.change_blueprint(blueprint_id, { body: "1. List each quote.\n2. Compare the totals.\n3. Say which is lowest." });

// What a program proposed: an entry turned down, one still waiting, and a change to the blueprint
const program_calls = bind_methods(() => database, () => undefined, "program");
const turned_down = program_calls.add_entry("note", "Paint colours", "Sage or cream.");
calls.reject_entry_proposals([turned_down]);
program_calls.add_entry("note", "Lighting", "Three spots over the island.");
program_calls.change_blueprint(blueprint_id, { title: "Compare the quotes" });

// Conversations: changes the assistant applied, one it proposed, and its working memory
await ask(fixture, reading_list, "Note the book club and name this list better", [
  { name: "add_entry", arguments: { type: "note", title: "Book club", body: "First Tuesday of the month." } },
  { name: "rename_context", arguments: { id: reading_list, name: "Books to read" } },
]);
const conversation_id = await ask(fixture, kitchen, "Take the garden off the list", [
  { name: "remove_context", arguments: { id: garden } },
]);
calls.add_working_task(conversation_id, "Ask for a second quote");
calls.add_working_note(conversation_id, "The first quote leaves out the sink.");

// A job and its run, on this made-up device
use_host({ jobs: { database: () => database, device: "Example laptop", now: () => Date.now(), on_finished: () => undefined } });
fixture.set_script(async function* () {
  yield { type: "done", text: "Nothing is due today." };
});
const device_id = register_device(database, "Example laptop", "desktop", Date.now());
calls.set_background_device(device_id);
const job_id = calls.add_job({ title: "Morning review", instruction: "List what is due today.", context_id: kitchen, schedule: { kind: "at", time: "07:30", weekdays: [1, 2, 3, 4, 5] }, only_when_changed: false, limits: { max_rounds: 4, max_tokens: 10_000, max_runs_per_day: 6 } });
await calls.run_job_now(job_id);
await wait_for_job();
await wait_for_runs();

// A changed, a deleted and a restored node, for the history
const scrap = calls.add_context("Scrap list", null);
calls.rename_context(scrap, "Skip list");
calls.set_context_notes(scrap, "Old cupboards first.");
calls.remove_context(scrap);

// A paired device and what it may do here
sync_engine.claim_for_device(database, "example-laptop");
sync_engine.write_peer(database, "example-phone", { sent_seq: 1 });
calls.set_device_template("example-phone", "view_only");

// ── Rows only longer work writes ─────────────────────────────────────────────

const messages = calls.get_conversation(conversation_id).messages;
const run_id = "sample-run";
insert_row(database, "conversation_compactions", { id: "sample-compaction", conversation_id, summary: "The user is comparing kitchen quotes.", through_id: messages[0]!.id, through_at: now, created_at: now });
insert_row(database, "hosted_sends", { id: "sample-send", run_id, conversation_id, engine: "fake", model: "fake-model", item_count: 1, sent_at: now });
insert_row(database, "blueprint_uses", { id: "sample-use", blueprint_id, conversation_id, run_id, used_at: now });
insert_row(database, "maintenance_checks", { job: "digest", device: "Example laptop", checked_at: now, day: now.slice(0, 10) });
insert_row(database, "pass_changes", { id: "sample-pass", run_id, kind: "move", title: "Moved Garden", node_id: garden, before_branch: "Global", after_branch: "Home renovation", undo_data: "{}", applied_at: now });
insert_row(database, "item_source_cursors", { source_id: "sample", cursor: "7", updated_at: now });
insert_row(database, "item_source_stamps", { item_id: "x-tasks:sample-1", source_id: "sample", changed_at: now });
insert_row(database, "job_events", { job_id, event: "sample_event", queued_at: now });

insert_row(database, "job_checks", { job_id, checked_at: now, context_mark: "sample-mark" });
insert_row(database, "item_marks", { kind: "node", id: kitchen, fingerprint: "sample-fingerprint", changed_at: now });

// ── Packing ──────────────────────────────────────────────────────────────────

database.exec(`VACUUM INTO '${packed_path}'`);
database.close();
writeFileSync(output_path, gzipSync(readFileSync(packed_path), { level: 9 }));

const packed = new DatabaseSync(packed_path, { readOnly: true });
for (const { name } of packed.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all()) {
  process.stdout.write(`${String(name)} ${packed.prepare(`SELECT count(*) AS total FROM "${String(name)}"`).get()!.total}\n`);
}
packed.close();
rmSync(data_folder, { recursive: true, force: true });
process.stdout.write(`Made ${output_path}, ${readFileSync(output_path).length} bytes\n`);
process.exit(0);

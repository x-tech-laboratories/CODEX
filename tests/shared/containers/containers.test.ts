import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { define_plugin } from "@x-tech-laboratories/x-app/plugins";

import { add_store_plugins, type ContextPluginApi } from "../../../src/shared/collectors/host.ts";
import { app_info } from "../../../src/shared/collectors/collector.ts";
import { emit_app_event } from "../../../src/shared/events.ts";
import { migrations } from "../../../src/shared/containers/migrations/index.ts";
import { pending_move, routing_rule } from "../../../src/shared/containers/schema.ts";
import { empty_tag_rule } from "../../../src/shared/tags/model.ts";
import { bind_methods, open_store } from "../../fixtures/store.ts";

// Register two in-memory test collectors: one single-home (with write-back + rekey) and one multi-home.
const placed_calls: { collector: string; source_id: string; container_id: string }[] = [];

add_store_plugins(
  () =>
    define_plugin<ContextPluginApi>({
      id: "codex.test-single",
      name: "Test Single Home",
      version: app_info.version,
      app: app_info.id,
      description: "Test single-home collector",
      start: (context) => {
        context.provide("collector", "test_single", {
          label: "Test Single",
          kinds: ["link"],
          containers: {
            single_home: true,
            list: async () => [
              { id: "folder:fun", label: "Fun", kind: "Folder" },
              { id: "folder:work", label: "Work", kind: "Folder" },
            ],
            place: async (source_id, container_id) => {
              placed_calls.push({ collector: "test_single", source_id, container_id });
              const next_id = `${container_id}/${source_id}`;
              return {
                source_id: next_id,
                item: {
                  source_id: next_id,
                  kind: "link",
                  title: "YouTube video",
                  uri: "https://youtube.com/watch?v=123",
                  detail: { container_id },
                },
              };
            },
          },
        });
      },
    }),
  () =>
    define_plugin<ContextPluginApi>({
      id: "codex.test-multi",
      name: "Test Multi Home",
      version: app_info.version,
      app: app_info.id,
      description: "Test multi-home collector",
      start: (context) => {
        context.provide("collector", "test_multi", {
          label: "Test Multi",
          kinds: ["task"],
          containers: {
            single_home: false,
            list: async () => [
              { id: "tag:a", label: "Tag A", kind: "Tag" },
              { id: "tag:b", label: "Tag B", kind: "Tag" },
            ],
            place: async (source_id, container_id) => {
              placed_calls.push({ collector: "test_multi", source_id, container_id });
            },
          },
        });
      },
    }),
);

function start() {
  placed_calls.length = 0;
  const database = new DatabaseSync(":memory:");
  open_store(database);
  const calls = bind_methods(() => database, () => undefined);
  return { database, calls };
}

describe("container nodes and cross-app routing", () => {
  it("lists container nodes with their bindings from the one bindings table", async () => {
    const { calls } = start();
    const fun_id = calls.add_container("Fun", null);
    const list = calls.list_containers();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: fun_id, name: "Fun", bindings: [] });

    const binding = await calls.add_binding(fun_id, "test_single", "folder:fun", "Fun", "push");
    expect(calls.get_container(fun_id).bindings).toEqual([{ id: binding.id, collector: "test_single", container_id: "folder:fun", label: "Fun", direction: "push" }]);
    expect(calls.get_context(fun_id).feeds).toEqual([expect.objectContaining({ collector: "test_single", feed_id: "folder:fun", direction: "push" })]);

    await calls.update_bindings([binding.id], { label: "Fun Push" });
    expect(calls.list_containers()[0]!.bindings[0]).toMatchObject({ id: binding.id, label: "Fun Push", direction: "push" });

    calls.remove_bindings([binding.id]);
    expect(calls.get_container(fun_id).bindings).toHaveLength(0);

    // Preset Containers type tag is seeded.
    expect(calls.list_tags().some((tag) => tag.id === "type_container")).toBe(true);
  });

  it("moves bindings kept in a container's attributes into the bindings table", () => {
    const { database, calls } = start();
    const fun_id = calls.add_container("Fun", null);
    const legacy = [{ id: "old", collector: "test_single", container_id: "folder:fun", label: "Fun", direction: "both" }];
    database.prepare("UPDATE entries SET attributes = ? WHERE id = ?").run(JSON.stringify({ bindings: legacy }), fun_id);

    calls.rename_context(fun_id, "Fun stuff");

    expect(calls.list_bindings(fun_id)).toEqual([expect.objectContaining({ collector: "test_single", external_id: "folder:fun", label: "Fun", direction: "both" })]);
    const attributes = (database.prepare("SELECT attributes FROM entries WHERE id = ?").get(fun_id) as { attributes: string }).attributes;
    expect(JSON.parse(attributes).bindings ?? []).toEqual([]);
  });

  it("syncs a pushing binding by placing the node's items in its container, keeping how it went", async () => {
    const { calls } = start();
    const fun_id = calls.add_container("Fun", null);
    const binding = await calls.add_binding(fun_id, "test_single", "folder:fun", "Fun", "push");
    const item_id = calls.add_item([fun_id], "test_single", { source_id: "bm-1", kind: "link", title: "YouTube video", uri: "https://youtube.com/watch?v=123" });

    expect(calls.preview_binding_sync(binding.id)).toEqual([{ item_id, title: "YouTube video" }]);
    const [synced] = await calls.sync_bindings([binding.id]);

    expect(placed_calls).toEqual([{ collector: "test_single", source_id: "bm-1", container_id: "folder:fun" }]);
    expect(synced).toMatchObject({ last_status: "ok", last_report: { placed: 1, problems: [] } });
    expect(calls.preview_binding_sync(binding.id)).toEqual([]);
    expect(calls.get_context(fun_id).items.map((item) => item.id)).toEqual(["test_single:folder:fun/bm-1"]);
    await expect(calls.sync_bindings([])).rejects.toThrow("at least one");
  });

  it("validates container and routing rule inputs", async () => {
    const { calls } = start();
    const note_id = calls.add_context("Plain Note");
    expect(() => calls.add_container("   ")).toThrow(/name/i);
    expect(() => calls.get_container(note_id)).toThrow(/not a container/i);
    const fun_id = calls.add_container("Fun");
    await expect(calls.add_binding(fun_id, "", "x", "x")).rejects.toThrow(/needs a collector/i);
    expect(() => calls.remove_bindings([`${fun_id}|test_single|missing`])).toThrow(/no binding/i);
    expect(() =>
      calls.add_routing_rule({ name: "  ", target_node_id: fun_id, condition: { match: "all", conditions: [] } }),
    ).toThrow(/empty/i);
    expect(() =>
      calls.add_routing_rule({ name: "Bad target", target_node_id: note_id, condition: { match: "all", conditions: [] } }),
    ).toThrow(/not a container/i);
  });

  it("previews rules, queues pending moves in preview mode, and applies external write-back on approval", async () => {
    const { calls } = start();
    const inbox = calls.add_context("Inbox");
    const fun_id = calls.add_container("Fun", null);
    await calls.add_binding(fun_id, "test_single", "folder:fun", "Fun", "push");

    const item_id = calls.add_item([inbox], "test_single", {
      source_id: "bm-1",
      kind: "link",
      title: "YouTube video",
      uri: "https://youtube.com/watch?v=123",
    });

    const rule = calls.add_routing_rule({
      name: "YouTube → Fun",
      target_node_id: fun_id,
      mode: "preview",
      sync_external: true,
      condition: {
        match: "all",
        conditions: [
          { kind: "collector", value: "test_single", matches: true },
          { kind: "uri", text: "youtube.com", matches: true },
        ],
      },
    });

    const preview = await calls.preview_routing({ rule_id: rule.id });
    expect(preview).toHaveLength(1);
    expect(preview[0]).toMatchObject({
      item_id,
      target_node_id: fun_id,
      action: "preview",
      external_target: { collector: "test_single", container_id: "folder:fun", label: "Fun" },
    });

    const report = await calls.run_routing({});
    expect(report).toMatchObject({ evaluated: 1, applied: 0, queued: 1, conflicts: 0 });

    const pending = calls.list_pending_moves("pending");
    expect(pending).toHaveLength(1);
    expect(pending[0]!.reason).toBe("preview");

    await calls.approve_pending_move(pending[0]!.id);
    expect(placed_calls).toEqual([{ collector: "test_single", source_id: "bm-1", container_id: "folder:fun" }]);
    // Item was re-keyed to the new source_id returned by place() and filed under Fun.
    const moved_id = "test_single:folder:fun/bm-1";
    expect(calls.get_context(fun_id).items.some((item) => item.id === moved_id)).toBe(true);
    expect(calls.list_pending_moves("pending")).toHaveLength(0);
    // Re-running preview now sees it as a no-op.
    expect(await calls.preview_routing({})).toHaveLength(0);
  });

  it("handles single-home conflicts via pause_for_review or ordered priority", async () => {
    const { calls } = start();
    const inbox = calls.add_context("Inbox");
    const fun_id = calls.add_container("Fun");
    const work_id = calls.add_container("Work");

    calls.add_item([inbox], "test_single", {
      source_id: "bm-2",
      kind: "link",
      title: "Tech talk on YouTube",
      uri: "https://youtube.com/watch?v=tech",
    });

    const r1 = calls.add_routing_rule({
      name: "YouTube → Fun",
      target_node_id: fun_id,
      mode: "auto",
      condition: { match: "all", conditions: [{ kind: "uri", text: "youtube.com", matches: true }] },
    });
    const r2 = calls.add_routing_rule({
      name: "Tech → Work",
      target_node_id: work_id,
      mode: "auto",
      condition: { match: "all", conditions: [{ kind: "title", text: "tech", matches: true }] },
    });

    // Default policy is pause_for_review: both competing rules are queued as conflicts.
    const conflict_report = await calls.run_routing({});
    expect(conflict_report).toMatchObject({ applied: 0, queued: 2, conflicts: 2 });
    const pending = calls.list_pending_moves("pending");
    expect(pending).toHaveLength(2);
    expect(pending.every((m) => m.reason === "conflict")).toBe(true);

    // Approving one dismisses the competing conflict for the same item.
    const work_move = pending.find((m) => m.rule_id === r2.id)!;
    await calls.approve_pending_move(work_move.id);
    expect(calls.list_pending_moves("pending")).toHaveLength(0);
    expect(calls.get_context(work_id).items).toHaveLength(1);

    // Now test priority policy: move r2 ahead of r1 and add a new matching item.
    calls.set_setting("routing_conflict_policy", "priority");
    calls.move_routing_rule(r2.id, 0);
    expect(calls.list_routing_rules().map((r) => r.id)).toEqual([r2.id, r1.id]);

    calls.add_item([inbox], "test_single", {
      source_id: "bm-3",
      kind: "link",
      title: "Tech stream on YouTube",
      uri: "https://youtube.com/watch?v=stream",
    });
    const priority_report = await calls.run_routing({});
    expect(priority_report).toMatchObject({ applied: 1, queued: 0, conflicts: 0 });
    expect(calls.get_context(work_id).items).toHaveLength(2);
    expect(calls.get_context(fun_id).items).toHaveLength(0);
  });

  it("applies all matching rules for multi-home collectors and supports dismiss + event auto-routing", async () => {
    const { database, calls } = start();
    const inbox = calls.add_context("Inbox");
    const c1 = calls.add_container("Area A");
    const c2 = calls.add_container("Area B");
    await calls.add_binding(c1, "test_multi", "tag:a", "Tag A", "push");
    await calls.add_binding(c2, "test_multi", "tag:b", "Tag B", "push");

    const r1 = calls.add_routing_rule({
      name: "All tasks → A",
      target_node_id: c1,
      mode: "auto",
      condition: { match: "all", conditions: [{ kind: "collector", value: "test_multi", matches: true }] },
    });
    calls.add_routing_rule({
      name: "All tasks → B",
      target_node_id: c2,
      mode: "auto",
      condition: { match: "all", conditions: [{ kind: "collector", value: "test_multi", matches: true }] },
    });

    const item_id = calls.add_item([inbox], "test_multi", {
      source_id: "t-1",
      kind: "task",
      title: "Multi task",
    });

    // Event-driven auto-routing triggers on item_appeared.
    emit_app_event(database, { source: "source_app", event: "item_appeared", collector: "test_multi", ref_id: item_id });
    await new Promise((resolve) => setTimeout(resolve, 25));

    expect(calls.get_context(c1).items.some((i) => i.id === item_id)).toBe(true);
    expect(calls.get_context(c2).items.some((i) => i.id === item_id)).toBe(true);
    expect(placed_calls).toHaveLength(2);

    // Update, dismiss, and delete rule paths.
    calls.update_routing_rule(r1.id, { mode: "preview", name: "Renamed" });
    expect(calls.list_routing_rules().find((r) => r.id === r1.id)?.name).toBe("Renamed");
    const t2 = calls.add_item([inbox], "test_multi", { source_id: "t-2", kind: "task", title: "Second task" });
    await calls.run_routing({ rule_id: r1.id, item_ids: [t2] });
    const move = calls.list_pending_moves("pending")[0]!;
    calls.dismiss_pending_move(move.id);
    expect(calls.list_pending_moves("dismissed")).toHaveLength(1);
    calls.remove_routing_rule(r1.id);
    expect(calls.list_routing_rules()).toHaveLength(1);
  });

  it("lists what a node can bind to in a collector, with the ways each can go", async () => {
    const { calls } = start();
    const list = await calls.list_binding_targets("test_single");
    expect(list).toEqual([
      { id: "folder:fun", label: "Fun", kind: "Folder", can_pull: false, can_push: true },
      { id: "folder:work", label: "Work", kind: "Folder", can_pull: false, can_push: true },
    ]);
  });

  it("adopts the routing tables a database made before the entities already has, reading and changing them with nothing lost", () => {
    const database = new DatabaseSync(":memory:");
    database.exec("CREATE TABLE schema_versions (owner TEXT PRIMARY KEY, version INTEGER NOT NULL); INSERT INTO schema_versions (owner, version) VALUES ('containers', 1);");
    for (const statement of migrations.flatMap((migration) => migration.statements)) database.exec(statement);
    // Rows as the hand-written calls stored them: places from 1, 1 or 0, JSON as text; one condition is damaged and its container is gone.
    database.exec(`
      INSERT INTO routing_rules (id, name, position, enabled, condition_json, target_node_id, mode, sync_external, created_at, updated_at) VALUES
        ('a', 'Links', 1, 1, '{"match":"all","conditions":[{"kind":"target","target_kind":"item"}]}', 'gone', 'auto', 0, '2026-01-01T00:00:00Z', '2026-01-02T00:00:00Z'),
        ('b', 'Damaged', 2, 1, 'not a rule', 'gone', 'preview', 1, '2026-01-03T00:00:00Z', '2026-01-03T00:00:00Z');
      INSERT INTO routing_pending_moves (id, item_id, rule_id, target_node_id, collector, reason, competing_rule_ids, created_at) VALUES
        ('m', 'item-1', 'a', 'gone', 'files', 'conflict', '["a","b"]', '2026-01-04T00:00:00Z');
    `);
    const rows = () => ({ rules: database.prepare("SELECT * FROM routing_rules ORDER BY id").all(), moves: database.prepare("SELECT * FROM routing_pending_moves ORDER BY id").all() });
    const before = rows();

    open_store(database);
    const api = bind_methods(() => database, () => undefined);

    // The tables are adopted as they are: no column differs, the version stays, and opening rewrote no row.
    expect([...routing_rule.schema_problems(database), ...pending_move.schema_problems(database)]).toEqual([]);
    expect(database.prepare("SELECT version FROM schema_versions WHERE owner = 'containers'").get()).toEqual({ version: 1 });
    expect(rows()).toEqual(before);

    expect(api.list_routing_rules()).toEqual([
      { id: "a", name: "Links", position: 1, enabled: true, condition: { match: "all", conditions: [{ kind: "target", target_kind: "item" }] }, target_node_id: "gone", mode: "auto", sync_external: false, created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-02T00:00:00Z" },
      { id: "b", name: "Damaged", position: 2, enabled: true, condition: empty_tag_rule, target_node_id: "gone", mode: "preview", sync_external: true, created_at: "2026-01-03T00:00:00Z", updated_at: "2026-01-03T00:00:00Z" },
    ]);
    expect(api.list_pending_moves("all")).toEqual([
      { id: "m", item_id: "item-1", item_title: "item-1", rule_id: "a", rule_name: "Links", target_node_id: "gone", target_node_name: "gone", collector: "files", external_container_id: "", external_label: "", reason: "conflict", competing_rule_ids: ["a", "b"], status: "pending", error: "", created_at: "2026-01-04T00:00:00Z", decided_at: "" },
    ]);

    // A rule whose container is gone can still be switched off, which stamps the change and keeps the rest; a new target must be a container.
    const off = api.update_routing_rule("a", { enabled: false });
    expect(off).toMatchObject({ enabled: false, name: "Links", mode: "auto", position: 1, created_at: "2026-01-01T00:00:00Z" });
    expect(off.updated_at > "2026-01-02T00:00:00Z").toBe(true);
    expect(() => api.update_routing_rule("a", { target_node_id: "gone" })).toThrow();
    expect(() => api.update_routing_rule("a", { mode: "sometimes" as "auto" })).toThrow('Invalid routing mode "sometimes".');

    // The first move counts the places from 0, and removing a rule takes the move it queued that still waits.
    api.move_routing_rule("b", 0);
    expect(api.list_routing_rules().map((rule) => [rule.id, rule.position])).toEqual([["b", 0], ["a", 1]]);
    expect(() => api.move_routing_rule("b", -1)).toThrow("Not a place: -1");
    api.remove_routing_rule("a");
    expect(api.list_pending_moves("all")).toEqual([]);
    expect(() => api.remove_routing_rule("a")).toThrow("No routing rule a");
  });

  it("lists a pending move whose stored competing rules are not a list of strings with the strings only", () => {
    const database = new DatabaseSync(":memory:");
    open_store(database);
    const insert = database.prepare("INSERT INTO routing_pending_moves (id, item_id, rule_id, target_node_id, collector, reason, competing_rule_ids, created_at) VALUES (?, 'item-1', 'a', 'gone', 'files', 'conflict', ?, ?)");
    ["null", "junk", '{"a":1}', '["r1", 5]'].forEach((stored, index) => insert.run(`m${index}`, stored, `2026-01-0${4 - index}T00:00:00Z`));
    const api = bind_methods(() => database, () => undefined);
    expect(api.list_pending_moves("all").map((move) => move.competing_rule_ids)).toEqual([[], [], [], ["r1"]]);
  });
});

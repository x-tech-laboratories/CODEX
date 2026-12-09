import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { define_plugin } from "@x-tech-laboratories/x-app/plugins";

import { add_store_plugins, type ContextPluginApi } from "../../../src/shared/collectors/host.ts";
import { app_info } from "../../../src/shared/collectors/collector.ts";
import { emit_app_event } from "../../../src/shared/events.ts";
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
  it("manages container nodes, PARA roles, and external container bindings synced with feeds", () => {
    const { calls } = start();
    const fun_id = calls.add_container("Fun", null, "area");
    const list = calls.list_containers();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: fun_id, name: "Fun", role: "area", bindings: [] });

    calls.set_container_role(fun_id, "resource");
    expect(calls.get_container(fun_id).role).toBe("resource");

    const binding = calls.add_container_binding(fun_id, "test_single", "folder:fun", "Fun", "both");
    expect(calls.get_container(fun_id).bindings).toHaveLength(1);
    // "both" direction follows the feed on the node.
    expect(calls.get_context(fun_id).feeds.some((f) => f.collector === "test_single" && f.feed_id === "folder:fun")).toBe(true);

    // Updating to push-only removes the pull feed while keeping the binding.
    calls.add_container_binding(fun_id, "test_single", "folder:fun", "Fun Push", "push");
    expect(calls.get_container(fun_id).bindings[0]).toMatchObject({ id: binding.id, label: "Fun Push", direction: "push" });
    expect(calls.get_context(fun_id).feeds).toHaveLength(0);

    calls.remove_container_binding(fun_id, binding.id);
    expect(calls.get_container(fun_id).bindings).toHaveLength(0);

    // Preset Containers type tag is seeded.
    expect(calls.list_tags().some((tag) => tag.id === "type_container")).toBe(true);
  });

  it("validates container and routing rule inputs", () => {
    const { calls } = start();
    const note_id = calls.add_context("Plain Note");
    expect(() => calls.add_container("   ")).toThrow(/name/i);
    expect(() => calls.add_container("Bad", null, "nope" as never)).toThrow(/role/i);
    expect(() => calls.get_container(note_id)).toThrow(/not a container/i);
    const fun_id = calls.add_container("Fun");
    expect(() => calls.add_container_binding(fun_id, "", "x", "x")).toThrow(/required/i);
    expect(() => calls.remove_container_binding(fun_id, "missing")).toThrow(/not found/i);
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
    const fun_id = calls.add_container("Fun", null, "area");
    calls.add_container_binding(fun_id, "test_single", "folder:fun", "Fun", "push");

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
    calls.add_container_binding(c1, "test_multi", "tag:a", "Tag A", "push");
    calls.add_container_binding(c2, "test_multi", "tag:b", "Tag B", "push");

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

  it("lists external containers from a collector", async () => {
    const { calls } = start();
    const list = await calls.list_collector_containers("test_single");
    expect(list.map((c) => c.id)).toEqual(["folder:fun", "folder:work"]);
  });
});

import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  enqueue_bookmark_move,
  is_bookmark_bridge_connected,
  live_bookmark_folders,
  live_bookmarks_in_folder,
  live_resolve_bookmarks,
  live_search_bookmarks,
  reset_bookmark_bridge,
  set_bookmark_bridge_emitter,
  type BookmarkBridgeCommand,
} from "../../../src/shared/containers/bookmarks_bridge.ts";
import { bind_methods, open_store } from "../../fixtures/store.ts";

function setup() {
  const database = new DatabaseSync(":memory:");
  open_store(database);
  const calls = bind_methods(() => database, () => undefined);
  return { database, calls };
}

afterEach(() => {
  set_bookmark_bridge_emitter(null);
  reset_bookmark_bridge();
});

describe("Firefox live bookmarks bridge", () => {
  it("syncs live folders and bookmarks, reports status, and serves search/resolve/folder queries", () => {
    const { calls } = setup();
    expect(calls.bookmark_bridge_status().connected).toBe(false);

    const synced = calls.bookmark_bridge_sync({
      folders: [
        { id: "menu________", label: "Bookmarks Menu", kind: "Folder" },
        { id: "folder:fun123", label: "Bookmarks Menu / Fun", kind: "Folder" },
      ],
      bookmarks: [
        {
          source_id: "bm-yt",
          kind: "link",
          title: "Funny Cat Video",
          snippet: "Bookmarks Menu / Fun",
          uri: "https://youtube.com/watch?v=cat",
          detail: { folder: "Bookmarks Menu / Fun", parent_id: "fun123", ancestor_ids: "menu________,fun123" },
        },
        {
          source_id: "bm-docs",
          kind: "link",
          title: "TypeScript Docs",
          snippet: "Bookmarks Menu",
          uri: "https://typescriptlang.org",
          detail: { folder: "Bookmarks Menu", parent_id: "menu________", ancestor_ids: "menu________" },
        },
      ],
    });

    expect(synced).toEqual({ ok: true, folder_count: 2, bookmark_count: 2 });
    expect(is_bookmark_bridge_connected()).toBe(true);
    expect(calls.bookmark_bridge_status()).toMatchObject({ connected: true, folder_count: 2, bookmark_count: 2, pending_commands: 0 });
    expect(live_bookmark_folders().map((f) => f.id)).toEqual(["folder:menu________", "folder:fun123"]);
    expect(live_search_bookmarks("youtube cat").map((b) => b.source_id)).toEqual(["bm-yt"]);
    expect(live_search_bookmarks("   ")).toHaveLength(2);
    expect(Object.keys(live_resolve_bookmarks(["bm-yt", "missing"]))).toEqual(["bm-yt"]);
    expect(live_bookmarks_in_folder("folder:fun123").map((b) => b.source_id)).toEqual(["bm-yt"]);
    expect(live_bookmarks_in_folder("folder:menu________").map((b) => b.source_id)).toEqual(["bm-yt", "bm-docs"]);
    expect(() => live_bookmarks_in_folder("bad:id")).toThrow(/Firefox has no bookmark folder/);
  });

  it("ingests created, changed, and removed bookmark events into pull-bound containers and auto-routing", async () => {
    const { database, calls } = setup();
    const fun_id = calls.add_container("Fun", null);
    // A binding made where the bookmarks collector runs, as sync brings it here.
    database
      .prepare("INSERT INTO context_feeds (context_id, collector, feed_id, label, added_at, direction) VALUES (?, 'bookmarks', 'folder:fun123', 'Bookmarks Menu / Fun', ?, 'both')")
      .run(fun_id, new Date().toISOString());

    // 1. Created inside a pull-bound folder files directly into the container.
    const created = await calls.bookmark_bridge_event({
      kind: "created",
      source_id: "bm-1",
      parent_id: "fun123",
      bookmark: {
        source_id: "bm-1",
        kind: "link",
        title: "Fun Link",
        snippet: "Bookmarks Menu / Fun",
        uri: "https://example.com/fun",
        detail: { parent_id: "fun123" },
      },
    });
    expect(created.filed_to).toEqual([fun_id]);
    expect(calls.get_context(fun_id).items).toHaveLength(1);

    // 2. Changed updates the existing item in place.
    const changed = await calls.bookmark_bridge_event({
      kind: "changed",
      source_id: "bm-1",
      parent_id: "fun123",
      bookmark: {
        source_id: "bm-1",
        kind: "link",
        title: "Updated Fun Link",
        snippet: "Bookmarks Menu / Fun",
        uri: "https://example.com/fun-v2",
        detail: { parent_id: "fun123" },
      },
    });
    expect(changed.item_id).toBe(created.item_id);
    expect(calls.get_context(fun_id).items[0]!.title).toBe("Updated Fun Link");

    // 3. Removed marks the existing item missing; removing an unknown bookmark is a no-op.
    const removed = await calls.bookmark_bridge_event({ kind: "removed", source_id: "bm-1" });
    expect(removed.item_id).toBe(created.item_id);
    expect(calls.get_context(fun_id).items[0]!.status).toBe("missing");
    expect((await calls.bookmark_bridge_event({ kind: "removed", source_id: "bm-unknown" })).item_id).toBeNull();

    // 4. Created outside any bound folder: ignored when no rule matches, routed when an enabled rule matches.
    const ignored = await calls.bookmark_bridge_event({
      kind: "created",
      source_id: "bm-noise",
      parent_id: "other",
      bookmark: { source_id: "bm-noise", kind: "link", title: "Random", uri: "https://random.test" },
    });
    expect(ignored.item_id).toBeNull();

    const videos_id = calls.add_container("Videos", null);
    calls.add_routing_rule({
      name: "YouTube to Videos",
      target_node_id: videos_id,
      mode: "auto",
      sync_external: false,
      condition: { match: "all", conditions: [{ kind: "uri", text: "youtube.com", matches: true }] },
    });
    const matched = await calls.bookmark_bridge_event({
      kind: "created",
      source_id: "bm-yt2",
      parent_id: "other",
      bookmark: { source_id: "bm-yt2", kind: "link", title: "YT Clip", uri: "https://youtube.com/watch?v=999" },
    });
    expect(matched.routed).toBe(true);
    expect(calls.get_context(videos_id).items.map((item) => item.source_id)).toContain("bm-yt2");
  });

  it("enqueues move commands, emits over SSE hook, polls, completes, and handles errors/timeouts", async () => {
    const { calls } = setup();
    await expect(enqueue_bookmark_move("bm-1", "folder:fun123")).rejects.toThrow(/not connected/);

    calls.bookmark_bridge_sync({ folders: [{ id: "folder:fun123", label: "Fun", kind: "Folder" }] });
    await expect(enqueue_bookmark_move("bm-1", "folder:")).rejects.toThrow(/empty/);

    const emitted: BookmarkBridgeCommand[] = [];
    set_bookmark_bridge_emitter((cmd) => emitted.push(cmd));

    // Success path
    const move_promise = enqueue_bookmark_move("bm-1", "folder:fun123", 5_000);
    expect(emitted).toHaveLength(1);
    const polled = calls.bookmark_bridge_poll();
    expect(polled).toHaveLength(1);
    expect(polled[0]!.bookmark_id).toBe("bm-1");
    expect(polled[0]!.parent_id).toBe("fun123");

    const ack = calls.bookmark_bridge_complete(polled[0]!.id, {
      ok: true,
      bookmark: { source_id: "bm-1", kind: "link", title: "Moved", uri: "https://example.com" },
    });
    expect(ack.acknowledged).toBe(true);
    expect(calls.bookmark_bridge_complete("unknown-id", { ok: true }).acknowledged).toBe(false);
    await expect(move_promise).resolves.toMatchObject({ source_id: "bm-1", item: { title: "Moved" } });

    // Failure path
    const fail_promise = enqueue_bookmark_move("bm-2", "fun123", 5_000);
    const [fail_cmd] = calls.bookmark_bridge_poll();
    calls.bookmark_bridge_complete(fail_cmd!.id, { ok: false, error: "Bookmark locked" });
    await expect(fail_promise).rejects.toThrow(/Bookmark locked/);

    // Timeout path
    vi.useFakeTimers();
    const timeout_promise = enqueue_bookmark_move("bm-3", "folder:fun123", 100);
    vi.advanceTimersByTime(150);
    await expect(timeout_promise).rejects.toThrow(/Timed out/);
    vi.useRealTimers();
  });
});

import { describe, expect, it, vi } from "vitest";

import {
  bookmark_node_to_item,
  create_echo_guard,
  execute_bookmark_command,
  flatten_bookmark_tree,
  resolve_folder_chain,
} from "../../extensions/firefox/lib/bookmarks_sync.js";
import { codex_call, normalize_server_url, read_sse_stream, stream_codex_events } from "../../extensions/firefox/lib/client.js";

function stream_of(chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
}

describe("CODEX Firefox extension helpers", () => {
  it("normalizes server URLs and performs authenticated RPC calls", async () => {
    expect(normalize_server_url("  https://codex.example.org/// ")).toBe("https://codex.example.org");

    const fetch_ok = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
    const result = await codex_call({ server_url: "https://codex.example.org/", token: "tok-1" }, "bookmark_bridge_status", [], fetch_ok);
    expect(result).toEqual({ ok: true });
    expect(fetch_ok).toHaveBeenCalledWith(
      "https://codex.example.org/api/call/bookmark_bridge_status",
      expect.objectContaining({
        method: "POST",
        headers: { "content-type": "application/json", authorization: "Bearer tok-1" },
        body: "[]",
      }),
    );

    const fetch_empty = vi.fn(async () => new Response("", { status: 200 }));
    expect(await codex_call({ server_url: "http://127.0.0.1:4173", token: "" }, "noop", [], fetch_empty)).toBeUndefined();

    const fetch_err = vi.fn(async () => new Response("Unauthorized", { status: 401 }));
    await expect(codex_call({ server_url: "http://127.0.0.1:4173", token: "bad" }, "x", [], fetch_err)).rejects.toThrow(/401/);
    await expect(codex_call({ server_url: "", token: "" }, "x", [], fetch_ok)).rejects.toThrow(/not configured/);
  });

  it("parses SSE event streams including JSON and plain-text payloads", async () => {
    const events: { event: string; data: unknown }[] = [];
    await read_sse_stream(
      stream_of([
        "event: codex:bookmark_command\ndata: {\"id\":\"c1\",\"kind\":\"move\"}\n\n",
        "data: plain text\n\n",
      ]),
      (evt) => events.push(evt),
    );
    expect(events).toEqual([
      { event: "codex:bookmark_command", data: { id: "c1", kind: "move" } },
      { event: "message", data: "plain text" },
    ]);

    const streamed: { event: string; data: unknown }[] = [];
    const fetch_sse = vi.fn(async () => new Response(stream_of(["event: ping\ndata: 42\n\n"]), { status: 200 }));
    await stream_codex_events({ server_url: "http://127.0.0.1:4173", token: "tok" }, (evt) => streamed.push(evt), undefined, fetch_sse);
    expect(streamed).toEqual([{ event: "ping", data: 42 }]);
  });

  it("flattens Firefox bookmark trees and suppresses echo loops", async () => {
    const tree = [
      {
        id: "root________",
        title: "",
        type: "folder",
        children: [
          {
            id: "menu________",
            parentId: "root________",
            title: "Bookmarks Menu",
            type: "folder",
            children: [
              {
                id: "fun123",
                parentId: "menu________",
                title: "Fun",
                type: "folder",
                children: [
                  { id: "bm1", parentId: "fun123", title: "YouTube", url: "https://youtube.com/watch?v=1", type: "bookmark" },
                  { id: "bm2", parentId: "fun123", title: "", url: "https://example.org", type: "bookmark" },
                ],
              },
            ],
          },
        ],
      },
    ];

    const { folders, bookmarks } = flatten_bookmark_tree(tree);
    expect(folders).toEqual([
      { id: "folder:menu________", label: "Bookmarks Menu", kind: "Folder" },
      { id: "folder:fun123", label: "Bookmarks Menu / Fun", kind: "Folder" },
    ]);
    expect(bookmarks).toHaveLength(2);
    expect(bookmarks[0]).toMatchObject({
      source_id: "bm1",
      title: "YouTube",
      snippet: "Bookmarks Menu / Fun",
      detail: { parent_id: "fun123", ancestor_ids: "menu________,fun123" },
    });
    expect(bookmarks[1]!.title).toBe("https://example.org");

    let now = 1000;
    const guard = create_echo_guard(500, () => now);
    expect(guard.is_suppressed("bm1")).toBe(false);
    guard.mark("bm1");
    expect(guard.is_suppressed("bm1")).toBe(true);
    now = 1600;
    expect(guard.is_suppressed("bm1")).toBe(false);
  });

  it("resolves folder chains and executes move commands cleanly", async () => {
    const nodes: Record<string, { id: string; parentId?: string; title: string; url?: string }> = {
      root________: { id: "root________", title: "" },
      menu________: { id: "menu________", parentId: "root________", title: "Bookmarks Menu" },
      fun123: { id: "fun123", parentId: "menu________", title: "Fun" },
      bm1: { id: "bm1", parentId: "menu________", title: "Clip", url: "https://youtube.com/watch?v=1" },
    };
    const bookmarks_api = {
      get: async (id: string) => (nodes[id] ? [nodes[id]] : []),
      move: async (id: string, { parentId }: { parentId: string }) => {
        if (!nodes[id]) throw new Error("Not found");
        nodes[id] = { ...nodes[id]!, parentId };
        return nodes[id]!;
      },
    };

    expect(await resolve_folder_chain(bookmarks_api, "fun123")).toEqual({
      folder_path: "Bookmarks Menu / Fun",
      ancestor_ids: ["menu________", "fun123"],
    });
    expect(bookmark_node_to_item(nodes.bm1!, "Bookmarks Menu", ["menu________"]).source_id).toBe("bm1");

    const guard = create_echo_guard();
    const ok = await execute_bookmark_command(bookmarks_api, { kind: "move", bookmark_id: "bm1", parent_id: "fun123" }, guard);
    expect(ok.ok).toBe(true);
    expect(guard.is_suppressed("bm1")).toBe(true);
    expect(ok.bookmark?.snippet).toBe("Bookmarks Menu / Fun");

    const fail = await execute_bookmark_command(bookmarks_api, { kind: "move", bookmark_id: "missing", parent_id: "fun123" }, guard);
    expect(fail).toEqual({ ok: false, error: "Not found" });

    const unsupported = await execute_bookmark_command(bookmarks_api, { kind: "delete", bookmark_id: "bm1", parent_id: "fun123" }, guard);
    expect(unsupported.ok).toBe(false);
  });
});

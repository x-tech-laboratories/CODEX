// Live bridge between CODEX and the dedicated CODEX Firefox WebExtension: holds the live bookmark folder tree and
// index pushed by the extension, ingests real-time bookmark events into CODEX (triggering container bindings and
// auto-routing), and dispatches move commands back to Firefox without touching places.sqlite.

// ── Imports ──────────────────────────────────────────────────────────────────

import { eq } from "@x-tech-laboratories/x-app/drizzle";
import { type SqlDatabase } from "@x-tech-laboratories/x-app/sql";

import { item_id_of, type ExternalContainer, type FoundItem } from "../collectors/collector.ts";
import { add_item, add_item_to_contexts } from "../contexts/records.ts";
import { items } from "../contexts/schema.ts";
import { emit_app_event } from "../events.ts";
import { drizzle_of } from "../feature.ts";
import { list_tags } from "../tags/records.ts";
import { rule_matches, type RuleSubject } from "../tags/rules.ts";
import { list_containers, list_routing_rules, now_iso } from "./records.ts";
import { read_auto_on_refresh, run_routing } from "./engine.ts";

// ── Types ────────────────────────────────────────────────────────────────────

export interface BookmarkBridgeCommand {
  id: string;
  kind: "move";
  bookmark_id: string;
  parent_id: string;
  created_at: string;
}

export interface BookmarkBridgeSnapshot {
  folders: ExternalContainer[];
  bookmarks?: FoundItem[];
}

export interface BookmarkBridgeEvent {
  kind: "created" | "changed" | "moved" | "removed";
  source_id: string;
  parent_id?: string;
  bookmark?: FoundItem;
}

export interface BookmarkBridgeCommandResult {
  ok: boolean;
  error?: string;
  bookmark?: FoundItem;
}

export interface BookmarkBridgeStatus {
  connected: boolean;
  last_seen_at: string | null;
  folder_count: number;
  bookmark_count: number;
  pending_commands: number;
}

interface PendingCommandEntry {
  command: BookmarkBridgeCommand;
  resolve: (value: { source_id?: string; item?: FoundItem }) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

// ── State ────────────────────────────────────────────────────────────────────

const connected_ttl_ms = 90_000;

let last_seen_ms = 0;
let live_folders: ExternalContainer[] = [];
const live_bookmarks = new Map<string, FoundItem>();
const pending_commands = new Map<string, PendingCommandEntry>();
let command_emitter: ((command: BookmarkBridgeCommand) => void) | null = null;
let command_seq = 0;

// Registers a transport hook (such as SSE in codex_services) to push new commands to the extension immediately.
export function set_bookmark_bridge_emitter(emitter: ((command: BookmarkBridgeCommand) => void) | null): void {
  command_emitter = emitter;
}

// Clears all in-memory bridge state and cancels pending timers (for tests and shutdown).
export function reset_bookmark_bridge(): void {
  for (const entry of pending_commands.values()) {
    clearTimeout(entry.timer);
    entry.reject(new Error("Bookmark bridge reset."));
  }
  pending_commands.clear();
  live_bookmarks.clear();
  live_folders = [];
  last_seen_ms = 0;
  command_seq = 0;
}

function touch(now = Date.now()): void {
  last_seen_ms = now;
}

export function is_bookmark_bridge_connected(now = Date.now()): boolean {
  return last_seen_ms > 0 && now - last_seen_ms <= connected_ttl_ms;
}

export function live_bookmark_folders(): ExternalContainer[] {
  return live_folders.slice();
}

export function live_search_bookmarks(query: string): FoundItem[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return Array.from(live_bookmarks.values());
  return Array.from(live_bookmarks.values()).filter((item) => {
    const haystack = `${item.title} ${item.uri ?? ""} ${item.snippet ?? ""}`.toLowerCase();
    return words.every((word) => haystack.includes(word));
  });
}

export function live_resolve_bookmarks(guids: string[]): Record<string, FoundItem> {
  const found: Record<string, FoundItem> = {};
  for (const guid of guids) {
    const item = live_bookmarks.get(guid);
    if (item) found[guid] = item;
  }
  return found;
}

export function live_bookmarks_in_folder(feed_id: string): FoundItem[] {
  const [kind, guid = ""] = feed_id.split(/:(.*)/s);
  if (kind !== "folder" || !guid) throw new Error(`Firefox has no bookmark folder ${feed_id}.`);
  const results: FoundItem[] = [];
  for (const item of live_bookmarks.values()) {
    const detail = item.detail ?? {};
    const parent_id = typeof detail.parent_id === "string" ? detail.parent_id : "";
    const ancestor_ids = typeof detail.ancestor_ids === "string" ? detail.ancestor_ids.split(",").filter(Boolean) : [];
    if (parent_id === guid || ancestor_ids.includes(guid)) results.push(item);
  }
  return results;
}

// ── Write-back command queue ─────────────────────────────────────────────────

export function folder_guid_of(container_id: string): string {
  const trimmed = container_id.trim();
  if (trimmed.startsWith("folder:")) return trimmed.slice("folder:".length);
  return trimmed;
}

// Sends a move command to the connected Firefox extension and waits for confirmation.
export function enqueue_bookmark_move(source_id: string, container_id: string, timeout_ms = 15_000): Promise<{ source_id?: string; item?: FoundItem }> {
  if (!is_bookmark_bridge_connected()) {
    return Promise.reject(new Error("Firefox extension is not connected; connect the CODEX Firefox extension to move bookmarks."));
  }
  const parent_id = folder_guid_of(container_id);
  if (!parent_id) return Promise.reject(new Error("Target bookmark folder id is empty."));

  const id = `bm_cmd_${Date.now()}_${++command_seq}`;
  const command: BookmarkBridgeCommand = {
    id,
    kind: "move",
    bookmark_id: source_id,
    parent_id,
    created_at: now_iso(),
  };

  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending_commands.delete(id);
      reject(new Error("Timed out waiting for the CODEX Firefox extension to move the bookmark."));
    }, timeout_ms);
    pending_commands.set(id, { command, resolve, reject, timer });
    command_emitter?.(command);
  });
}

// ── RPC Methods ──────────────────────────────────────────────────────────────

// Receives a full folder tree and optional bookmark list from the Firefox extension.
export function bookmark_bridge_sync(
  _database: SqlDatabase,
  snapshot: BookmarkBridgeSnapshot,
): { ok: true; folder_count: number; bookmark_count: number } {
  touch();
  live_folders = (snapshot.folders ?? []).map((folder) => ({
    id: folder.id.startsWith("folder:") ? folder.id : `folder:${folder.id}`,
    label: folder.label,
    kind: folder.kind || "Folder",
  }));
  if (Array.isArray(snapshot.bookmarks)) {
    live_bookmarks.clear();
    for (const bookmark of snapshot.bookmarks) {
      if (bookmark.source_id) live_bookmarks.set(bookmark.source_id, bookmark);
    }
  }
  return { ok: true, folder_count: live_folders.length, bookmark_count: live_bookmarks.size };
}

// Applies a single real-time bookmark event from Firefox, updating CODEX items, pull bindings, and auto-routing.
export async function bookmark_bridge_event(
  database: SqlDatabase,
  event: BookmarkBridgeEvent,
): Promise<{ item_id: string | null; filed_to: string[]; routed: boolean }> {
  touch();
  const db = drizzle_of(database);
  const item_id = item_id_of("bookmarks", event.source_id);

  if (event.kind === "removed") {
    live_bookmarks.delete(event.source_id);
    const existing = db.select({ id: items.id }).from(items).where(eq(items.id, item_id)).get();
    if (existing) {
      db.update(items).set({ status: "missing", seen_at: now_iso() }).where(eq(items.id, item_id)).run();
    }
    return { item_id: existing ? item_id : null, filed_to: [], routed: false };
  }

  const bookmark = event.bookmark;
  if (!bookmark) return { item_id: null, filed_to: [], routed: false };
  live_bookmarks.set(event.source_id, bookmark);

  const existing = db.select({ id: items.id }).from(items).where(eq(items.id, item_id)).get();
  const parent_id = event.parent_id ?? (typeof bookmark.detail?.parent_id === "string" ? bookmark.detail.parent_id : "");
  const folder_feed_id = parent_id ? `folder:${parent_id}` : "";

  // Find container nodes bound to pull from this Firefox bookmark folder.
  const bound_node_ids = folder_feed_id
    ? list_containers(database)
        .filter((container) =>
          container.bindings.some(
            (binding) =>
              binding.collector === "bookmarks" &&
              (binding.direction === "pull" || binding.direction === "both") &&
              binding.container_id === folder_feed_id,
          ),
        )
        .map((container) => container.id)
    : [];

  if (existing) {
    db.update(items)
      .set({
        title: bookmark.title,
        snippet: bookmark.snippet ?? "",
        uri: bookmark.uri ?? "",
        detail: JSON.stringify(bookmark.detail ?? {}),
        status: "",
        seen_at: now_iso(),
      })
      .where(eq(items.id, item_id))
      .run();
    if (bound_node_ids.length > 0) add_item_to_contexts(database, item_id, bound_node_ids);
    emit_app_event(database, { source: "source_app", event: "item_changed", collector: "bookmarks", ref_id: item_id });
    return { item_id, filed_to: bound_node_ids, routed: read_auto_on_refresh(database) };
  }

  // New bookmark: file into bound containers if any; otherwise check if any routing rule matches it.
  if (bound_node_ids.length > 0) {
    add_item(database, bound_node_ids, "bookmarks", bookmark);
    return { item_id, filed_to: bound_node_ids, routed: read_auto_on_refresh(database) };
  }

  if (read_auto_on_refresh(database)) {
    // Check whether any enabled routing rule matches this new bookmark before adding it to CODEX.
    const subject: RuleSubject = {
      target_kind: "item",
      id: item_id,
      title: bookmark.title,
      kind: bookmark.kind,
      collector: "bookmarks",
      status: bookmark.status ?? "",
      uri: bookmark.uri ?? "",
      detail: bookmark.detail ?? {},
      parent_ids: ["global"],
      ancestor_ids: [],
      tag_ids: [],
      inherited_tag_ids: [],
      has_children: false,
    };
    const all_tags = list_tags(database);
    const matches_any = list_routing_rules(database).some((rule) => rule.enabled && rule_matches(rule.condition, subject, all_tags));
    if (matches_any) {
      add_item(database, ["global"], "bookmarks", bookmark);
      await run_routing(database, { item_ids: [item_id] });
      return { item_id, filed_to: ["global"], routed: true };
    }
  }

  return { item_id: null, filed_to: [], routed: false };
}

// Returns pending write-back commands for the extension to execute.
export function bookmark_bridge_poll(_database: SqlDatabase): BookmarkBridgeCommand[] {
  touch();
  return Array.from(pending_commands.values()).map((entry) => entry.command);
}

// Completes a pending move command after the extension finishes browser.bookmarks.move.
export function bookmark_bridge_complete(
  _database: SqlDatabase,
  command_id: string,
  result: BookmarkBridgeCommandResult,
): { acknowledged: boolean } {
  touch();
  const entry = pending_commands.get(command_id);
  if (!entry) return { acknowledged: false };
  clearTimeout(entry.timer);
  pending_commands.delete(command_id);
  if (result.bookmark?.source_id) live_bookmarks.set(result.bookmark.source_id, result.bookmark);
  if (result.ok) {
    entry.resolve({ source_id: result.bookmark?.source_id ?? entry.command.bookmark_id, ...(result.bookmark ? { item: result.bookmark } : {}) });
  } else {
    entry.reject(new Error(result.error || "Firefox extension failed to move the bookmark."));
  }
  return { acknowledged: true };
}

// Reports whether the Firefox extension is connected and how many folders/bookmarks/commands are active.
export function bookmark_bridge_status(_database: SqlDatabase): BookmarkBridgeStatus {
  return {
    connected: is_bookmark_bridge_connected(),
    last_seen_at: last_seen_ms > 0 ? new Date(last_seen_ms).toISOString() : null,
    folder_count: live_folders.length,
    bookmark_count: live_bookmarks.size,
    pending_commands: pending_commands.size,
  };
}

// The Firefox bookmarks collector: finds bookmarks by title or address, says which are gone, and offers each bookmark
// folder to follow. It reads a copy of the profile's places.sqlite on the machine its daemon runs on, since Firefox
// keeps the file locked while it runs, so it lives here rather than with the store.

// ── Imports ──────────────────────────────────────────────────────────────────

import {
  bookmark_folder_path,
  bookmark_folders,
  bookmarks_by_guid,
  bookmarks_in_folder,
  firefox_profile,
  read_firefox_bookmarks,
  search_bookmarks,
  type FirefoxBookmark,
  type FirefoxBookmarks,
} from "@x-tech-laboratories/x-app/agent/firefox_bookmarks";
import { define_plugin, type SettingValues } from "@x-tech-laboratories/x-app/plugins";

import type { Feed, FoundItem } from "../../shared/collectors/collector.ts";
import type { ContextPluginApi } from "../../shared/collectors/host.ts";
import { bookmarks_manifest } from "../../shared/collectors/manifests.ts";
import {
  enqueue_bookmark_move,
  is_bookmark_bridge_connected,
  live_bookmark_folders,
  live_bookmarks_in_folder,
  live_resolve_bookmarks,
  live_search_bookmarks,
} from "../../shared/containers/bookmarks_bridge.ts";

// ── Profile ──────────────────────────────────────────────────────────────────

// The profile folder the settings name, or else Firefox's default profile, saying where to set one when none is found.
export async function profile_of(settings: SettingValues): Promise<string> {
  try {
    return await firefox_profile(String(settings.profile ?? ""));
  } catch {
    throw new Error("Firefox's profile was not found; set its folder under Settings → Plugins.");
  }
}

// ── Items ────────────────────────────────────────────────────────────────────

function bookmark_item(bookmarks: FirefoxBookmarks, row: FirefoxBookmark): FoundItem {
  const folder = bookmark_folder_path(bookmarks, row.parent);
  return { source_id: row.guid, kind: "link", title: (row.title ?? "").trim() || row.url || "Untitled bookmark", snippet: folder, uri: row.url ?? "", detail: { folder } };
}

// Bookmarks whose title or address holds every word typed.
export function find_bookmarks(bookmarks: FirefoxBookmarks, query: string): FoundItem[] {
  return search_bookmarks(bookmarks, query).map((row) => bookmark_item(bookmarks, row));
}

// Each bookmark still there, by guid; one deleted is left out.
export function look_up_bookmarks(bookmarks: FirefoxBookmarks, guids: string[]): Record<string, FoundItem> {
  return Object.fromEntries(Object.entries(bookmarks_by_guid(bookmarks, guids)).map(([guid, row]) => [guid, bookmark_item(bookmarks, row)]));
}

// Every folder that is not one of Firefox's roots, as a feed named by its path.
export function bookmark_feeds(bookmarks: FirefoxBookmarks): Feed[] {
  return bookmark_folders(bookmarks).map((folder) => ({ id: `folder:${folder.guid}`, label: folder.path, kind: "Folder" }));
}

// The bookmarks in a folder feed and every folder inside it.
export function bookmarks_in_feed(bookmarks: FirefoxBookmarks, feed_id: string): FoundItem[] {
  const [kind, guid = ""] = feed_id.split(/:(.*)/s);
  let rows: FirefoxBookmark[];
  try {
    if (kind !== "folder") throw new Error("not a folder");
    rows = bookmarks_in_folder(bookmarks, guid);
  } catch {
    throw new Error(`Firefox has no bookmark folder ${feed_id}.`);
  }
  return rows.map((row) => bookmark_item(bookmarks, row));
}

// ── Plugin ───────────────────────────────────────────────────────────────────

export const bookmarks_plugin = define_plugin<ContextPluginApi>({
  ...bookmarks_manifest,
  start: (context) => {
    const bookmarks = async () => read_firefox_bookmarks(await profile_of(context.settings()));
    context.provide("collector", "bookmarks", {
      label: "Firefox bookmarks",
      kinds: ["link"],
      own_words: true,
      search: async (query) => (is_bookmark_bridge_connected() ? live_search_bookmarks(query) : find_bookmarks(await bookmarks(), query)),
      resolve: async (guids) => (is_bookmark_bridge_connected() ? live_resolve_bookmarks(guids) : look_up_bookmarks(await bookmarks(), guids)),
      feeds: {
        list: async () => (is_bookmark_bridge_connected() ? live_bookmark_folders() : bookmark_feeds(await bookmarks())),
        items: async (feed_id) => (is_bookmark_bridge_connected() ? live_bookmarks_in_folder(feed_id) : bookmarks_in_feed(await bookmarks(), feed_id)),
      },
      containers: {
        single_home: true,
        list: async () => (is_bookmark_bridge_connected() ? live_bookmark_folders() : bookmark_feeds(await bookmarks())),
        place: async (source_id, container_id) => enqueue_bookmark_move(source_id, container_id),
      },
    });
  },
});

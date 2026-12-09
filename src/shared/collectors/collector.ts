// What a collector is: a plugin that finds items in another app and says what became of them, so a context only ever
// keeps pointers. The store and the page both read this file, so it imports nothing either would not.

// ── Imports ──────────────────────────────────────────────────────────────────

import type { AppInfo } from "@x-tech-laboratories/x-app/plugins";

import package_json from "../../../package.json" with { type: "json" };

// ── App ──────────────────────────────────────────────────────────────────────

export const app_info: AppInfo = { id: "codex", version: package_json.version };

// The setting holding every plugin's on or off and its own settings, synced like any other.
export const plugins_setting = "plugins";

// ── Items ────────────────────────────────────────────────────────────────────

// What a collector hands back for one item it found or looked up again.
export interface FoundItem {
  // The item's id in its own app, stable for as long as the item exists.
  source_id: string;
  kind: string;
  title: string;
  snippet?: string;
  uri?: string;
  status?: string;
  detail?: Record<string, string>;
}

// A label, relation or tag an item has in its app, such as a Trilium note's #todo or an X-Tasks task's tag.
export interface ItemAttribute {
  // Such as label, relation or tag.
  type: string;
  name: string;
  // A label's value, a relation's target id; empty for none.
  value: string;
}

// One item read whole from its app now: what a collector says of it, its full text and its attributes. Read on demand
// and never kept, by the pointer rule.
export interface ReadItem extends FoundItem {
  content: string;
  attributes: ItemAttribute[];
}

// The fields a collector that takes items typed in by hand asks for, such as a web address and its title.
export interface ManualField {
  key: string;
  label: string;
  placeholder?: string;
  is_required?: boolean;
}

// A group in a collector's app a context can follow, such as an X-Tasks tag or a task with its subtasks.
export interface Feed {
  // Stable in its app, such as "tag:<id>".
  id: string;
  label: string;
  // What sort of group it is, such as "Tag" or "Task with subtasks".
  kind: string;
  // The larger group it belongs to in its app, such as an X-Tasks filter group, from which contexts are made together.
  group?: FeedGroup;
}

// A set of feeds an app keeps together, such as an X-Tasks filter group and its tags.
export interface FeedGroup {
  id: string;
  label: string;
}

// An external app container (folder, tag, group) that a CODEX container node can bind to.
export interface ExternalContainer {
  id: string;
  label: string;
  kind: string;
}

// Optional write-back placement capability for a collector's external containers.
export interface CollectorContainers {
  // True when an item can live in only one container in this app (such as filesystem folders or bookmarks).
  single_home: boolean;
  // Containers available to bind to a container node; falls back to feeds.list when omitted.
  list?: () => Promise<ExternalContainer[]>;
  // Places or moves an item into a target container; returns updated source_id/item if moving changes its id.
  place: (source_id: string, container_id: string) => Promise<{ source_id?: string; item?: FoundItem } | void>;
}

// ── Collectors ───────────────────────────────────────────────────────────────

export interface Collector {
  label: string;
  // The kinds of item it brings, such as ["task"].
  kinds: string[];
  // Finds items by the text typed, best first; left out by a collector that only takes items pushed to it.
  search?: (query: string) => Promise<FoundItem[]>;
  // What each id is now, by source id; an id missing from the answer is gone from its app.
  resolve?: (source_ids: string[]) => Promise<Record<string, FoundItem>>;
  // One item's whole current content and attributes, read from its app on demand and never kept; null when it is gone.
  read?: (source_id: string) => Promise<ReadItem | null>;
  // The fields of an item typed in by hand, and the item they make.
  manual?: { fields: ManualField[]; make: (values: Record<string, string>) => FoundItem };
  // What a person does to send items here from elsewhere, such as installing a mail add-on.
  pushed_from?: string;
  // The groups a context can follow, and the items each holds now.
  feeds?: { list: () => Promise<Feed[]>; items: (feed_id: string) => Promise<FoundItem[]> };
  // Optional external container write-back capability for cross-app routing.
  containers?: CollectorContainers;
  // Each item's text as plain words, by source id, for the local search index alone; an id left out has none it can
  // give cheaply, such as a picture. Only read, never written back, and never kept in the store.
  content?: (source_ids: string[]) => Promise<Record<string, string>>;
  // Marked for hosted engines and trust on its own rather than with its plugin, as each app the item calls read is.
  marked_alone?: boolean;
  // How its app works, in a few plain lines, for the assistant's specialist for it; fenced as outside data unless own_words.
  guidance?: string;
  // True when the guidance is the plugin author's own words, as for CODEX's bundled collectors.
  own_words?: boolean;
}

// A collector as the page and other programs see it.
export interface CollectorSummary {
  id: string;
  plugin_id: string;
  label: string;
  kinds: string[];
  can_search: boolean;
  can_refresh: boolean;
  can_follow: boolean;
  can_place: boolean;
  single_home: boolean;
  manual_fields: ManualField[];
  pushed_from: string;
}

// The one id every device gives the same item from the same collector.
export function item_id_of(collector: string, source_id: string): string {
  return `${collector}:${source_id}`;
}

// What a membership's via holds for a feed, such as "x-tasks:tag:<id>".
export function feed_key(collector: string, feed_id: string): string {
  return `${collector}:${feed_id}`;
}

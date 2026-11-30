// The shapes of the items a connection brings through the standard item calls, as the store keeps them and the page
// sees them. The page imports only these types and names.

// ── Names ────────────────────────────────────────────────────────────────────

// The bundled plugin whose collectors read the connections that answer the item calls, one collector per connection.
export const item_sources_plugin_id = "codex.items";

// The setting that held the apps read over REST before they became connections; read once as connections and emptied
// the first time the connections are written.
export const item_sources_setting = "item_sources";

export interface SourceKind {
  kind: string;
  label: string;
  // Whether items of this kind have text beyond their snippet, read with get_item_texts.
  has_text?: boolean;
}

// What a connection that answers the item calls brings, as the page sees it.
export interface ConnectionItems {
  // What list_item_kinds answered when its tools were last listed.
  kinds: SourceKind[];
  // The collector reading it, such as "app.x-tasks", whose items' ids start with it.
  collector: string;
  // Where its items' marks are kept in the source_marks setting.
  mark_key: string;
}

// The collector that reads one connection.
export function collector_of_source(source_id: string): string {
  return `app.${source_id}`;
}

// The key its items' marks are kept under.
export function source_mark_key(source_id: string): string {
  return `${item_sources_plugin_id}/${collector_of_source(source_id)}`;
}

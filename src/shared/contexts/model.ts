// The shapes the tree of nodes and its items hand the page and other programs. The page imports only these types.

// ── Contexts ─────────────────────────────────────────────────────────────────

// Global, the root of the tree of nodes: it always exists, every other node sits beneath it, and guidance directly under
// it reaches every conversation.
export const global_context_id = "global";

// The entry type contexts were kept as before they became notes in the tree; an entry a device not yet updated syncs in
// under it becomes a note.
export const old_context_type = "context";

// The node an id names, where null, empty or left out means Global, as calls made before Global existed sent for "none".
export function context_or_global(id: string | null | undefined): string {
  return id || global_context_id;
}

// The nodes with Global first, as pickers list them.
export function global_first<Context extends { id: string }>(contexts: Context[]): Context[] {
  return [...contexts.filter((context) => context.id === global_context_id), ...contexts.filter((context) => context.id !== global_context_id)];
}

// The scope an id names for calls that cover everything in Global: null for Global, the id for any other node.
export function scope_of(id: string | null | undefined): string | null {
  return !id || id === global_context_id ? null : id;
}

// A node of the tree as the tree lists it: its home parent and place, its type, the parents it is cloned under, and how
// many items are filed under it. The calls keep the word context from before contexts became nodes.
export interface ContextSummary {
  id: string;
  parent_id: string | null;
  name: string;
  // The node's entry type, such as note, guidance or job.
  type: string;
  // "accepted" or "proposed"; rejected ones are not in the tree.
  status: string;
  position: number;
  is_archived: boolean;
  item_count: number;
  // The parents it is cloned under besides its home, by id.
  also_under: string[];
}

// One of a node's parents: its home, which its path follows, or one it is cloned under.
export interface NodeParent {
  id: string;
  name: string;
  is_home: boolean;
}

// One node whole, as its page shows it: what it says, where it sits, and what is filed under it.
export interface ContextDetail extends ContextSummary {
  body: string;
  made_by: string;
  changed_at: string;
  parents: NodeParent[];
  created_at: string;
  items: ContextItem[];
  feeds: FollowedFeed[];
  view: ContextView;
  card_places: CardPlace[];
  // The group in another app its children were made from, such as an X-Tasks filter group; null for none.
  seeded_from: SeededFrom | null;
  // Collector snapshot when this node represents or is linked to an external item; null for native nodes.
  external: Item | null;
  // Background web research settings for this node; null when research has never been configured on it.
  research: NodeResearch | null;
}

export interface NodeResearch {
  enabled: boolean;
  query: string;
  researched_at: string;
}

export interface SeededFrom {
  collector: string;
  group_id: string;
  label: string;
}

// A list grouped by kind, a card per item, a card per kind holding its items, or the graph of the node.
export type ContextView = "list" | "cards" | "grouped" | "graph";

// Where an item's card sits in the node's grid, in cells: column, row, width and height.
export interface CardPlace {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

// A feed a node follows.
export interface FollowedFeed {
  collector: string;
  feed_id: string;
  label: string;
  added_at: string;
  direction: BindingDirection;
}

// ── Bindings ─────────────────────────────────────────────────────────────────

// Which way a binding carries items: pull brings the group's items in, push places the node's items in the container.
export const binding_directions = ["pull", "push", "both"] as const;
export type BindingDirection = (typeof binding_directions)[number];

// How a binding's last sync went; empty before its first.
export const binding_statuses = ["ok", "partial", "failed"] as const;
export type BindingStatus = (typeof binding_statuses)[number] | "";

// What one binding's sync did.
export interface BindingReport {
  joined: number;
  left: number;
  placed: number;
  problems: string[];
}

// A node bound to a group or container in another app, with how its last sync went.
export interface Binding {
  // The node, collector and external id joined, as binding_id makes it.
  id: string;
  node_id: string;
  node_name: string;
  node_type: string;
  collector: string;
  // The group's or container's id in the collector's app, such as "tag:<id>", "folder:<guid>" or a path.
  external_id: string;
  label: string;
  direction: BindingDirection;
  added_at: string;
  last_sync_at: string;
  last_status: BindingStatus;
  last_error: string;
  last_report: BindingReport;
  // How many items it brought that are still filed under the node.
  items: number;
}

// Something in a collector's app a node can bind to, and which ways.
export interface BindingTarget {
  id: string;
  label: string;
  kind: string;
  group?: { id: string; label: string };
  can_pull: boolean;
  can_push: boolean;
}

// What update_bindings changes; keep_items keeps what a binding brought when it stops pulling or moves.
export interface BindingPatch {
  label?: string;
  direction?: BindingDirection;
  node_id?: string;
  keep_items?: boolean;
}

const binding_separator = "|";

// A binding's id: its node, collector and external id, which together are unique.
export function binding_id(node_id: string, collector: string, external_id: string): string {
  return [node_id, collector, external_id].join(binding_separator);
}

// The node, collector and external id a binding's id names.
export function parse_binding_id(id: string): { node_id: string; collector: string; external_id: string } {
  const first = id.indexOf(binding_separator);
  const second = first < 0 ? -1 : id.indexOf(binding_separator, first + 1);
  if (first <= 0 || second <= first + 1 || second === id.length - 1) throw new Error(`"${id}" is not a binding id; take one from list_bindings.`);
  return { node_id: id.slice(0, first), collector: id.slice(first + 1, second), external_id: id.slice(second + 1) };
}

export function pulls(direction: BindingDirection): boolean {
  return direction === "pull" || direction === "both";
}

export function pushes(direction: BindingDirection): boolean {
  return direction === "push" || direction === "both";
}

export function as_direction(value: string): BindingDirection {
  return (binding_directions as readonly string[]).includes(value) ? (value as BindingDirection) : "pull";
}

// ── Items ────────────────────────────────────────────────────────────────────

export interface Item {
  id: string;
  collector: string;
  source_id: string;
  kind: string;
  title: string;
  snippet: string;
  uri: string;
  status: string;
  detail: Record<string, string>;
  seen_at: string;
  created_at: string;
}

// An item as one node holds it, with the few words on what it is to that node and what the checks found of it.
export interface ContextItem extends Item {
  note: string;
  added_at: string;
  // The other nodes it is filed under too, by id and name.
  also_in: { id: string; name: string }[];
  // The feed that brought it here, by its label; empty for one filed by hand.
  via_label: string;
  // Whether CODEX keeps a pointer to it; one filed by its id alone shows that id and stays not checked.
  is_kept: boolean;
  // Whether the item was found when last checked: null until it is checked.
  found: boolean | null;
  // What of the item the node's body repeats, as the restatement check last found it; empty when nothing.
  restates: string;
}

// An item found anywhere in the app, with every node it is filed under.
export interface KeptItem extends Item {
  contexts: { id: string; name: string }[];
}

// An item together with every context node it is filed under and per-node notes, for the unified views.
export interface FiledItemEntry extends Item {
  node_ids: string[];
  notes_by_node: Record<string, string>;
  added_at: string;
}

// An item its app no longer has, or a deleted conversation's item, with the nodes still filing it.
export interface MissingItem {
  id: string;
  collector: string;
  kind: string;
  title: string;
  is_conversation: boolean;
  // When a refresh last looked for it.
  seen_at: string;
  contexts: { id: string; name: string }[];
}

// What a refresh did.
export interface RefreshReport {
  checked: number;
  updated: number;
  missing: number;
  // Items followed feeds brought in and took out.
  joined: number;
  left: number;
  // One line per collector that could not answer, such as "Trilium: Set the Trilium server's address".
  problems: string[];
}

// ── Unfiled tray & tree shape ────────────────────────────────────────────────

export interface UnfiledItem {
  id: string;
  title: string;
  collector: string;
  kind: string;
  status: string;
  note: string;
  added_at: string;
}

export interface UnfiledEntry {
  id: string;
  title: string;
  type: string;
  line: string;
  added_at: string;
}

export interface UnfiledTray {
  items: UnfiledItem[];
  entries: UnfiledEntry[];
}

export type TreeShapeKind = "too_many_children" | "redundant_clone" | "empty_branch";

export interface TreeShapeLimits {
  max_children?: number;
  max_items?: number;
}

export interface TreeShapeIssue {
  kind: TreeShapeKind;
  node_id: string;
  node_name: string;
  node_type: string;
  path: string[];
  detail: string;
  children?: number;
  items?: number;
  clone_parent_id?: string;
  clone_parent_name?: string;
  home_parent_id?: string;
  home_parent_name?: string;
}

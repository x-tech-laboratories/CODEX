// The shapes the entries hand the page and other programs: what CODEX itself knows or does, as short typed entries
// linked to each other and referencing the items they are about. The page imports only these types and constants.

// ── Kinds ────────────────────────────────────────────────────────────────────

export const entry_statuses = ["proposed", "accepted", "rejected"] as const;
export type EntryStatus = (typeof entry_statuses)[number];

// Who made an entry or link: the user, a rule on an exact key, an engine under the action policy, or a program through
// a token or MCP.
export const entry_makers = ["user", "rule", "engine", "program"] as const;
export type EntryMaker = (typeof entry_makers)[number];

// The link types an entry may hold; part_of only on a link kept from before the tree, which made it a parent row.
export const entry_link_types = ["about", "related_to", "part_of", "depends_on", "same_as"] as const;
// The types a new link may take.
export const linkable_entry_link_types = ["about", "related_to", "depends_on", "same_as"] as const;
export type EntryLinkType = (typeof entry_link_types)[number];

// Links that read the same either way round.
export const symmetric_entry_link_types: ReadonlySet<EntryLinkType> = new Set(["related_to", "same_as"]);

// The type of an entry saying what a group of items is for, with no attributes beyond the common ones.
export const note_type = "note";

// The type of an entry representing an external item from another app (carrying attributes.external).
export const item_type = "item";

// Pointer to an external item's source app and identity, stored in node attributes.
export interface ExternalRef {
  collector: string;
  source_id: string;
  kind: string;
  uri?: string;
}

// The types renamed since a release, by their old name, so an entry, a call or a level that still names one reaches
// the type it became, such as one synced in from a device not yet updated.
export const renamed_entry_types: Readonly<Record<string, string>> = { memory: note_type };

// A type's name as it is now: the name it became when it was renamed, or the name given.
export function current_type_name(name: string): string {
  return Object.hasOwn(renamed_entry_types, name) ? renamed_entry_types[name]! : name;
}

// The built-in attribute groups: the types whose own attributes a node keeps under the type's name, such as
// {entity: {kind, other_names}}, so one node may carry several.
export const attribute_groups: readonly string[] = ["entity", "guidance", "job", "blueprint", "field"];

// The type of a custom field's definition, and the kinds of value a custom field holds.
export const field_type = "field";
export const field_kinds = ["text", "number", "date", "choice", "yes_no", "node"] as const;
export type FieldKind = (typeof field_kinds)[number];

// A custom field as a node defines it: the key its values are kept under, its kind, its choices and whether tables
// show it as a column.
export interface FieldDefinition {
  id: string;
  label: string;
  key: string;
  kind: FieldKind;
  choices: string[];
  column: boolean;
}

// The key a field is kept under, made from its name.
export function field_key(label: string): string {
  return label.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").replace(/^(\d)/, "f_$1").slice(0, 60) || "field";
}

// A node's attributes of one group, such as an entity's kind and other names; none when it carries no such group.
export function group_of(attributes: Record<string, unknown>, name: string): Record<string, unknown> {
  const group = attributes[name];
  return group && typeof group === "object" && !Array.isArray(group) ? (group as Record<string, unknown>) : {};
}

// ── Caps ─────────────────────────────────────────────────────────────────────

// The most characters an entry's body holds, so it says what items are for and never grows into a copy of them.
export const longest_entry_body = 2000;

export const longest_entry_title = 200;

// The most characters of the few words saying what a referenced item is to its entry.
export const longest_reference_note = 200;

// ── Calls ────────────────────────────────────────────────────────────────────

// The calls that change entries, each with a level per entry type under the action policy.
export const entry_write_calls = [
  "add_entry",
  "change_entry",
  "retire_entry",
  "restore_entry",
  "remove_entry",
  "link_entries",
  "unlink_entries",
  "add_entry_reference",
  "remove_entry_reference",
] as const;
export type EntryWriteCall = (typeof entry_write_calls)[number];


// ── Entries ──────────────────────────────────────────────────────────────────

export interface EntryEvidence {
  // The item or message it came from, as "item:<id>" or "message:<id>"; empty for none.
  ref: string;
  excerpt: string;
}

export interface Entry {
  id: string;
  type: string;
  title: string;
  // Short Markdown, at most longest_entry_body characters.
  body: string;
  // The type's own attributes, as the type registered their shape.
  attributes: Record<string, unknown>;
  status: EntryStatus;
  made_by: EntryMaker;
  rule: string;
  engine: string;
  model: string;
  evidence: EntryEvidence;
  // The sources whose content it carries, by collector id, so hosted engines are screened from it.
  sources: string[];
  created_at: string;
  changed_at: string;
  // When the user accepted or rejected it; empty for one made accepted or still waiting.
  decided_at: string;
  // When it was retired, kept but no longer in use; empty while in use.
  retired_at: string;
  // One CODEX made with a fixed id, such as the user's own entity, which cannot be removed or rejected.
  is_fixed: boolean;
}

export interface EntryLink {
  id: string;
  from: string;
  to: string;
  type: EntryLinkType;
  label: string;
  status: EntryStatus;
  made_by: EntryMaker;
  rule: string;
  engine: string;
  model: string;
  evidence: EntryEvidence;
  sources: string[];
  // When it was true, as ISO timestamps; empty from for always, empty until for still true. A link that stops being
  // true is closed by setting until, never deleted.
  valid_from: string;
  valid_until: string;
  recorded_at: string;
  decided_at: string;
}

// The other end of a link as an entry's links show it.
export interface EntryEnd {
  id: string;
  type: string;
  title: string;
  status: EntryStatus;
  sources: string[];
}

export interface EntryLinkSeen extends EntryLink {
  direction: "out" | "in" | "both";
  other: EntryEnd;
}

export interface EntryReference {
  id: string;
  entry_id: string;
  // An item's id in CODEX, such as "x-tasks:<id>"; the item need not be kept.
  item_id: string;
  // A few words on what the item is to the entry.
  note: string;
  // Whether the item was found when it was last checked: null until it is checked.
  found: boolean | null;
  checked_at: string;
  // What of the item the entry's body repeats, such as its state or a date its app holds; empty when nothing.
  restates: string;
  created_at: string;
}

export interface EntryDetail {
  entry: Entry;
  links: EntryLinkSeen[];
  references: EntryReference[];
}

export interface EntryFilter {
  type?: string;
  status?: EntryStatus;
  // Retired entries too.
  include_retired?: boolean;
  // Only the nodes directly under this node in the tree, its home children and clones alike.
  context_id?: string;
  // With context_id, every node beneath it, at any depth.
  include_beneath?: boolean;
}

// What change_entry changes: only what is given; attributes key by key, a key given as null removed.
export interface EntryChanges {
  title?: string;
  body?: string;
  attributes?: Record<string, unknown>;
}

export interface ProposedEntryLink extends EntryLink {
  from_entry: EntryEnd;
  to_entry: EntryEnd;
}

export interface EntryProposals {
  entries: Entry[];
  links: ProposedEntryLink[];
  // How many more wait after this page, entries then links; 0 when nothing was left out.
  left: number;
}

// What deciding several proposals did.
export interface EntryDecisionReport {
  accepted: number;
  rejected: number;
  // Ids that were not waiting, or not found.
  skipped: string[];
}

// How the user decided the proposals of one maker, the signal later work learns from.
export interface EntryDecisionCount {
  made_by: EntryMaker;
  rule: string;
  engine: string;
  model: string;
  accepted: number;
  rejected: number;
}

// A registered type as other programs read it: its name, what it is for, and its attributes as JSON Schema.
export interface EntryTypeInfo {
  name: string;
  description: string;
  attributes: Record<string, unknown>;
}

// Where an engine or a program says an entry or link came from.
export interface EntryEvidenceInput {
  item_id?: string;
  message_id?: string;
  excerpt?: string;
}

// The engine and model that made a change under the action policy, and the sources its run had read.
export interface EntryMakerInput {
  engine: string;
  model: string;
  sources: string[];
}

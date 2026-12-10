// Writing the entries as each caller may: the user at the page decides at once, an engine's change under the action
// policy is applied as the engine's, and a program through a token or MCP only proposes. A rejected proposal stays as
// a rejected row, so the same is never proposed again.

// ── Imports ──────────────────────────────────────────────────────────────────

import { and, eq, inArray, notInArray, or } from "@x-tech-laboratories/x-app/drizzle";
import type { SqlDatabase } from "@x-tech-laboratories/x-app/sql";

import { current_caller } from "../caller.ts";
import { drizzle_of, new_id } from "../feature.ts";
import { emit_app_event } from "../events.ts";
import { attribute_groups, current_type_name, group_of, item_type, longest_entry_title, note_type, symmetric_entry_link_types, type EntryChanges, type EntryDecisionReport, type EntryEvidenceInput, type EntryLinkType, type EntryMaker, type EntryMakerInput, type EntryStatus } from "./model.ts";
import {
  attributes_json,
  field_definitions,
  attributes_of,
  parse_attributes,
  checked_body,
  checked_link_type,
  checked_moment,
  checked_note,
  checked_title,
  entry_row,
  is_open,
  link_row,
  links_touching,
  now,
  parse_sources,
  filed_id,
  filed_row,
  resolve_evidence,
  sources_json,
  title_key,
  type EntryLinkRow,
  type EntryRow,
  item_places,
} from "./records.ts";
import { global_context_id } from "../contexts/model.ts";
import { context_feeds, items } from "../contexts/schema.ts";
import { conversation_collector } from "../conversations/model.ts";
import { add_clone, home_of, parents_of, remove_parent_row, remove_rows_of, removed_with, set_home } from "./parents.ts";
import { entries, entry_decisions, entry_links, entry_parents } from "./schema.ts";
import { checked_attributes, entry_type, entry_types, folded_attributes, identity_of, type_from_attributes, with_own_group, type EntryType, type NodeDraft } from "./types.ts";
import { entity_type } from "../graph/model.ts";

// ── Who decides ──────────────────────────────────────────────────────────────

// What the caller in hand makes: the user's own, accepted; an engine's applied change, accepted as the engine's; or a
// program's proposal.
function made_now(maker: EntryMakerInput | undefined): { status: EntryStatus; made_by: EntryMaker; engine: string; model: string; sources: string[] } {
  const caller = current_caller();
  if (caller === "program") return { status: "proposed", made_by: "program", engine: "", model: "", sources: [] };
  if (caller === "engine") return { status: "accepted", made_by: "engine", engine: String(maker?.engine ?? ""), model: String(maker?.model ?? ""), sources: Array.isArray(maker?.sources) ? maker.sources.map(String) : [] };
  return { status: "accepted", made_by: "user", engine: "", model: "", sources: [] };
}

// A program only proposes, so it may change only what it proposed while that still waits.
export function guard_program(row: { status: string; made_by: string }, what: string): void {
  if (current_caller() === "program" && !(row.status === "proposed" && row.made_by === "program")) {
    throw new Error(`A program only proposes: it may change ${what} it proposed while that waits for the user, and the user decides the rest.`);
  }
}

export function guard_not_rejected(row: { status: string }, what: string): void {
  if (row.status === "rejected") throw new Error(`That ${what} was rejected; the user keeps it only so it is not proposed again.`);
}

// Enforces entry write rules (not rejected, program only touches its own proposals) on any node mutation.
export function guard_node_write(database: SqlDatabase, id: string): EntryRow {
  const row = entry_row(database, id);
  guard_not_rejected(row, "entry");
  guard_program(row, "an entry");
  return row;
}

// The sources an engine's run had read, added to what the entry already carries.
export function with_maker_sources(row: Pick<EntryRow, "sources">, maker: EntryMakerInput | undefined): string {
  return current_caller() === "engine" && Array.isArray(maker?.sources) ? sources_json(parse_sources(row.sources), maker.sources.map(String)) : row.sources;
}

// ── Entries ──────────────────────────────────────────────────────────────────

// The entries of a type that are the same thing as the one given, of any status: those of its group sharing a name with
// it, which without a type's own identity is the same title (scoped to siblings under the same home parent for notes).
function same_entries(database: SqlDatabase, type: EntryType, entry: { title: string; attributes: Record<string, unknown> }, parent_id: string | null = null): EntryRow[] {
  const given = identity_of(type, entry);
  const names = new Set(given.names);
  const target_parent = type.name === note_type && !type.identity ? (parent_id ?? global_context_id) : null;
  return drizzle_of(database)
    .select()
    .from(entries)
    .where(eq(entries.type, type.name))
    .all()
    .filter((row) => {
      if (target_parent !== null && home_of(database, row.id) !== target_parent) return false;
      const other = identity_of(type, { title: row.title, attributes: parse_attributes(row.attributes) });
      return other.group === given.group && other.names.some((name) => names.has(name));
    });
}

// Another entry in use of the type and group under this title, which a change may not give a second.
function title_taken(database: SqlDatabase, type: EntryType, title: string, attributes: Record<string, unknown>, id: string): EntryRow | undefined {
  const group = identity_of(type, { title, attributes }).group;
  const target_parent = type.name === note_type && !type.identity ? home_of(database, id) : null;
  return drizzle_of(database)
    .select()
    .from(entries)
    .where(eq(entries.type, type.name))
    .all()
    .find(
      (row) =>
        row.id !== id &&
        row.status === "accepted" &&
        row.retired_at === "" &&
        (target_parent === null || home_of(database, row.id) === target_parent) &&
        title_key(row.title) === title_key(title) &&
        identity_of(type, { title: row.title, attributes: parse_attributes(row.attributes) }).group === group,
    );
}

export interface NewEntry {
  id?: string;
  type: string;
  title: string;
  body: string;
  attributes: Record<string, unknown>;
  status: EntryStatus;
  made_by: EntryMaker;
  rule?: string;
  engine?: string;
  model?: string;
  evidence_ref?: string;
  evidence_excerpt?: string;
  sources?: string[];
  is_fixed?: boolean;
  // When it was made; now unless given, such as for a row carried over from an older table.
  created_at?: string;
}

// Writes an entry's attributes as the object given, into its map column, which sync merges key by key so two devices
// changing different attributes both keep theirs. Gives back whether any attribute changed.
function write_attributes(database: SqlDatabase, entry_id: string, next: Record<string, unknown>): boolean {
  const current = attributes_of(database, [entry_id]).get(entry_id) ?? {};
  const json = attributes_json(next);
  if (attributes_json(current) === json) return false;
  drizzle_of(database).update(entries).set({ attributes: json }).where(eq(entries.id, entry_id)).run();
  return true;
}

// Sets the attributes given key by key, a key given as null removed, and checks what results whole against the type;
// the entry's own row is left as it is, for its feature to stamp when it counts as a change. Gives back whether any
// attribute changed.
export function set_entry_attributes(database: SqlDatabase, id: string, changes: Record<string, unknown>): boolean {
  const row = entry_row(database, id);
  const merged: Record<string, unknown> = { ...attributes_of(database, [row.id]).get(row.id) };
  for (const [key, value] of Object.entries(changes)) {
    if (value === null) delete merged[key];
    else merged[key] = value;
  }
  return write_attributes(database, row.id, checked_attributes(entry_type(row.type), merged));
}

// Deletes an entry's row, its attributes with it, its links, what is filed under it, its feeds and its rows in the
// tree, whatever its type.
export function delete_entry_rows(database: SqlDatabase, id: string): void {
  const db = drizzle_of(database);
  db.delete(entry_links).where(or(eq(entry_links.from_id, id), eq(entry_links.to_id, id))).run();
  db.delete(context_feeds).where(eq(context_feeds.context_id, id)).run();
  remove_rows_of(database, [id]);
  db.delete(entries).where(eq(entries.id, id)).run();
}

// Told, after nodes are removed, which items they left filed under no node at all, such as CODEX's own conversations,
// which go with the last node holding them.
type ItemsLeft = (database: SqlDatabase, item_ids: string[]) => void;

const items_left_listeners: ItemsLeft[] = [];

export function when_items_left(listener: ItemsLeft): void {
  if (!items_left_listeners.includes(listener)) items_left_listeners.push(listener);
}

// Removes a node and those whose home is beneath it, with what is filed under them; one that also sits under a
// parent outside, or one CODEX keeps under a fixed id, stays, its home moved there or to Global. Gives back the ids
// removed.
export function remove_node(database: SqlDatabase, id: string): string[] {
  const filed_items = item_places(database);
  const db = drizzle_of(database);
  const fixed = new Set(db.select({ id: entries.id }).from(entries).where(eq(entries.is_fixed, 1)).all().map((row) => row.id));
  const { gone, rehomed } = removed_with(database, id, (each) => fixed.has(each));
  for (const [child, parent] of rehomed) set_home(database, child, parent);
  const held = gone.length > 0 ? db.select({ item_id: filed_items.item_id }).from(filed_items).where(inArray(filed_items.node_id, gone)).all().map((row) => row.item_id) : [];
  const removed_hooks = new Map(entry_types().flatMap((type) => (type.removed ? [[type.name, type.removed] as const] : [])));
  const types_of = gone.length > 0 && removed_hooks.size > 0 ? new Map(db.select({ id: entries.id, type: entries.type }).from(entries).where(inArray(entries.id, gone)).all().map((row) => [row.id, row.type])) : new Map<string, string>();
  for (const each of gone) {
    removed_hooks.get(types_of.get(each) ?? "")?.(database, each);
    delete_entry_rows(database, each);
  }
  const still = new Set(held.length > 0 ? db.select({ item_id: filed_items.item_id }).from(filed_items).where(inArray(filed_items.item_id, held)).all().map((row) => row.item_id) : []);
  const left = [...new Set(held)].filter((item_id) => !still.has(item_id));
  if (left.length > 0) for (const listener of items_left_listeners) listener(database, left);
  return gone;
}

export function insert_entry(database: SqlDatabase, entry: NewEntry): string {
  const id = entry.id ?? new_id();
  const at = entry.created_at ?? now();
  drizzle_of(database)
    .insert(entries)
    .values({
      id,
      type: entry.type,
      title: entry.title,
      body: entry.body,
      attributes: attributes_json(entry.attributes),
      status: entry.status,
      made_by: entry.made_by,
      rule: entry.rule ?? "",
      engine: entry.engine ?? "",
      model: entry.model ?? "",
      evidence_ref: entry.evidence_ref ?? "",
      evidence_excerpt: entry.evidence_excerpt ?? "",
      sources: sources_json(entry.sources ?? []),
      created_at: at,
      changed_at: at,
      is_fixed: entry.is_fixed ? 1 : 0,
    })
    .run();
  return id;
}

// An entry CODEX itself keeps under a fixed id every device gives alike, such as the user's own entity: made once,
// accepted, and never removed or rejected. One already there is left as it is.
export function ensure_fixed_entry(database: SqlDatabase, entry: { id: string; type: string; title: string; body?: string; attributes?: Record<string, unknown> }): void {
  if (drizzle_of(database).select({ id: entries.id }).from(entries).where(eq(entries.id, entry.id)).get()) return;
  const type = entry_type(entry.type);
  insert_entry(database, {
    id: entry.id,
    type: type.name,
    title: checked_title(entry.title),
    body: checked_body(entry.body),
    attributes: checked_attributes(type, entry.attributes),
    status: "accepted",
    made_by: "rule",
    rule: "fixed",
    is_fixed: true,
  });
}

// The user's own entry, accepted at once, and one proposed or once rejected of that type and title is accepted instead;
// an engine's is applied as its own; a program's is proposed, one already waiting given back and one the user rejected
// refused. For a type with an identity of its own, such as an entity, one in use already known by a name it goes by is
// given back to an engine or a program instead of a second.
export function add_entry(database: SqlDatabase, type: string, title: string, body = "", attributes: Record<string, unknown> = {}, evidence: EntryEvidenceInput | null = null, parent_id: string | null = null, maker?: EntryMakerInput): string {
  const given_type = entry_type(type);
  const given_attributes = with_own_group(given_type.name, attributes && typeof attributes === "object" && !Array.isArray(attributes) ? attributes : {});
  // Its attributes decide what it is, so a note given an entity's group is an entity.
  const kind = entry_type(type_from_attributes(given_type.name, given_attributes));
  const parent = parent_id ? entry_row(database, parent_id).id : null;
  const placed = (id: string): string => {
    if (parent) set_home(database, id, parent);
    else if (!drizzle_of(database).select({ id: entry_parents.child_id }).from(entry_parents).where(eq(entry_parents.child_id, id)).get()) set_home(database, id, global_context_id);
    return id;
  };
  const checked = prepared(database, kind, { title: checked_title(title), body: checked_body(body), attributes: checked_attributes(kind, given_attributes) }, null);
  check_custom(database, checked.attributes);
  const same = same_entries(database, kind, checked, parent);
  const in_use = same.find((row) => row.status === "accepted" && row.retired_at === "");
  const made = made_now(maker);
  if (in_use && kind.identity && made.made_by !== "user") return in_use.id;
  if (in_use) throw new Error(`There is already a ${kind.name} entry titled “${in_use.title}” (${in_use.id}); change that one instead.`);
  const proposed = same.find((row) => row.status === "proposed");
  const rejected = same.find((row) => row.status === "rejected");
  if (made.made_by === "user" && (proposed ?? rejected)) {
    const earlier = (proposed ?? rejected)!;
    record_decision(database, "entry", earlier, "accepted");
    const at = now();
    drizzle_of(database)
      .update(entries)
      .set({ status: "accepted", decided_at: at, changed_at: at, title: checked.title, body: checked.body })
      .where(eq(entries.id, earlier.id))
      .run();
    write_attributes(database, earlier.id, checked.attributes);
    return placed(earlier.id);
  }
  if (rejected) throw new Error(`The user rejected the ${kind.name} entry “${rejected.title}” before, so it is not made again.`);
  if (proposed) return proposed.id;
  const weighed = resolve_evidence(database, evidence);
  const created_id = placed(insert_entry(database, { type: kind.name, ...checked, ...made, evidence_ref: weighed.ref, evidence_excerpt: weighed.excerpt, sources: [...made.sources, ...weighed.sources] }));
  emit_app_event(database, { source: "codex", event: "entry_added", entry_type: kind.name, node_id: parent_id ?? global_context_id, ref_id: created_id });
  return created_id;
}

// Each custom field a node carries, checked against the field node defining it: a value of its kind, a choice among
// its choices, a node that exists; an empty text leaves it unfilled.
function check_custom(database: SqlDatabase, attributes: Record<string, unknown>): void {
  const custom = attributes.custom;
  if (!custom || typeof custom !== "object") return;
  const fields = field_definitions(database);
  for (const [key, value] of Object.entries(custom as Record<string, unknown>)) {
    const field = fields.get(key);
    if (!field) throw new Error(`There is no custom field ${JSON.stringify(key)}; list_entries with type field lists them, and add_entry with type field makes one.`);
    if (value === "") continue;
    const fits =
      field.kind === "number" ? typeof value === "number" && Number.isFinite(value)
      : field.kind === "yes_no" ? typeof value === "boolean"
      : field.kind === "date" ? typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)
      : field.kind === "choice" ? typeof value === "string" && field.choices.includes(value)
      : field.kind === "node" ? typeof value === "string" && drizzle_of(database).select({ id: entries.id }).from(entries).where(eq(entries.id, value)).get() !== undefined
      : typeof value === "string";
    if (!fits) throw new Error(`The custom field “${field.label}” takes ${field.kind === "choice" ? `one of ${field.choices.join(", ")}` : field.kind === "yes_no" ? "true or false" : field.kind === "date" ? "a date such as 2026-12-10" : field.kind === "node" ? "a node's id" : `a ${field.kind}`}.`);
  }
}

// The node as its type shapes it before writing, its body kept within bounds.
function prepared(database: SqlDatabase, type: EntryType, draft: NodeDraft, before: { id: string } | null): NodeDraft {
  if (!type.prepare) return draft;
  const shaped = type.prepare(database, draft, before);
  return { title: checked_title(shaped.title), body: checked_body(shaped.body), attributes: checked_attributes(type, shaped.attributes) };
}

// Attribute names a model may reach for to move a node, which only the tree's calls do.
const place_keys: ReadonlySet<string> = new Set(["parent_id", "parent", "parents", "parent_ids", "home", "position", "under"]);

export function change_entry(database: SqlDatabase, id: string, changes: EntryChanges, maker?: EntryMakerInput): void {
  const row = entry_row(database, id);
  guard_not_rejected(row, "entry");
  guard_program(row, "an entry");
  const given = changes && typeof changes === "object" ? changes : {};
  const set: Partial<typeof entries.$inferInsert> = {};
  if (given.title !== undefined) set.title = checked_title(given.title);
  if (given.body !== undefined) set.body = checked_body(given.body);
  // Attributes are set key by key, a key given as null removed, and what results is checked whole against the type.
  let attributes: Record<string, unknown> | null = null;
  if (given.attributes !== undefined && given.attributes !== null) {
    if (typeof given.attributes !== "object" || Array.isArray(given.attributes)) throw new Error("Give the attributes as an object of the keys that change.");
    const place = Object.keys(given.attributes).find((key) => place_keys.has(key));
    if (place) throw new Error(`A node's place is not an attribute, so ${place} cannot be set here: move_node moves it under another node, add_node_parent puts it under a second one, and merge_nodes merges two nodes into one.`);
    const merged: Record<string, unknown> = { ...attributes_of(database, [row.id]).get(row.id) };
    for (const [key, value] of Object.entries(folded_attributes(row.type, given.attributes as Record<string, unknown>))) {
      if (value === null) delete merged[key];
      else if ((attribute_groups.includes(key) || key === "custom") && value && typeof value === "object" && !Array.isArray(value)) {
        // A group, and the custom fields, are changed key by key too, a key given as null removed.
        const group: Record<string, unknown> = { ...group_of(merged, key) };
        for (const [inner, inner_value] of Object.entries(value as Record<string, unknown>)) {
          if (inner_value === null) delete group[inner];
          else group[inner] = inner_value;
        }
        merged[key] = group;
      } else merged[key] = value;
    }
    // A group added or removed may change what the node is, such as a note given a job's group becoming a job.
    const next_type = type_from_attributes(row.type, merged);
    if (next_type !== row.type) set.type = next_type;
    attributes = checked_attributes(entry_type(next_type), merged);
  }
  // A type that shapes its nodes sees the whole change, so a job's instruction and body stay one.
  const type = entry_type(set.type ?? row.type);
  if (type.prepare && (set.title !== undefined || set.body !== undefined || attributes !== null)) {
    const shaped = prepared(database, type, { title: set.title ?? row.title, body: set.body ?? row.body, attributes: attributes ?? parse_attributes(row.attributes) }, { id: row.id });
    if (shaped.title !== row.title || set.title !== undefined) set.title = shaped.title;
    if (shaped.body !== row.body || set.body !== undefined) set.body = shaped.body;
    attributes = shaped.attributes;
  }
  // A new title, or attributes moving it to another group, such as an entity's kind, may not clash with one in use.
  if (set.title !== undefined || attributes !== null) {
    const clash = title_taken(database, type, set.title ?? row.title, attributes ?? parse_attributes(row.attributes), row.id);
    if (clash) throw new Error(`There is already a ${type.name} entry titled “${clash.title}” (${clash.id}).`);
  }
  if (attributes !== null) check_custom(database, attributes);
  if (Object.keys(set).length === 0 && attributes === null) return;
  drizzle_of(database)
    .update(entries)
    .set({ ...set, sources: with_maker_sources(row, maker), changed_at: now() })
    .where(eq(entries.id, row.id))
    .run();
  if (attributes !== null) write_attributes(database, row.id, attributes);
  emit_app_event(database, { source: "codex", event: "entry_changed", entry_type: type.name, node_id: row.id, ref_id: row.id });
}

// A retired entry is kept but no longer in use: lists and searches leave it out unless asked.
export function retire_entry(database: SqlDatabase, id: string): void {
  const row = entry_row(database, id);
  guard_not_rejected(row, "entry");
  guard_program(row, "an entry");
  if (row.retired_at) throw new Error("That entry is already retired.");
  const at = now();
  drizzle_of(database).update(entries).set({ retired_at: at, changed_at: at }).where(eq(entries.id, row.id)).run();
}

export function restore_entry(database: SqlDatabase, id: string): void {
  const row = entry_row(database, id);
  guard_program(row, "an entry");
  if (!row.retired_at) throw new Error("That entry is not retired.");
  drizzle_of(database).update(entries).set({ retired_at: "", changed_at: now() }).where(eq(entries.id, row.id)).run();
}

// Removes the entry with its links, what is filed under it and the nodes whose home is beneath it; History keeps them
// to bring back.
export function remove_entry(database: SqlDatabase, id: string): void {
  const row = entry_row(database, id);
  if (row.is_fixed === 1) throw new Error(`The entry “${row.title}” is one CODEX keeps, so it cannot be removed.`);
  guard_program(row, "an entry");
  remove_node(database, row.id);
}

// ── Links ────────────────────────────────────────────────────────────────────

// The links of this type between the two entries; either way round for a type that reads the same both ways.
function same_links(database: SqlDatabase, from: string, to: string, type: EntryLinkType): EntryLinkRow[] {
  return links_touching(database, [from]).filter((row) => row.type === type && ((row.from_id === from && row.to_id === to) || (symmetric_entry_link_types.has(type) && row.from_id === to && row.to_id === from)));
}

function set_entry_status(database: SqlDatabase, id: string, status: EntryStatus): void {
  drizzle_of(database).update(entries).set({ status, decided_at: now() }).where(eq(entries.id, id)).run();
}

function set_link_status(database: SqlDatabase, id: string, status: EntryStatus): void {
  drizzle_of(database).update(entry_links).set({ status, decided_at: now() }).where(eq(entry_links.id, id)).run();
}

// Entries at the ends of a link the user accepts or makes are the user's too.
function accept_end_entries(database: SqlDatabase, ids: string[]): void {
  for (const id of ids) {
    const row = entry_row(database, id);
    if (row.status !== "proposed") continue;
    set_entry_status(database, id, "accepted");
    record_decision(database, "entry", row, "accepted");
  }
}

// Notes how the user decided a proposal, by who made it: kept when the entry or link goes, the signal later work learns from.
function record_decision(database: SqlDatabase, target: "entry" | "link", row: Pick<EntryRow | EntryLinkRow, "id" | "made_by" | "rule" | "engine" | "model">, decision: "accepted" | "rejected"): void {
  drizzle_of(database)
    .insert(entry_decisions)
    .values({ id: new_id(), target, target_id: row.id, made_by: row.made_by, rule: row.rule, engine: row.engine, model: row.model, decision, decided_at: now() })
    .run();
}

// The user's own link, accepted at once, and one proposed or once rejected between the same entries is accepted
// instead; an engine's is applied as its own; a program's is proposed, one already waiting given back and one the user
// rejected refused.
export function link_entries(database: SqlDatabase, from: string, to: string, type: EntryLinkType, label = "", valid_from = "", evidence: EntryEvidenceInput | null = null, maker?: EntryMakerInput): string {
  const checked = checked_link_type(type);
  if (checked === "part_of") throw new Error("An entry sits under another in the tree rather than by a part_of link: move_node gives it a new home parent and add_node_parent puts it under a second one.");
  const [first, second] = [entry_row(database, from), entry_row(database, to)];
  if (checked === "same_as" && (first.type !== entity_type || second.type !== entity_type)) throw new Error("same_as only says two entities (people, organisations, topics, places) are one, and merges nothing. To merge two nodes into one, use merge_nodes; to put one under another, use move_node.");
  if (first.id === second.id) throw new Error("A link joins two different entries.");
  for (const row of [first, second]) guard_not_rejected(row, "entry");
  const trimmed = String(label ?? "").replace(/\s+/g, " ").trim();
  const existing = same_links(database, first.id, second.id, checked).filter((row) => is_open(row));
  if (existing.some((row) => row.status === "accepted")) throw new Error("Those two entries are already linked that way.");
  const proposed = existing.find((row) => row.status === "proposed");
  const rejected = existing.find((row) => row.status === "rejected");
  const made = made_now(maker);
  if (made.made_by === "user") {
    accept_end_entries(database, [first.id, second.id]);
    const earlier = proposed ?? rejected;
    if (earlier) {
      set_link_status(database, earlier.id, "accepted");
      record_decision(database, "link", earlier, "accepted");
      if (trimmed) drizzle_of(database).update(entry_links).set({ label: trimmed }).where(eq(entry_links.id, earlier.id)).run();
      return earlier.id;
    }
  }
  if (rejected) throw new Error("The user rejected this link before, so it is not made again.");
  if (proposed) return proposed.id;
  const weighed = resolve_evidence(database, evidence);
  const id = new_id();
  drizzle_of(database)
    .insert(entry_links)
    .values({
      id,
      from_id: first.id,
      to_id: second.id,
      type: checked,
      label: trimmed,
      status: made.status,
      made_by: made.made_by,
      engine: made.engine,
      model: made.model,
      evidence_ref: weighed.ref,
      evidence_excerpt: weighed.excerpt,
      sources: sources_json(made.sources, weighed.sources),
      valid_from: checked_moment(valid_from, "When it became true"),
      recorded_at: now(),
    })
    .run();
  return id;
}

// A link that stopped being true is closed, so what was once true stays known.
export function unlink_entries(database: SqlDatabase, id: string, until = ""): void {
  const row = link_row(database, id);
  guard_program(row, "a link");
  if (!is_open(row)) throw new Error("That link is already closed.");
  const when = checked_moment(until, "When it stopped being true") || now();
  if (row.valid_from && when < row.valid_from) throw new Error("A link cannot stop being true before it became true.");
  drizzle_of(database).update(entry_links).set({ valid_until: when }).where(eq(entry_links.id, row.id)).run();
}

// The user's own link goes, and so does a program's own while it waits; one another maker made is kept as rejected,
// so it is never made or proposed again. Removing a same_as link undoes a join.
export function remove_entry_link(database: SqlDatabase, id: string): void {
  const row = link_row(database, id);
  guard_program(row, "a link");
  if (row.made_by === "user" || current_caller() === "program") {
    drizzle_of(database).delete(entry_links).where(eq(entry_links.id, row.id)).run();
    return;
  }
  if (row.status === "rejected") return;
  set_link_status(database, row.id, "rejected");
  record_decision(database, "link", row, "rejected");
}

// ── References ───────────────────────────────────────────────────────────────

const longest_item_id = 500;

// Files an item under the entry by its id, with a few words on what it is to it; one already filed there has its
// words changed instead. Gives back the filing's id, the entry's and the item's joined by a slash.
export function add_entry_reference(database: SqlDatabase, entry_id: string, item_id: string, note = "", maker?: EntryMakerInput): string {
  const filed_items = item_places(database);
  const row = entry_row(database, entry_id);
  guard_not_rejected(row, "entry");
  guard_program(row, "an entry");
  const item = String(item_id ?? "").trim();
  if (!item || /\s/.test(item) || item.length > longest_item_id) throw new Error('Name the item by its id in CODEX, such as "x-tasks:<id>".');
  const words = checked_note(note);
  const db = drizzle_of(database);
  db.update(entries).set({ sources: with_maker_sources(row, maker), changed_at: now() }).where(eq(entries.id, row.id)).run();
  const existing = db.select().from(filed_items).where(and(eq(filed_items.node_id, row.id), eq(filed_items.item_id, item))).get();
  if (existing) {
    if (words && words !== existing.note) set_place(database, item, row.id, { note: words, via: "" });
    return filed_id(row.id, item);
  }
  file_item_node(database, item, row.id, words);
  return filed_id(row.id, item);
}

// Changes an item node's note or feed under one node.
export function set_place(database: SqlDatabase, item_id: string, node_id: string, patch: { note?: string; via?: string }): void {
  drizzle_of(database).update(entry_parents).set(patch).where(and(eq(entry_parents.child_id, item_id), eq(entry_parents.parent_id, node_id))).run();
}

// The item's node, made when CODEX has none: from what its collector last said when it keeps that, or from its id.
function ensure_item_node(database: SqlDatabase, item_id: string): void {
  const db = drizzle_of(database);
  if (db.select({ id: entries.id }).from(entries).where(eq(entries.id, item_id)).get()) return;
  const kept = db.select().from(items).where(eq(items.id, item_id)).get();
  const at = item_id.indexOf(":");
  const collector = kept?.collector ?? (at > 0 ? item_id.slice(0, at) : "");
  const external = { collector, source_id: kept?.source_id ?? (at > 0 ? item_id.slice(at + 1) : item_id), kind: kept?.kind ?? "link", ...(kept?.uri ? { uri: kept.uri } : {}) };
  const title = (kept?.title.trim() || item_id).slice(0, longest_entry_title);
  insert_entry(database, { id: item_id, type: item_type, title, body: "", attributes: { external }, status: "accepted", made_by: "user", engine: "", model: "", sources: collector && collector !== conversation_collector ? [collector] : [] });
}

// Files the item's node under a node, made first when CODEX has none: its first place, or one in place of Global, is
// its home and any other a clone. Gives back whether it was placed, false when the node already held it.
export function file_item_node(database: SqlDatabase, item_id: string, node_id: string, note = "", via = "", added_at?: string): boolean {
  ensure_item_node(database, item_id);
  const current = parents_of(database, item_id);
  if (current.some((place) => place.parent_id === node_id)) return false;
  const home = current.find((place) => place.is_home === 1);
  if (!home || (home.parent_id === global_context_id && node_id !== global_context_id)) set_home(database, item_id, node_id);
  else add_clone(database, item_id, node_id);
  drizzle_of(database)
    .update(entry_parents)
    .set({ note, via, ...(added_at ? { added_at } : {}) })
    .where(and(eq(entry_parents.child_id, item_id), eq(entry_parents.parent_id, node_id)))
    .run();
  return true;
}

// Takes the item's node from under a node, a remaining place becoming its home, or Global when none is left.
export function unfile_item_node(database: SqlDatabase, item_id: string, node_id: string): void {
  const current = parents_of(database, item_id);
  const target = current.find((place) => place.parent_id === node_id);
  if (!target) return;
  if (target.is_home === 0) {
    remove_parent_row(database, item_id, node_id);
    return;
  }
  const other = current.find((place) => place.parent_id !== node_id);
  if (other) set_home(database, item_id, other.parent_id, other.position);
  else if (node_id !== global_context_id) set_home(database, item_id, global_context_id);
}

export function remove_entry_reference(database: SqlDatabase, id: string): void {
  const reference = filed_row(database, id);
  const row = entry_row(database, reference.node_id);
  guard_program(row, "an entry");
  unfile_item_node(database, reference.item_id, reference.node_id);
}

// ── Decisions ────────────────────────────────────────────────────────────────

// Accepts or rejects proposed entries and links: accepting a link accepts the proposed entries at its ends, and
// rejecting an entry rejects the links proposed to it.
export function decide_entries(database: SqlDatabase, ids: string[], decision: "accepted" | "rejected"): EntryDecisionReport {
  const list = Array.isArray(ids) ? ids.map(String) : [];
  if (list.length === 0) throw new Error("Pick at least one proposal.");
  const report: EntryDecisionReport = { accepted: 0, rejected: 0, skipped: [] };
  const db = drizzle_of(database);
  for (const id of list) {
    const entry = db.select().from(entries).where(eq(entries.id, id)).get();
    const link = entry ? undefined : db.select().from(entry_links).where(eq(entry_links.id, id)).get();
    if (entry?.status === "proposed") {
      set_entry_status(database, id, decision);
      record_decision(database, "entry", entry, decision);
      if (decision === "rejected") {
        for (const row of links_touching(database, [id]).filter((each) => each.status === "proposed")) {
          set_link_status(database, row.id, "rejected");
          record_decision(database, "link", row, "rejected");
          report.rejected += 1;
        }
      }
    } else if (link?.status === "proposed") {
      set_link_status(database, id, decision);
      record_decision(database, "link", link, decision);
      if (decision === "accepted") accept_end_entries(database, [link.from_id, link.to_id]);
    } else {
      report.skipped.push(id);
      continue;
    }
    report[decision] += 1;
  }
  return report;
}

// ── Tidying ──────────────────────────────────────────────────────────────────

// Takes away links, filed items, feeds and tree rows whose entry no longer exists, such as one removed on another
// device; a node whose parent went is put back in the tree by the contexts feature's tidying.
export function remove_dangling(database: SqlDatabase): void {
  const db = drizzle_of(database);
  const ids = db.select({ id: entries.id }).from(entries);
  db.delete(entry_links).where(or(notInArray(entry_links.from_id, ids), notInArray(entry_links.to_id, ids))).run();
  db.delete(context_feeds).where(notInArray(context_feeds.context_id, ids)).run();
  db.delete(entry_parents).where(notInArray(entry_parents.child_id, ids)).run();
}

// ── Policy ───────────────────────────────────────────────────────────────────

// The type of entry a change is to, from its arguments by name, so the action policy can give each type its own
// level, a renamed type's old name given as the name it became; null when the entry named is not found.
export function type_of_write(database: SqlDatabase, method: string, args: Record<string, unknown>): string | null {
  const type = named_type_of_write(database, method, args);
  return type === null ? null : current_type_name(type);
}

// The attributes a change is to, so the action policy can take the strictest of their levels: each attribute group
// the node carries or the change gives it, or its type alone when it carries none, such as a note or an item; null when
// the node named is not found.
export function groups_of_write(database: SqlDatabase, method: string, args: Record<string, unknown>): string[] | null {
  const type = type_of_write(database, method, args);
  if (type === null) return null;
  const given = args.attributes && typeof args.attributes === "object" && !Array.isArray(args.attributes) ? (args.attributes as Record<string, unknown>) : {};
  const id = method === "add_entry" ? null : method === "remove_entry_reference" && typeof args.id === "string" ? args.id.split("/")[0] : method === "link_entries" ? args.from : method === "add_entry_reference" ? args.entry_id : args.id;
  const row = typeof id === "string" ? drizzle_of(database).select({ attributes: entries.attributes }).from(entries).where(eq(entries.id, id)).get() : undefined;
  const carried = row ? parse_attributes(row.attributes) : {};
  const groups = attribute_groups.filter((group) => (given[group] !== undefined ? given[group] !== null : carried[group] !== undefined));
  return groups.length > 0 ? [...new Set([type, ...groups].filter((each) => each !== note_type))] : [type];
}

function named_type_of_write(database: SqlDatabase, method: string, args: Record<string, unknown>): string | null {
  const db = drizzle_of(database);
  const type_of_entry = (id: unknown) => (typeof id === "string" ? (db.select({ type: entries.type }).from(entries).where(eq(entries.id, id)).get()?.type ?? null) : null);
  if (method === "add_entry") return typeof args.type === "string" ? args.type : null;
  if (method === "link_entries") return type_of_entry(args.from);
  if (method === "add_entry_reference") return type_of_entry(args.entry_id);
  if (method === "unlink_entries") {
    const row = typeof args.id === "string" ? db.select({ from_id: entry_links.from_id }).from(entry_links).where(eq(entry_links.id, args.id)).get() : undefined;
    return row ? type_of_entry(row.from_id) : null;
  }
  if (method === "remove_entry_reference") return typeof args.id === "string" ? type_of_entry(args.id.split("/")[0]) : null;
  return type_of_entry(args.id);
}

// The titles of the entries given, by id, for a summary naming them.
export function entry_titles(database: SqlDatabase, ids: string[]): Map<string, string> {
  const wanted = ids.filter(Boolean);
  if (wanted.length === 0) return new Map();
  return new Map(
    drizzle_of(database)
      .select({ id: entries.id, title: entries.title })
      .from(entries)
      .where(inArray(entries.id, wanted))
      .all()
      .map((row) => [row.id, row.title]),
  );
}

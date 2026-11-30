// Writing the entries as each caller may: the user at the page decides at once, an engine's change under the action
// policy is applied as the engine's, and a program through a token or MCP only proposes. A rejected proposal stays as
// a rejected row, so the same is never proposed again.

// ── Imports ──────────────────────────────────────────────────────────────────

import { and, eq, inArray, notInArray, or } from "@x-tech-laboratories/x-app/drizzle";
import type { SqlDatabase } from "@x-tech-laboratories/x-app/sql";

import { current_caller } from "../caller.ts";
import { drizzle_of, new_id } from "../feature.ts";
import { current_type_name, symmetric_entry_link_types, type EntryChanges, type EntryDecisionReport, type EntryEvidenceInput, type EntryLinkType, type EntryMaker, type EntryMakerInput, type EntryStatus } from "./model.ts";
import {
  attributes_json,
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
  reference_row,
  resolve_evidence,
  sources_json,
  title_key,
  type EntryLinkRow,
  type EntryRow,
} from "./records.ts";
import { entries, entry_decisions, entry_links, entry_references } from "./schema.ts";
import { checked_attributes, entry_type, guard_own_calls, identity_of, type EntryType } from "./types.ts";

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
function guard_program(row: { status: string; made_by: string }, what: string): void {
  if (current_caller() === "program" && !(row.status === "proposed" && row.made_by === "program")) {
    throw new Error(`A program only proposes: it may change ${what} it proposed while that waits for the user, and the user decides the rest.`);
  }
}

function guard_not_rejected(row: { status: string }, what: string): void {
  if (row.status === "rejected") throw new Error(`That ${what} was rejected; the user keeps it only so it is not proposed again.`);
}

// The sources an engine's run had read, added to what the entry already carries.
function with_maker_sources(row: EntryRow, maker: EntryMakerInput | undefined): string {
  return current_caller() === "engine" && Array.isArray(maker?.sources) ? sources_json(parse_sources(row.sources), maker.sources.map(String)) : row.sources;
}

// ── Entries ──────────────────────────────────────────────────────────────────

// The entries of a type that are the same thing as the one given, of any status: those of its group sharing a name with
// it, which without a type's own identity is the same title.
function same_entries(database: SqlDatabase, type: EntryType, entry: { title: string; attributes: Record<string, unknown> }): EntryRow[] {
  const given = identity_of(type, entry);
  const names = new Set(given.names);
  return drizzle_of(database)
    .select()
    .from(entries)
    .where(eq(entries.type, type.name))
    .all()
    .filter((row) => {
      const other = identity_of(type, { title: row.title, attributes: parse_attributes(row.attributes) });
      return other.group === given.group && other.names.some((name) => names.has(name));
    });
}

// Another entry in use of the type and group under this title, which a change may not give a second.
function title_taken(database: SqlDatabase, type: EntryType, title: string, attributes: Record<string, unknown>, id: string): EntryRow | undefined {
  const group = identity_of(type, { title, attributes }).group;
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

// Deletes an entry's row, its attributes with it, and its links and references, whatever its type.
export function delete_entry_rows(database: SqlDatabase, id: string): void {
  const db = drizzle_of(database);
  db.delete(entry_links).where(or(eq(entry_links.from_id, id), eq(entry_links.to_id, id))).run();
  db.delete(entry_references).where(eq(entry_references.entry_id, id)).run();
  db.delete(entries).where(eq(entries.id, id)).run();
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
export function add_entry(database: SqlDatabase, type: string, title: string, body = "", attributes: Record<string, unknown> = {}, evidence: EntryEvidenceInput | null = null, maker?: EntryMakerInput): string {
  const kind = entry_type(type);
  guard_own_calls(kind.name, "add_entry");
  const checked = { title: checked_title(title), body: checked_body(body), attributes: checked_attributes(kind, attributes) };
  const same = same_entries(database, kind, checked);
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
    return earlier.id;
  }
  if (rejected) throw new Error(`The user rejected the ${kind.name} entry “${rejected.title}” before, so it is not made again.`);
  if (proposed) return proposed.id;
  const weighed = resolve_evidence(database, evidence);
  return insert_entry(database, { type: kind.name, ...checked, ...made, evidence_ref: weighed.ref, evidence_excerpt: weighed.excerpt, sources: [...made.sources, ...weighed.sources] });
}

export function change_entry(database: SqlDatabase, id: string, changes: EntryChanges, maker?: EntryMakerInput): void {
  const row = entry_row(database, id);
  guard_own_calls(row.type, "change_entry");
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
    const merged: Record<string, unknown> = { ...attributes_of(database, [row.id]).get(row.id) };
    for (const [key, value] of Object.entries(given.attributes)) {
      if (value === null) delete merged[key];
      else merged[key] = value;
    }
    attributes = checked_attributes(entry_type(row.type), merged);
  }
  // A new title, or attributes moving it to another group, such as an entity's kind, may not clash with one in use.
  if (set.title !== undefined || attributes !== null) {
    const clash = title_taken(database, entry_type(row.type), set.title ?? row.title, attributes ?? parse_attributes(row.attributes), row.id);
    if (clash) throw new Error(`There is already a ${row.type} entry titled “${clash.title}” (${clash.id}).`);
  }
  if (Object.keys(set).length === 0 && attributes === null) return;
  drizzle_of(database)
    .update(entries)
    .set({ ...set, sources: with_maker_sources(row, maker), changed_at: now() })
    .where(eq(entries.id, row.id))
    .run();
  if (attributes !== null) write_attributes(database, row.id, attributes);
}

// A retired entry is kept but no longer in use: lists and searches leave it out unless asked.
export function retire_entry(database: SqlDatabase, id: string): void {
  const row = entry_row(database, id);
  guard_own_calls(row.type, "retire_entry");
  guard_not_rejected(row, "entry");
  guard_program(row, "an entry");
  if (row.retired_at) throw new Error("That entry is already retired.");
  const at = now();
  drizzle_of(database).update(entries).set({ retired_at: at, changed_at: at }).where(eq(entries.id, row.id)).run();
}

export function restore_entry(database: SqlDatabase, id: string): void {
  const row = entry_row(database, id);
  guard_own_calls(row.type, "restore_entry");
  guard_program(row, "an entry");
  if (!row.retired_at) throw new Error("That entry is not retired.");
  drizzle_of(database).update(entries).set({ retired_at: "", changed_at: now() }).where(eq(entries.id, row.id)).run();
}

// Removes the entry with its links and references; History keeps it to bring back.
export function remove_entry(database: SqlDatabase, id: string): void {
  const row = entry_row(database, id);
  if (row.is_fixed === 1) throw new Error(`The entry “${row.title}” is one CODEX keeps, so it cannot be removed.`);
  guard_own_calls(row.type, "remove_entry");
  guard_program(row, "an entry");
  delete_entry_rows(database, row.id);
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
  const [first, second] = [entry_row(database, from), entry_row(database, to)];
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

// An item the entry is about, by its id; one the entry already references has its note changed instead.
export function add_entry_reference(database: SqlDatabase, entry_id: string, item_id: string, note = "", maker?: EntryMakerInput): string {
  const row = entry_row(database, entry_id);
  guard_own_calls(row.type, "add_entry_reference");
  guard_not_rejected(row, "entry");
  guard_program(row, "an entry");
  const item = String(item_id ?? "").trim();
  if (!item || /\s/.test(item) || item.length > longest_item_id) throw new Error('Name the item by its id in CODEX, such as "x-tasks:<id>".');
  const words = checked_note(note);
  const db = drizzle_of(database);
  const at = now();
  db.update(entries).set({ sources: with_maker_sources(row, maker), changed_at: at }).where(eq(entries.id, row.id)).run();
  const existing = db.select().from(entry_references).where(and(eq(entry_references.entry_id, row.id), eq(entry_references.item_id, item))).get();
  if (existing) {
    if (words && words !== existing.note) db.update(entry_references).set({ note: words }).where(eq(entry_references.id, existing.id)).run();
    return existing.id;
  }
  const id = new_id();
  db.insert(entry_references).values({ id, entry_id: row.id, item_id: item, note: words, created_at: at }).run();
  return id;
}

export function remove_entry_reference(database: SqlDatabase, id: string): void {
  const reference = reference_row(database, id);
  const row = entry_row(database, reference.entry_id);
  guard_own_calls(row.type, "remove_entry_reference");
  guard_program(row, "an entry");
  drizzle_of(database).delete(entry_references).where(eq(entry_references.id, reference.id)).run();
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

// Takes away links and references whose entry no longer exists, such as one removed on another device.
export function remove_dangling(database: SqlDatabase): void {
  const db = drizzle_of(database);
  const ids = db.select({ id: entries.id }).from(entries);
  db.delete(entry_links).where(or(notInArray(entry_links.from_id, ids), notInArray(entry_links.to_id, ids))).run();
  db.delete(entry_references).where(notInArray(entry_references.entry_id, ids)).run();
}

// ── Policy ───────────────────────────────────────────────────────────────────

// The type of entry a change is to, from its arguments by name, so the action policy can give each type its own
// level, a renamed type's old name given as the name it became; null when the entry named is not found.
export function type_of_write(database: SqlDatabase, method: string, args: Record<string, unknown>): string | null {
  const type = named_type_of_write(database, method, args);
  return type === null ? null : current_type_name(type);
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
  if (method === "remove_entry_reference") {
    const row = typeof args.id === "string" ? db.select({ entry_id: entry_references.entry_id }).from(entry_references).where(eq(entry_references.id, args.id)).get() : undefined;
    return row ? type_of_entry(row.entry_id) : null;
  }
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

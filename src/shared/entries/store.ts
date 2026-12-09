// The entries: what CODEX itself knows or does, as short typed entries, each a node of one tree with items from other
// apps filed under it and links to other entries, each type registered by its own feature. What the user at the page writes is accepted at once; an
// engine's change runs under the action policy, with a level per type; a program through a token or MCP only proposes,
// and only the user at the page accepts or rejects it. A rejected proposal is kept, so it is never made again.

// ── Imports ──────────────────────────────────────────────────────────────────

import { synced_tables } from "@x-tech-laboratories/x-app/drizzle";
import type { MigrationStep, SqlDatabase } from "@x-tech-laboratories/x-app/sql";

import { id_of, text } from "../api_schemas.ts";
import { define_feature } from "../feature.ts";
import { migrations } from "./migrations/index.ts";
import { entry_statuses, linkable_entry_link_types, longest_entry_body, longest_entry_title, longest_reference_note, type EntryDecisionReport } from "./model.ts";
import { group_flat_attributes, rename_entry_types, rename_stray_entry_types } from "./renames.ts";
import { default_entry_limit, get_entry, list_entries, list_entry_decision_counts, list_entry_proposals, list_entry_types, most_entries, search_entries } from "./reading.ts";
import { entries_map_columns, entries_tables } from "./schema.ts";
import { add_entry, add_entry_reference, change_entry, decide_entries, link_entries, remove_dangling, remove_entry, remove_entry_link, remove_entry_reference, restore_entry, retire_entry, unlink_entries } from "./writing.ts";

// ── Specs ────────────────────────────────────────────────────────────────────

const type_schema = text('An entry type\'s name, such as "note"; list_entry_types gives every type.');
const link_type_schema = {
  type: "string",
  enum: [...linkable_entry_link_types],
  description: "about, related_to, depends_on, or same_as for two entries found to be one. Where an entry belongs is its place in the tree, not a link.",
} as const;
const attributes_schema = {
  type: "object",
  description:
    "The type's own attributes, in the shape list_entry_types gives for it, given flat or under the type's name (an entity's {kind} or {entity: {kind}}); they are kept under the type's name, and a node may carry another type's group too, such as {entity: {kind}} on a note. Leave out for a type with none.",
} as const;
const moment_schema = (what: string) => ({ type: "string", description: `${what}, as a date or ISO 8601 moment; empty for none.` });
const ids_schema = { type: "array", items: { type: "string" }, minItems: 1, description: "The ids of proposed entries or links, from list_entry_proposals." } as const;
const limit_schema = (what: string) => ({ type: ["integer", "null"], minimum: 1, maximum: most_entries, description: `The most ${what} given; ${default_entry_limit} unless given.` });
const evidence_schema = {
  type: ["object", "null"],
  properties: {
    item_id: text("The item it came from, by its id."),
    message_id: text("Or the conversation message it came from, by its id."),
    excerpt: text("A short excerpt showing it, at most a few sentences."),
  },
  description: "Where it came from.",
} as const;
const filter_schema = {
  type: "object",
  properties: {
    type: type_schema,
    status: { type: "string", enum: [...entry_statuses], description: "Only entries in this state; every state but rejected unless given." },
    include_retired: { type: "boolean", description: "Retired entries too." },
    context_id: text("Only the nodes directly under this node of the tree, its home children and clones alike; its id from list_contexts."),
    include_beneath: { type: "boolean", description: "With context_id, every node beneath it at any depth." },
  },
  description: "Which entries; every type when left out.",
} as const;

// ── Feature ──────────────────────────────────────────────────────────────────

// Drizzle's steps in order, with the step renaming the general type `memory` to `note` right after the last step of
// the release that kept it, and the step moving each grouped type's flat attributes into its group after the release that kept them flat.
const renamed_after = migrations.findIndex((migration) => migration.name === "20261130215214_reference_restates") + 1;
const grouped_after = migrations.findIndex((migration) => migration.name === "20261207191451_volatile_wild_child") + 1;
const entries_steps: MigrationStep[] = [
  ...migrations.slice(0, renamed_after).map((migration) => migration.statements),
  rename_entry_types,
  ...migrations.slice(renamed_after, grouped_after).map((migration) => migration.statements),
  group_flat_attributes,
  ...migrations.slice(grouped_after).map((migration) => migration.statements),
];

export const entries_feature = define_feature({
  id: "entries",
  migrations: entries_steps,
  tables: synced_tables(entries_tables, { map_columns: entries_map_columns }),
  methods: {
    list_entry_types,
    list_entries,
    get_entry,
    search_entries,
    list_entry_proposals,
    list_entry_decision_counts,
    add_entry,
    change_entry,
    retire_entry,
    restore_entry,
    remove_entry,
    link_entries,
    unlink_entries,
    remove_entry_link,
    add_entry_reference,
    remove_entry_reference,
    accept_entry_proposals: (database: SqlDatabase, ids: string[]): EntryDecisionReport => decide_entries(database, ids, "accepted"),
    reject_entry_proposals: (database: SqlDatabase, ids: string[]): EntryDecisionReport => decide_entries(database, ids, "rejected"),
  },
  api: {
    list_entry_types: {
      description:
        "Lists the types of entry CODEX keeps, such as note, each with what it is for and the shape of its own attributes as JSON Schema. An entry is something CODEX itself knows or does, short and linked to other entries; the tasks, notes, files and emails it is about stay in their own apps and are referenced by id.",
      params: [],
    },
    list_entries: {
      description: "Lists entries, newest changed first, each with its type, title, Markdown body, attributes, status, who made it and the sources it carries; of one type or status when given, or those directly under a node of the tree (and, when asked, every one beneath it), and leaving out rejected and retired ones unless asked. Every entry is a node of the one tree list_contexts gives.",
      params: [
        { name: "filter", schema: filter_schema, optional: true },
        { name: "limit", schema: limit_schema("entries"), optional: true },
      ],
    },
    get_entry: {
      description:
        "Gets one entry whole: its fields, its links to other entries of any status, open or closed, each with the entry at its other end and which way it points, and the items filed under it, each with a few words on what the item is to it and what the checks found.",
      params: [{ name: "id", schema: id_of("entry") }],
    },
    search_entries: {
      description: "Finds entries holding every word given in their title or body, in any case, newest changed first; rejected and retired entries are left out.",
      params: [
        { name: "query", schema: text("The words to find.") },
        { name: "type", schema: { type: ["string", "null"], description: "Only entries of this type; every type when null or left out." }, optional: true },
        { name: "limit", schema: limit_schema("entries"), optional: true },
      ],
    },
    list_entry_proposals: {
      description:
        "Lists the entries and links proposed and waiting for the user, entries then links, each oldest first, with who proposed it and its evidence; of one type when given; a page at a time when limit or after is given, with how many are left after it.",
      params: [
        { name: "type", schema: { type: ["string", "null"], description: "Only entries of this type, and links with an end of it; every type when null or left out." }, optional: true },
        { name: "limit", schema: { type: ["integer", "null"], minimum: 1, description: "The most proposals given, entries and links together; every one when left out." }, optional: true },
        { name: "after", schema: { type: ["string", "null"], description: "The id of the last proposal already seen; the page starts after it." }, optional: true },
      ],
    },
    add_entry: {
      description: `Adds an entry and gives back its id. Its body is short Markdown of at most ${longest_entry_body} characters saying what a group of items is for, where each is found and what to do about them, never a copy of what they say. From CODEX's own page it is the user's, accepted at once; from a token or an MCP client it is proposed for the user to accept or reject, one already waiting is given back, and one the user rejected before is refused. An entry of that type and title already in use is refused.`,
      params: [
        { name: "type", schema: type_schema },
        { name: "title", schema: text(`Its title, at most ${longest_entry_title} characters.`) },
        { name: "body", schema: text(`Short Markdown, at most ${longest_entry_body} characters; may be empty.`), optional: true },
        { name: "attributes", schema: attributes_schema, optional: true },
        { name: "evidence", schema: evidence_schema, optional: true },
        { name: "parent_id", schema: { type: ["string", "null"], description: "The node it goes under in the tree, from list_contexts, such as the narrowest subject it belongs to; directly under Global when null or left out." }, optional: true },
      ],
    },
    change_entry: {
      description: `Changes an entry's title, body or attributes; only what is given changes, attributes key by key, with a key given as null removed. The body stays at most ${longest_entry_body} characters. A token or an MCP client may change only an entry it proposed that still waits.`,
      params: [
        { name: "id", schema: id_of("entry") },
        {
          name: "changes",
          schema: {
            type: "object",
            properties: {
              title: text("The new title."),
              body: text("The new body, in Markdown."),
              attributes: { type: "object", description: "The attributes that change, by key, each a new value or null to remove it; the others stay." },
            },
            description: "Only what changes.",
          },
        },
      ],
    },
    retire_entry: {
      description: "Retires an entry no longer in use: it is kept with its links and what is filed under it, in its place in the tree shown as archived, but lists and searches leave it out unless asked; restore_entry brings it back.",
      params: [{ name: "id", schema: id_of("entry") }],
    },
    restore_entry: {
      description: "Brings a retired entry back into use.",
      params: [{ name: "id", schema: id_of("entry") }],
    },
    remove_entry: {
      description: "Removes an entry with its links, what is filed under it and every node whose home is beneath it, but for one also under a parent elsewhere; History keeps them, so they can be brought back. An entry CODEX keeps itself, such as the user's own, cannot be removed.",
      params: [{ name: "id", schema: id_of("entry") }],
      destructive: true,
    },
    link_entries: {
      description:
        "Links two entries with a typed link and gives back its id. From CODEX's own page it is the user's, accepted at once, and a link proposed or once rejected between them of that type is accepted instead; from a token or an MCP client it is proposed, and one the user rejected before is refused.",
      params: [
        { name: "from", schema: id_of("entry") },
        { name: "to", schema: id_of("entry") },
        { name: "type", schema: link_type_schema },
        { name: "label", schema: text("A free label, such as 'invoice for'; may be empty."), optional: true },
        { name: "valid_from", schema: moment_schema("When it became true"), optional: true },
        { name: "evidence", schema: evidence_schema, optional: true },
      ],
    },
    unlink_entries: {
      description: "Closes a link between entries that stopped being true, keeping it as what was once so; links are never deleted.",
      params: [
        { name: "id", schema: id_of("link") },
        { name: "until", schema: moment_schema("When it stopped being true; now unless given"), optional: true },
      ],
    },
    remove_entry_link: {
      description:
        "Removes a link between entries. One the user made goes, and so does a token's or an MCP client's own while it waits; one another maker made is kept as rejected, so it is never made or proposed again. Removing a same_as link undoes a join of two entities.",
      params: [{ name: "id", schema: id_of("link") }],
      destructive: true,
    },
    list_entry_decision_counts: {
      description: "Lists how many proposed entries and links the user accepted and rejected, by who made them: the rule, or the engine and model.",
      params: [],
    },
    add_entry_reference: {
      description: `Files an item kept in another app, such as a task in X-Tasks or a note in Trilium, under an entry of the tree by the item's id in CODEX, with a few words (at most ${longest_reference_note} characters) on what the item is to the entry; the item need not be kept by CODEX. One already filed there has its words changed instead. Gives back the filing's id, the entry's id and the item's joined by a slash.`,
      params: [
        { name: "entry_id", schema: id_of("entry") },
        { name: "item_id", schema: text('The item\'s id in CODEX, such as "x-tasks:<id>".') },
        { name: "note", schema: text("What the item is to the entry, in a few words; may be empty."), optional: true },
      ],
    },
    remove_entry_reference: {
      description: "Takes an item out from under an entry, by the filing's id from get_entry; the item stays in its app.",
      params: [{ name: "id", schema: id_of("reference") }],
      destructive: true,
    },
    accept_entry_proposals: {
      page_only: true,
      description: "Accepts proposed entries and links; a link's proposed entries are accepted with it. Only the user at CODEX's own page can call this; tokens and MCP clients are refused.",
      params: [{ name: "ids", schema: ids_schema }],
    },
    reject_entry_proposals: {
      page_only: true,
      description:
        "Rejects proposed entries and links, which are kept as rejected so the same is never proposed again; a rejected entry takes the links proposed to it along. Only the user at CODEX's own page can call this; tokens and MCP clients are refused.",
      params: [{ name: "ids", schema: ids_schema }],
    },
  },
  // An entry of a renamed type synced in from a device not yet updated takes the new name.
  on_open: (database) => {
    rename_stray_entry_types(database);
    group_flat_attributes(database);
  },
  // An entry removed on another device takes its links, filed items and rows in the tree along here too, and one of a
  // renamed type its new name.
  after_write: (database) => {
    remove_dangling(database);
    rename_stray_entry_types(database);
    group_flat_attributes(database);
  },
});

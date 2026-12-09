// The tree of nodes and the items filed under them: every entry a node under a home parent and any clones' parents,
// Global at the root, items added from collectors or pushed in by another app, and a refresh that asks each collector
// what became of its items. Items are only ever pointers to another app's data. The calls keep the word context from
// before contexts became nodes, so tokens, MCP clients and engines made before keep working.

// ── Imports ──────────────────────────────────────────────────────────────────

import { synced_tables } from "@x-tech-laboratories/x-app/drizzle";
import type { MigrationStep, SqlDatabase } from "@x-tech-laboratories/x-app/sql";

import { id_of, text } from "../api_schemas.ts";
import type { EntryMakerInput } from "../entries/model.ts";
import { define_feature } from "../feature.ts";
import { migrations } from "./migrations/index.ts";
import type { CardPlace, ContextView } from "./model.ts";
import { context_tables } from "./schema.ts";
import {
  add_context,
  add_item,
  add_node_parent,
  add_item_to_contexts,
  add_manual_item,
  checked_places,
  ensure_tree,
  get_context,
  get_item,
  hand_global_moves_to_ensure_global,
  list_contexts,
  list_filed_items,
  move_context,
  move_item,
  remove_context,
  remove_item,
  remove_node_parent,
  rename_context,
  save_view,
  search_kept_items,
  set_context_archived,
  set_item_note,
  set_seed,
} from "./records.ts";
import { get_source_content, get_source_item, list_collectors, refresh_items, search_collector } from "./feeds.ts";
import { add_binding, add_contexts_from_feed_group, add_contexts_from_feeds, list_binding_targets, list_bindings, list_feed_group_news, remove_bindings, update_bindings } from "./bindings.ts";
import { export_contexts, import_contexts } from "./transfer.ts";
import { get_node_path, list_node_items, list_nodes, merge_nodes, node_page } from "./nodes.ts";
import { check_tree_shape, list_unfiled } from "./shape.ts";
import { list_missing_items, remove_missing_items } from "./missing.ts";

// ── Feature ──────────────────────────────────────────────────────────────────

// Drizzle's steps in order, with the step that hands Global's moves to ensure_global right after Global's own.
const global_step = migrations.findIndex((migration) => migration.name === "20261127152615_global") + 1;
const contexts_steps: MigrationStep[] = [...migrations.slice(0, global_step).map((migration) => migration.statements), hand_global_moves_to_ensure_global, ...migrations.slice(global_step).map((migration) => migration.statements)];

const found_item_schema = {
  type: "object",
  required: ["source_id", "kind", "title"],
  properties: {
    source_id: text("The item's id in its own app, such as a task id, a file's path or an email's Message-ID."),
    kind: text("What it is, such as task, note, file, email or link."),
    title: text("Its title."),
    snippet: text("A line or two of what it says."),
    uri: text("Where it opens, such as x-tasks://task/<id>, mid:<message-id> or a web address."),
    status: text('A short state, such as "done".'),
    detail: { type: "object", additionalProperties: { type: "string" }, description: "Other facts as text, such as from and date for an email." },
  },
  description: "The item as its collector describes it.",
} as const;

const context_ids_schema = { type: "array", items: { type: "string" }, minItems: 1, description: "The ids of the nodes to file it under, from list_nodes." } as const;
const collector_schema = text("The collector's id, from list_collectors, such as x-tasks, trilium, files, links or email.");
const nullable_context = { type: ["string", "null"], description: "A node's id, from list_nodes; null for Global, the root every other node sits beneath." } as const;
const node_id = (what = "The node's id, from list_nodes.") => ({ ...id_of("node"), description: what });

export const contexts_feature = define_feature({
  id: "contexts",
  migrations: contexts_steps,
  tables: synced_tables(context_tables),
  on_open: ensure_tree,
  after_write: ensure_tree,
  methods: {
    list_contexts,
    list_filed_items,
    get_context,
    search_kept_items,
    get_item,
    list_collectors,
    search_collector,
    get_source_item,
    get_source_content,
    list_bindings: (database: SqlDatabase, node_id?: string | null, collector?: string | null) => list_bindings(database, node_id ?? null, collector ?? null),
    list_binding_targets,
    list_feed_group_news,
    export_contexts,
    add_context,
    rename_context,
    set_context_archived,
    move_context,
    add_node_parent,
    remove_node_parent,
    remove_context,
    add_item,
    add_manual_item,
    set_item_note,
    remove_item,
    add_item_to_contexts,
    move_item,
    refresh_items,
    set_context_view: (database: SqlDatabase, id: string, view: ContextView): void => {
      if (view !== "list" && view !== "cards" && view !== "grouped" && view !== "graph") throw new Error('A node shows its items as "list", "cards", "grouped" or "graph".');
      save_view(database, id, { view });
    },
    set_card_places: (database: SqlDatabase, id: string, places: CardPlace[]): void => save_view(database, id, { card_places: checked_places(Array.isArray(places) ? places : []) }),
    add_binding,
    update_bindings,
    remove_bindings: (database: SqlDatabase, ids: string[], keep_items?: boolean): void => remove_bindings(database, ids, keep_items === true),
    add_contexts_from_feeds,
    add_contexts_from_feed_group,
    stop_feed_group_news: (database: SqlDatabase, id: string): void => set_seed(database, id, null),
    import_contexts,
    list_nodes,
    list_node_items,
    get_node_path,
    list_unfiled,
    list_missing_items,
    remove_missing_items,
    get_tree_shape: check_tree_shape,
    add_node: (database: SqlDatabase, name: string, parent_id?: string | null, maker?: EntryMakerInput): string => add_context(database, name, parent_id ?? null, maker),
    rename_node: (database: SqlDatabase, id: string, name: string, maker?: EntryMakerInput): void => rename_context(database, id, name, maker),
    move_node: (database: SqlDatabase, id: string, parent_id: string | null, position?: number | null): void => move_context(database, id, parent_id, position ?? null),
    archive_node: (database: SqlDatabase, id: string, is_archived: boolean): void => set_context_archived(database, id, is_archived),
    remove_node: (database: SqlDatabase, id: string): void => remove_context(database, id),
    merge_nodes,
  },
  api: {
    list_filed_items: {
      description: "Lists every kept or filed item across all contexts together with the context node ids and notes where it is filed.",
      params: [],
      page_only: true,
    },
    list_nodes: {
      description: `Lists the nodes directly beneath one node, a page at a time: each with its id, name, type, how many nodes sit beneath it (children), how many items are filed under it (items) and, when it says something of the user's own, its first line. Gives the total and, when there is more, next_offset for the next page. Leave parent_id out for the top of the tree, beneath Global; call it again on a child to go one level down.`,
      params: [
        { name: "parent_id", schema: { ...nullable_context, description: "The node whose children to list; null or left out for Global, the root." }, optional: true },
        { name: "offset", schema: { type: "number", description: "How many to skip; 0 or left out starts at the first." }, optional: true },
        { name: "limit", schema: { type: "number", description: `How many to list, at most ${node_page.most}; ${node_page.size} when left out.` }, optional: true },
      ],
    },
    list_node_items: {
      description: "Lists the items filed directly under one node, newest first, a page at a time: each with its id, app, kind, title, state, what it is to the node and how many other nodes hold it. Gives the total and, when there is more, next_offset for the next page.",
      params: [
        { name: "id", schema: node_id() },
        { name: "offset", schema: { type: "number", description: "How many to skip; 0 or left out starts at the newest." }, optional: true },
        { name: "limit", schema: { type: "number", description: `How many to list, at most ${node_page.most}; ${node_page.size} when left out.` }, optional: true },
      ],
    },
    get_node_path: {
      description: "Gives the path from Global down to one node along its home parents, each step with its id, name and type.",
      params: [{ name: "id", schema: node_id() }],
    },
    list_unfiled: {
      description: "Lists items and leaf entries sitting directly under Global that belong further down in the tree.",
      params: [],
    },
    get_tree_shape: {
      description: "Checks the tree for overcrowded nodes, clones duplicating their home branch, and empty note branches.",
      params: [
        {
          name: "limits",
          schema: {
            type: "object",
            properties: {
              max_children: { type: "number", description: "Max direct child nodes before flagging (default 12)." },
              max_items: { type: "number", description: "Max directly filed items before flagging (default 25)." },
            },
          },
          optional: true,
        },
      ],
    },
    add_node: {
      description: "Adds a note under another node, or directly under Global, and gives back its id. Names need not be unique.",
      params: [
        { name: "name", schema: text("Its title, such as a project's or a subject's.") },
        { name: "parent_id", schema: nullable_context, optional: true },
      ],
    },
    rename_node: {
      description: "Renames a node of the tree, Global included.",
      params: [
        { name: "id", schema: node_id() },
        { name: "name", schema: text("The new name.") },
      ],
    },
    move_node: {
      description: "Moves a node under another node, or directly under Global for null; what is beneath it moves with it. A node's place is changed only by this call, never by an attribute. Nothing goes under itself or what is beneath it.",
      params: [
        { name: "id", schema: node_id() },
        { name: "parent_id", schema: nullable_context },
        { name: "position", schema: { type: ["number", "null"], description: "Its place among its new siblings; null puts it last." }, optional: true },
      ],
    },
    archive_node: {
      description: "Archives a node, hiding it from the tree, or brings it back. Global cannot be archived.",
      params: [
        { name: "id", schema: node_id() },
        { name: "is_archived", schema: { type: "boolean", description: "True to archive, false to bring back." } },
      ],
    },
    remove_node: {
      description: "Deletes a node and every node whose home is beneath it, with what is filed under them; the items stay in their own apps. To keep what is beneath it, merge_nodes it into another node instead. Global cannot be deleted.",
      params: [{ name: "id", schema: node_id() }],
      destructive: true,
    },
    merge_nodes: {
      description: "Merges one node into another, as one change: the nodes beneath it, the items filed under it, the feeds it follows and what it says go to the other node, then it is removed. Use it for two nodes of one subject, such as \"Uni\" and \"University\". A same_as link does not merge nodes.",
      params: [
        { name: "id", schema: node_id("The node that goes.") },
        { name: "into_id", schema: node_id("The node that stays and takes in what it held.") },
      ],
    },
    list_contexts: {
      description: "Lists the tree of nodes: every entry CODEX keeps is a node, of a type such as note, guidance or job, under a home parent (parent_id) at a place among its siblings, and possibly under more parents as clones (also_under), with how many items are filed under each. Global, id \"global\", is the root: every other node sits beneath it, guidance directly under it applies everywhere, and it can hold items of its own. Narrower subjects sit beneath broader ones, so walk down from Global to find where something belongs.",
      params: [{ name: "include_archived", schema: { type: "boolean", description: "Whether archived and retired nodes are listed too; they are not unless true." }, optional: true }],
    },
    get_context: {
      description: "Gets one node with what it says, its parents, and every item filed under it: tasks, notes, files, emails and links from other apps, newest first, each with where it opens, what it is to the node, what the checks found and the other nodes it is filed under.",
      params: [{ name: "id", schema: node_id() }],
    },
    search_kept_items: {
      description: "Finds items already filed under any node whose title, snippet or address holds the text, with the nodes holding each.",
      params: [{ name: "query", schema: text("The text to look for.") }],
    },
    get_item: { description: "Gets one item with every node it is filed under.", params: [{ name: "id", schema: id_of("item") }] },
    list_collectors: {
      description: "Lists the running collectors, the plugins that bring items from other apps: which can search, which take items typed in by hand and which are sent items from elsewhere.",
      params: [],
    },
    search_collector: {
      description: "Searches one collector's app, such as X-Tasks or Trilium, for items to file, each with the nodes already holding it.",
      params: [
        { name: "collector", schema: collector_schema },
        { name: "query", schema: text("The text to search for.") },
      ],
    },
    get_source_item: {
      description: "Reads one item as its app has it now, such as a Trilium note or an X-Tasks task, by its id in that app, with the nodes already holding it; the item need not be filed anywhere.",
      params: [
        { name: "collector", schema: collector_schema },
        { name: "source_id", schema: text("The item's id in its own app, such as a Trilium note id; from a link, the id it ends with.") },
      ],
    },
    get_source_content: {
      description:
        "Reads one item's whole current content from its app, live, such as a Trilium note's text with its labels and relations, or an X-Tasks task's full notes with its tags, due date and parent, by its id in that app, with the nodes already holding it. Nothing read is kept.",
      params: [
        { name: "collector", schema: collector_schema },
        { name: "source_id", schema: text("The item's id in its own app, such as a Trilium note id; from a link, the id it ends with.") },
      ],
    },
    set_context_view: {
      description:
        "Shows the items filed under a node as a list grouped by kind, as a card per item, grouped: a card per kind, such as one holding every task, each listing its items, or as the graph of the node, what is beneath it and its links. Cards sit in a grid and can be moved and resized.",
      params: [
        { name: "id", schema: node_id() },
        { name: "view", schema: { type: "string", enum: ["list", "cards", "grouped", "graph"], description: "list, cards, grouped or graph." } },
      ],
    },
    set_card_places: {
      description: "Sets where each item's card sits in a node's card grid, in cells of a 12-column grid; items left out are placed below the rest.",
      params: [
        { name: "id", schema: node_id() },
        {
          name: "places",
          schema: {
            type: "array",
            items: {
              type: "object",
              required: ["id", "x", "y", "w", "h"],
              properties: {
                id: text("The item's id."),
                x: { type: "integer", minimum: 0, description: "Its column, from 0 at the left." },
                y: { type: "integer", minimum: 0, description: "Its row, from 0 at the top." },
                w: { type: "integer", minimum: 1, description: "Its width in columns." },
                h: { type: "integer", minimum: 1, description: "Its height in rows." },
              },
            },
            description: "Every card's place.",
          },
        },
      ],
    },
    list_bindings: {
      description:
        "Lists bindings: nodes tied to a group or container in another app, such as an X-Tasks tag, a Files folder or a Firefox bookmark folder. Each has an id, its node, collector, the external id and label, its direction (pull brings the group's items in, push places the node's items there, both does each), how many items it brought, and when and how it last synced on this device (status ok, partial or failed, with the error and counts).",
      params: [
        { name: "node_id", schema: { type: ["string", "null"], description: "Only this node's bindings, by its id from list_nodes; null or left out for every node's." }, optional: true },
        { name: "collector", schema: { type: ["string", "null"], description: "Only bindings to this collector's app, such as x-tasks or files; null or left out for all." }, optional: true },
      ],
    },
    list_binding_targets: {
      description: "Lists what a node can bind to in one collector's app, such as X-Tasks tags, Files folders or bookmark folders: each with an id to pass to add_binding, its label and kind, its group when it has one, and whether it can pull (can_pull) and push (can_push).",
      params: [{ name: "collector", schema: collector_schema }],
    },
    add_binding: {
      description:
        "Binds a node to a group or container in another app. Pull files the group's items under the node now and on every refresh, and lets them leave when they leave it, unless they were filed by hand or given a note; push places items filed under the node into the container when they are synced or routed; both does each. Binding the same node and target again changes its label and direction. Gives back the binding.",
      params: [
        { name: "node_id", schema: node_id() },
        { name: "collector", schema: collector_schema },
        { name: "external_id", schema: text("The group's or container's id, from list_binding_targets.") },
        { name: "label", schema: text("Its name, as list_binding_targets gives it.") },
        { name: "direction", schema: { type: "string", enum: ["pull", "push", "both"], description: 'Which way items go; "pull" when left out.' }, optional: true },
      ],
    },
    update_bindings: {
      description:
        "Changes bindings: their label, their direction, or the node they belong to. A binding that stops pulling or moves to another node lets the items it brought leave its old node, unless keep_items is true, when they stay as filed by hand; one that moves and pulls brings its items into the new node straight away. Gives back the bindings as they are now.",
      params: [
        { name: "ids", schema: { type: "array", minItems: 1, items: { type: "string" }, description: "The bindings' ids, from list_bindings." } },
        {
          name: "patch",
          schema: {
            type: "object",
            properties: {
              label: text("A new name."),
              direction: { type: "string", enum: ["pull", "push", "both"], description: "Which way items go now." },
              node_id: text("The node to move the bindings to, from list_nodes."),
              keep_items: { type: "boolean", description: "Keep what the bindings brought under their old node when they stop pulling or move." },
            },
            description: "What to change; what is left out stays.",
          },
        },
      ],
    },
    remove_bindings: {
      description: "Removes bindings. The items each brought leave its node, unless keep_items is true, when they stay under it as filed by hand.",
      params: [
        { name: "ids", schema: { type: "array", minItems: 1, items: { type: "string" }, description: "The bindings' ids, from list_bindings." } },
        { name: "keep_items", schema: { type: "boolean", description: "Keep the items the bindings brought; false when left out." }, optional: true },
      ],
    },
    add_contexts_from_feeds: {
      description: "Makes a note for each feed given, named for it and bound to pull it, such as one per X-Tasks tag, under the parent given; gives back their ids.",
      params: [
        { name: "collector", schema: collector_schema },
        {
          name: "feeds",
          schema: {
            type: "array",
            minItems: 1,
            items: { type: "object", required: ["id", "label"], properties: { id: text("The feed's id."), label: text("The feed's name, which the note takes.") } },
            description: "The groups to pull from, from list_binding_targets.",
          },
        },
        { name: "parent_id", schema: nullable_context, optional: true },
      ],
    },
    add_contexts_from_feed_group: {
      description:
        "Makes a note named for a group in a collector's app, such as an X-Tasks filter group, with a note beneath it for each of the group's feeds, such as one per tag, each bound to pull it; gives back the new note's id. Feeds added to the group later are offered by list_feed_group_news.",
      params: [
        { name: "collector", schema: collector_schema },
        { name: "group_id", schema: text("The group's id, from the group of a target in list_binding_targets.") },
        { name: "parent_id", schema: nullable_context, optional: true },
      ],
    },
    list_feed_group_news: {
      description: "Lists the feeds of the group a node was made from that no node beneath it is bound to yet, such as a tag added to an X-Tasks filter group since; empty for a node not made from a group.",
      params: [{ name: "id", schema: node_id() }],
    },
    stop_feed_group_news: {
      description: "Stops offering a node the feeds added to the group it was made from; the nodes beneath it stay.",
      params: [{ name: "id", schema: node_id() }],
    },
    export_contexts: { description: "Exports every node of the tree with its parents, every item and every item filed under a node, as one JSON object.", params: [] },
    add_context: {
      description: "Adds a note under another node, or directly under Global, and gives back its id; it is a node of the tree like any other entry, and anything may be filed or made beneath it. Names need not be unique.",
      params: [
        { name: "name", schema: text("Its title, such as a project's or a subject's.") },
        { name: "parent_id", schema: nullable_context, optional: true },
      ],
    },
    rename_context: {
      description: "Renames a node of the tree, Global included.",
      params: [
        { name: "id", schema: node_id() },
        { name: "name", schema: text("The new name.") },
      ],
    },
    set_context_archived: {
      description: "Archives a node, hiding it from the tree, or brings it back. Global cannot be archived.",
      params: [
        { name: "id", schema: node_id() },
        { name: "is_archived", schema: { type: "boolean", description: "True to archive, false to bring back." } },
      ],
    },
    move_context: {
      description: "Moves a node's home under another node, or directly under Global for null; its path follows its home, and what is beneath it moves with it. A node it is cloned under becomes its home. Nothing goes under itself or what is beneath it, and Global itself cannot be moved.",
      params: [
        { name: "id", schema: node_id() },
        { name: "parent_id", schema: nullable_context },
        { name: "position", schema: { type: ["number", "null"], description: "Its place among its new siblings; null puts it last." }, optional: true },
      ],
    },
    add_node_parent: {
      description: "Puts a node under a second parent as well as its home, as a clone: one node shown in both places, so what is beneath it shows in both and recall from either reaches it. Only where it genuinely belongs in both; its path still follows its home. Nothing goes under itself or what is beneath it.",
      params: [
        { name: "id", schema: node_id() },
        { name: "parent_id", schema: node_id("The node to put it under too.") },
      ],
    },
    remove_node_parent: {
      description: "Takes a node out from under one of the parents it is cloned under; it stays under its home and any other. Its home is changed with move_context instead.",
      params: [
        { name: "id", schema: node_id() },
        { name: "parent_id", schema: node_id("The parent it is cloned under.") },
      ],
    },
    remove_context: {
      description: "Deletes a node and every node whose home is beneath it, with what is filed under them; a node beneath it that is also under a parent outside stays there, and the items stay in their own apps. Global cannot be deleted.",
      params: [{ name: "id", schema: node_id() }],
      destructive: true,
    },
    add_item: {
      description: "Files an item from another app under nodes, such as an email sent from Thunderbird or a result of search_collector, and gives back the item's id.",
      params: [
        { name: "context_ids", schema: context_ids_schema },
        { name: "collector", schema: collector_schema },
        { name: "item", schema: found_item_schema },
        { name: "note", schema: text("Why it belongs there; may be empty."), optional: true },
      ],
    },
    add_manual_item: {
      description: "Files an item typed in by hand, such as a web link, under nodes, with the fields list_collectors names for that collector.",
      params: [
        { name: "context_ids", schema: context_ids_schema },
        { name: "collector", schema: collector_schema },
        { name: "values", schema: { type: "object", additionalProperties: { type: "string" }, description: "The fields by key, such as url and title." } },
        { name: "note", schema: text("Why it belongs there; may be empty."), optional: true },
      ],
    },
    set_item_note: {
      description: "Sets the few words on what an item is to a node it is filed under.",
      params: [
        { name: "context_id", schema: node_id() },
        { name: "item_id", schema: id_of("item") },
        { name: "note", schema: text("The note.") },
      ],
    },
    remove_item: {
      description: "Takes an item out from under a node; it stays in its own app. A conversation cannot be taken out from under the last node holding it; delete_conversation deletes it.",
      params: [
        { name: "context_id", schema: node_id() },
        { name: "item_id", schema: id_of("item") },
      ],
    },
    add_item_to_contexts: {
      description: "Files an item CODEX already keeps, such as one under another node, under more nodes, with a few words on what it is to them.",
      params: [
        { name: "item_id", schema: id_of("item") },
        { name: "context_ids", schema: context_ids_schema },
        { name: "note", schema: text("Why it belongs there; may be empty."), optional: true },
      ],
    },
    move_item: {
      description: "Moves an item, such as a conversation, from under one node to another, with its note; it stays under any other node holding it.",
      params: [
        { name: "context_id", schema: node_id("The node it is filed under now.") },
        { name: "item_id", schema: id_of("item") },
        { name: "to_context_id", schema: node_id("The node it moves to.") },
      ],
    },
    list_missing_items: {
      description: "Lists the items their apps no longer have, as refresh_items marks them missing, and the leftover items of deleted conversations, each with the nodes still filing it.",
      params: [],
    },
    remove_missing_items: {
      description: "Clears items marked missing out of CODEX: from every node filing them, with the item and its node, anything filed beneath an item moving up to its parent. Gives back how many went. Only missing items go; History cannot bring them back.",
      params: [{ name: "item_ids", schema: { type: "array", items: { type: "string" }, description: "The missing items to clear, by id from list_missing_items; left out, every missing item goes." }, optional: true }],
      destructive: true,
    },
    refresh_items: {
      description: "Asks each collector what became of its items, those filed under one node or, for Global or null, everywhere, keeping new titles and states and marking missing the ones gone.",
      params: [{ name: "context_id", schema: nullable_context, optional: true }],
    },
    import_contexts: {
      page_only: true,
      description: "Imports an export_contexts file; a node or item with the same id is set to the file's. Only the user at CODEX's own page can call this; tokens and MCP clients are refused.",
      params: [{ name: "json", schema: text("The whole file's text.") }],
    },
  },
});

// Assistant-driven page navigation: an explicit open_page UI tool (like set_mood) and a deterministic post-reply
// resolver that identifies the primary CODEX page a reply discussed or changed, without extra model calls.

// ── Imports ──────────────────────────────────────────────────────────────────

import type { SqlDatabase } from "@x-tech-laboratories/x-app/sql";

import { global_context_id } from "../contexts/model.ts";
import { contexts_feature } from "../contexts/store.ts";
import type { PageTarget, ToolCallRecord } from "./model.ts";

// ── Tool Schema ──────────────────────────────────────────────────────────────

export const open_page_pages = ["context", "notes", "graph", "inbox", "blueprints", "blueprint", "guidance", "jobs", "search", "working-memory", "history"] as const;
export type OpenPageKind = (typeof open_page_pages)[number];

export const open_page_tool = {
  name: "open_page",
  description: "Opens a CODEX page beside the chat (node/context by id or name, inbox, notes, graph, jobs, etc.). Display only.",
  parameters: {
    type: "object",
    properties: {
      page: { type: "string", enum: [...open_page_pages], description: "Page to open." },
      id: { type: "string", description: "Optional node id/name or target id." },
    },
    required: ["page"],
  },
} as const;

export const open_page_brief = "Opens a relevant CODEX page beside the chat (node/context, inbox, notes, graph, jobs, etc.).";

const static_page_labels: Record<OpenPageKind, string> = {
  context: "Global",
  notes: "Notes",
  graph: "Graph",
  inbox: "Inbox",
  blueprints: "Blueprints",
  blueprint: "Blueprint",
  guidance: "Guidance",
  jobs: "Jobs",
  search: "Search",
  "working-memory": "Working memory",
  history: "History",
};

// ── Context Lookup ───────────────────────────────────────────────────────────

export function context_name_map(database: SqlDatabase): Map<string, string> {
  const map = new Map<string, string>();
  for (const context of contexts_feature.methods.list_contexts(database, false)) {
    map.set(context.id, context.name);
  }
  return map;
}

function find_context(contexts: Map<string, string>, given: string): { id: string; name: string } | null {
  const trimmed = given.trim();
  if (!trimmed) return null;
  const direct = contexts.get(trimmed);
  if (direct !== undefined) return { id: trimmed, name: direct };
  const lower = trimmed.toLowerCase();
  for (const [id, name] of contexts) {
    if (name.toLowerCase() === lower) return { id, name };
  }
  return null;
}

// ── Explicit Tool ────────────────────────────────────────────────────────────

export type OpenPageResult = { ok: true; target: PageTarget; text: string } | { ok: false; text: string };

export function engine_open_page(database: SqlDatabase, given: Record<string, unknown>, conversation_id: string, preloaded?: Map<string, string>): OpenPageResult {
  const raw_page = typeof given.page === "string" ? given.page.trim().toLowerCase() : "";
  if (!open_page_pages.includes(raw_page as OpenPageKind)) {
    return { ok: false, text: `Tool error: page must be one of ${open_page_pages.join(", ")}.` };
  }
  const page = raw_page as OpenPageKind;
  const raw_id = typeof given.id === "string" ? given.id.trim() : "";

  if (page === "context") {
    const contexts = preloaded ?? context_name_map(database);
    if (!raw_id) {
      const target: PageTarget = { route: `#/context/${global_context_id}`, label: contexts.get(global_context_id) ?? "Global" };
      return { ok: true, target, text: `Opened ${target.label} (${target.route}).` };
    }
    const found = find_context(contexts, raw_id);
    if (!found) return { ok: false, text: `Tool error: no node found matching "${raw_id}".` };
    const target: PageTarget = { route: `#/context/${encodeURIComponent(found.id)}`, label: found.name };
    return { ok: true, target, text: `Opened ${target.label} (${target.route}).` };
  }

  if (page === "working-memory") {
    const focus = raw_id || conversation_id;
    const target: PageTarget = { route: focus ? `#/working-memory/${encodeURIComponent(focus)}` : "#/working-memory", label: "Working memory" };
    return { ok: true, target, text: `Opened ${target.label} (${target.route}).` };
  }

  if (page === "blueprint") {
    const target: PageTarget = raw_id ? { route: `#/blueprint/${encodeURIComponent(raw_id)}`, label: "Blueprint" } : { route: "#/blueprints", label: "Blueprints" };
    return { ok: true, target, text: `Opened ${target.label} (${target.route}).` };
  }

  if (page === "graph" || page === "notes" || page === "guidance" || page === "jobs") {
    let focus = raw_id;
    let label = static_page_labels[page];
    if (focus && (page === "graph" || page === "notes")) {
      const found = find_context(preloaded ?? context_name_map(database), focus);
      if (found) {
        focus = found.id;
        label = `${static_page_labels[page]}: ${found.name}`;
      }
    }
    const target: PageTarget = { route: focus ? `#/${page}/${encodeURIComponent(focus)}` : `#/${page}`, label };
    return { ok: true, target, text: `Opened ${target.label} (${target.route}).` };
  }

  const target: PageTarget = { route: `#/${page}`, label: static_page_labels[page] };
  return { ok: true, target, text: `Opened ${target.label} (${target.route}).` };
}

// ── Deterministic Auto-Follow Resolver ───────────────────────────────────────

function flatten_calls(calls: readonly ToolCallRecord[]): ToolCallRecord[] {
  const flat: ToolCallRecord[] = [];
  for (const call of calls) {
    flat.push(call);
    if (call.calls && call.calls.length > 0) flat.push(...flatten_calls(call.calls));
  }
  return flat;
}

const direct_read_context_tools = new Set(["list_node_items", "get_node_path"]);
const mutated_context_tools = new Set(["add_node", "rename_node", "move_node", "merge_nodes", "archive_node", "add_node_parent", "add_item", "move_item", "remove_item", "add_item_to_contexts", "set_item_note"]);

function extract_json_ids(text: string): string[] {
  const ids: string[] = [];
  const trimmed = text.replace(/<\/?untrusted-data>/g, "").trim();
  const start = trimmed.search(/[{[]/);
  if (start === -1) return ids;
  try {
    const parsed: unknown = JSON.parse(trimmed.slice(start));
    const visit = (value: unknown) => {
      if (Array.isArray(value)) {
        for (const item of value) visit(item);
      } else if (value && typeof value === "object") {
        const record = value as Record<string, unknown>;
        if (typeof record.id === "string") ids.push(record.id);
        for (const key of ["nodes", "children", "path", "contexts"]) {
          if (Array.isArray(record[key])) visit(record[key]);
        }
      }
    };
    visit(parsed);
  } catch {
    // Result had trailing text or was not JSON; ignore safely.
  }
  return ids;
}

// Picks the single most relevant CODEX page for a completed assistant reply from its tool calls and text.
export function resolve_reply_page(database: SqlDatabase, tool_calls: readonly ToolCallRecord[], reply_text: string, conversation_id = "", preloaded?: Map<string, string>): PageTarget | null {
  const flat = flatten_calls(tool_calls);
  if (flat.length === 0) return null;

  const contexts = preloaded ?? context_name_map(database);

  // 1. An explicit open_page call that succeeded always wins (last call if called more than once).
  for (let i = flat.length - 1; i >= 0; i -= 1) {
    const call = flat[i]!;
    if (call.name === open_page_tool.name && !call.is_error && call.outcome === "ran") {
      const opened = engine_open_page(database, call.arguments, conversation_id, contexts);
      if (opened.ok) return opened.target;
    }
  }

  // 2. Any staged proposal waiting for approval points the user straight to the Inbox.
  if (flat.some((call) => call.outcome === "proposed")) {
    return { route: "#/inbox", label: "Inbox" };
  }

  // 3. Collect touched node/context IDs and secondary page fallbacks from the turn's tool calls.
  const all_context_ids = new Set<string>();
  const direct_read_ids: string[] = [];
  const mutated_ids: string[] = [];
  let fallback_page: PageTarget | null = null;

  const note_context = (id: unknown, bucket: "all" | "read" | "mutated") => {
    if (typeof id !== "string" || !id || id === global_context_id || !contexts.has(id)) return;
    all_context_ids.add(id);
    if (bucket === "read") direct_read_ids.push(id);
    if (bucket === "mutated") mutated_ids.push(id);
  };

  for (const call of flat) {
    if (call.is_error) continue;
    const args = call.arguments ?? {};

    if (direct_read_context_tools.has(call.name)) {
      note_context(args.id, "read");
    }
    if (mutated_context_tools.has(call.name)) {
      note_context(args.context_id, "mutated");
      note_context(args.id, "mutated");
      note_context(args.into_id, "mutated");
      note_context(args.to_context_id, "mutated");
      if (Array.isArray(args.context_ids)) {
        for (const each of args.context_ids) note_context(each, "mutated");
      }
      if (call.name === "add_node") {
        for (const id of extract_json_ids(call.result)) note_context(id, "mutated");
      }
    }
    if (call.name === "list_nodes" || call.name === "get_node_path") {
      note_context(args.parent_id, "all");
      for (const id of extract_json_ids(call.result)) note_context(id, "all");
    }

    if (call.name.includes("blueprint")) {
      const id = typeof args.id === "string" && args.id.trim() ? args.id.trim() : "";
      fallback_page = id ? { route: `#/blueprint/${encodeURIComponent(id)}`, label: "Blueprint" } : { route: "#/blueprints", label: "Blueprints" };
    } else if (call.name.includes("job")) {
      fallback_page = { route: "#/jobs", label: "Jobs" };
    } else if (call.name.includes("guidance")) {
      fallback_page = { route: "#/guidance", label: "Guidance" };
    } else if (call.name === "list_entries" || call.name === "get_entry" || call.name === "add_entry" || call.name === "update_entry" || call.name === "link_entries") {
      fallback_page = { route: "#/notes", label: "Notes" };
    }
  }

  // 4. Prefer a touched non-global context explicitly named in the reply (earliest mention wins, then mutated > read > longer name).
  const lower_reply = reply_text.toLowerCase();
  if (all_context_ids.size > 0 && lower_reply) {
    const mutated_set = new Set(mutated_ids);
    const read_set = new Set(direct_read_ids);
    const matches: { id: string; name: string; pos: number; tier: number }[] = [];
    for (const id of all_context_ids) {
      const name = contexts.get(id)!;
      const pos = lower_reply.indexOf(name.toLowerCase());
      if (pos !== -1) {
        const tier = mutated_set.has(id) ? 2 : read_set.has(id) ? 1 : 0;
        matches.push({ id, name, pos, tier });
      }
    }
    if (matches.length > 0) {
      matches.sort((a, b) => a.pos - b.pos || b.tier - a.tier || b.name.length - a.name.length);
      const best = matches[0]!;
      return { route: `#/context/${encodeURIComponent(best.id)}`, label: best.name };
    }
  }

  // 5. Fallback: last mutated context, else last directly inspected context, else secondary page.
  const fallback_context = mutated_ids.at(-1) ?? direct_read_ids.at(-1);
  if (fallback_context) {
    return { route: `#/context/${encodeURIComponent(fallback_context)}`, label: contexts.get(fallback_context)! };
  }
  return fallback_page;
}

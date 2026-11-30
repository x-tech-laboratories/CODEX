// A client of an app's standard item calls reached as MCP tools: the same ItemClient X-App's item_client gives over
// REST, made from any way of calling one tool by name and reading its text back, so a connection at an address and a
// local command read alike. Kept to this file so it can move into X-App unchanged.

// ── Imports ──────────────────────────────────────────────────────────────────

import { ItemCallMissing, type ItemCallName, type ItemClient } from "@x-tech-laboratories/x-app/item_client";
import type { Item, ItemChange, ItemKind, ItemText } from "@x-tech-laboratories/x-app/items";

// ── Calls ────────────────────────────────────────────────────────────────────

// The four item calls every app answers, which make a connection a source of items.
export const item_call_names = ["list_item_kinds", "search_items", "get_items", "list_item_changes"] as const;

// The fifth, for kinds with text beyond their snippet; an app may leave it out.
export const item_text_call = "get_item_texts";

const every_item_call: ReadonlySet<string> = new Set([...item_call_names, item_text_call]);

// Whether a tool is one of the item calls, which a connection's collector answers rather than its tools.
export function is_item_call(name: string): boolean {
  return every_item_call.has(name);
}

// Whether the tools listed include the four item calls.
export function answers_item_calls(tools: { name: string }[]): boolean {
  const names = new Set(tools.map((tool) => tool.name));
  return item_call_names.every((name) => names.has(name));
}

// Each call's arguments by name, in the order the standard gives them.
const param_names: Record<ItemCallName, string[]> = {
  list_item_kinds: [],
  search_items: ["query", "limit"],
  get_items: ["ids"],
  list_item_changes: ["since", "limit"],
  get_item_texts: ["ids"],
};

// ── Client ───────────────────────────────────────────────────────────────────

export interface ItemToolCaller {
  // The app's name, for messages.
  name: string;
  // The tools the app listed, by name.
  tools: string[];
  // Runs one tool with its arguments by name and gives back its text; throws a plain error when it fails.
  call: (tool: string, args: Record<string, unknown>) => Promise<string>;
}

function is_item(value: unknown): value is Item {
  const item = value as Item | null;
  return typeof item?.id === "string" && item.id !== "" && typeof item.kind === "string";
}

function is_item_text(value: unknown): value is ItemText {
  const text = value as ItemText | null;
  return typeof text?.id === "string" && text.id !== "" && typeof text.text === "string" && typeof text.changed_at === "string";
}

// An ItemClient over the app's item calls as tools: ids sent a page at a time, get_item_texts null for an app that does
// not list it, and a call the app does not list named as missing.
export function mcp_item_client(caller: ItemToolCaller, options: { page_size?: number } = {}): ItemClient {
  const page_size = options.page_size ?? 100;
  const listed = new Set(caller.tools);

  async function call(method: ItemCallName, args: unknown[]): Promise<unknown> {
    if (!listed.has(method)) throw new ItemCallMissing(caller.name, method);
    const named = Object.fromEntries(param_names[method].flatMap((name, at) => (args[at] === undefined || args[at] === null ? [] : [[name, args[at]]])));
    const text = await caller.call(method, named);
    try {
      return JSON.parse(text);
    } catch {
      throw new Error(`${caller.name} does not answer the item calls: ${method} gave no JSON.`);
    }
  }

  async function listed_answer<Shape>(method: ItemCallName, args: unknown[], keep: (value: unknown) => value is Shape): Promise<Shape[]> {
    const answer = await call(method, args);
    if (!Array.isArray(answer)) throw new Error(`${caller.name} does not answer the item calls: ${method} gave no list.`);
    return answer.filter(keep);
  }

  async function paged<Shape>(method: ItemCallName, ids: string[], keep: (value: unknown) => value is Shape): Promise<Shape[]> {
    const unique = [...new Set(ids)];
    const found: Shape[] = [];
    for (let at = 0; at < unique.length; at += page_size) found.push(...(await listed_answer(method, [unique.slice(at, at + page_size)], keep)));
    return found;
  }

  return {
    list_item_kinds: () => listed_answer("list_item_kinds", [], (value): value is ItemKind => typeof (value as ItemKind | null)?.kind === "string"),
    search_items: (query, limit) => listed_answer("search_items", [query, limit], is_item),
    get_items: (ids) => paged("get_items", ids, is_item),
    list_item_changes: (since, limit) => listed_answer("list_item_changes", [since, limit], (value): value is ItemChange => typeof (value as ItemChange | null)?.id === "string" && typeof (value as ItemChange).changed_at === "string"),
    get_item_texts: async (ids) => (listed.has(item_text_call) ? paged("get_item_texts", ids, is_item_text) : null),
    call,
  };
}

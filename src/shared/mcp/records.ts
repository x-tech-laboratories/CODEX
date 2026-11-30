// The connections as the synced setting keeps them, their bearer tokens hidden from everything that reads settings and
// kept when a hidden one comes back. The apps the older item_sources setting held are read as connections at their MCP
// address, under the same ids so their items, marks and cursors stay theirs, until the connections are next written.

// ── Imports ──────────────────────────────────────────────────────────────────

import type { JsonSchema } from "@x-tech-laboratories/x-app/api_spec";
import type { McpToolRecord } from "@x-tech-laboratories/x-app/mcp_servers";
import { hidden_secret } from "@x-tech-laboratories/x-app/plugins";
import type { SqlDatabase } from "@x-tech-laboratories/x-app/sql";

import { read_setting, write_setting } from "../settings.ts";
import { item_call_names, item_text_call } from "../sources/mcp_items.ts";
import { item_sources_setting, type SourceKind } from "../sources/model.ts";
import { kinds_of, mcp_address_of, source_records } from "../sources/records.ts";
import { mcp_servers_setting, type McpServerRecord } from "./model.ts";

// ── Reading ──────────────────────────────────────────────────────────────────

const text_of = (value: unknown) => (typeof value === "string" ? value : "");
const texts_of = (value: unknown) => (Array.isArray(value) ? value.filter((each): each is string => typeof each === "string") : []);

function tools_of(value: unknown): McpToolRecord[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((each) => each && typeof each === "object" && typeof each.name === "string" && each.name !== "")
    .map((each) => ({
      name: String(each.name),
      description: text_of(each.description),
      read_only: each.read_only === true,
      input_schema: each.input_schema && typeof each.input_schema === "object" && !Array.isArray(each.input_schema) ? (each.input_schema as JsonSchema) : { type: "object", properties: {} },
    }));
}

// The list as stored, anything malformed left out.
export function server_records(value: unknown): McpServerRecord[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((each) => each && typeof each === "object" && typeof each.id === "string" && each.id !== "")
    .map((each) => ({
      id: each.id,
      name: text_of(each.name) || each.id,
      transport: each.transport === "stdio" ? "stdio" : "http",
      address: text_of(each.address),
      token: text_of(each.token),
      command: text_of(each.command),
      args: texts_of(each.args),
      variables: texts_of(each.variables),
      device: each.transport === "stdio" ? text_of(each.device) : "",
      enabled: each.enabled !== false,
      tools: tools_of(each.tools),
      ...(text_of(each.instructions) ? { instructions: text_of(each.instructions) } : {}),
      listed_at: text_of(each.listed_at),
      ...(Array.isArray(each.kinds) ? { kinds: kinds_of(each.kinds) } : {}),
    }));
}

// The item calls an app of the older setting answered, as tools, until its tools are listed.
function item_call_tools(kinds: SourceKind[]): McpToolRecord[] {
  const names = [...item_call_names, ...(kinds.some((each) => each.has_text) ? [item_text_call] : [])];
  return names.map((name) => ({ name, description: "", read_only: true, input_schema: { type: "object", properties: {} } }));
}

// The servers with the apps of the older item_sources setting taken in: one with the same id gains the app's kinds and
// item calls, any other becomes a connection at the app's MCP address answering the item calls, whose other tools are
// listed on its next refresh.
export function with_item_sources(servers: McpServerRecord[], apps: unknown): McpServerRecord[] {
  const merged = [...servers];
  for (const app of source_records(apps)) {
    const at = merged.findIndex((server) => server.id === app.id);
    const calls = item_call_tools(app.kinds);
    if (at >= 0) {
      const server = merged[at]!;
      const listed = new Set(server.tools.map((tool) => tool.name));
      merged[at] = { ...server, tools: [...server.tools, ...calls.filter((tool) => !listed.has(tool.name))], kinds: server.kinds ?? app.kinds };
    } else
      merged.push({ id: app.id, name: app.name, transport: "http", address: mcp_address_of(app.address), token: app.token, command: "", args: [], variables: [], device: "", enabled: true, tools: calls, listed_at: "", kinds: app.kinds });
  }
  return merged;
}

export function read_servers(database: SqlDatabase): McpServerRecord[] {
  return with_item_sources(server_records(read_setting(database, mcp_servers_setting)), read_setting(database, item_sources_setting));
}

// Writes the connections, the older apps among them, and empties the older setting.
export function write_servers(database: SqlDatabase, servers: McpServerRecord[]): void {
  write_setting(database, mcp_servers_setting, servers);
  if (source_records(read_setting(database, item_sources_setting)).length > 0) write_setting(database, item_sources_setting, []);
}

// ── Secrets ──────────────────────────────────────────────────────────────────

// The list with every token that is set replaced by the hidden mark, for the page and other programs to read.
export function hide_server_tokens(value: unknown): unknown {
  return Array.isArray(value) ? value.map((each) => (each && typeof each === "object" && typeof each.token === "string" && each.token !== "" ? { ...each, token: hidden_secret } : each)) : value;
}

// A list sent back with hidden tokens keeps the tokens stored for the same servers.
export function keep_server_tokens(stored: unknown, incoming: unknown): unknown {
  if (!Array.isArray(incoming)) return incoming;
  const tokens = new Map(server_records(stored).map((server) => [server.id, server.token]));
  return incoming.map((each) => (each && typeof each === "object" && each.token === hidden_secret ? { ...each, token: tokens.get(each.id) ?? "" } : each));
}

// The shapes the connections feature hands the page and other programs: each connection the user added, an MCP server
// reached over streamable HTTP or started as a local command over stdio, with the tools it listed and, when those
// include the standard item calls, the kinds of item it brings. The page imports only these.

// ── Imports ──────────────────────────────────────────────────────────────────

import type { McpServerTarget, McpToolRecord, McpTransport } from "@x-tech-laboratories/x-app/mcp_servers";
import type { PluginManifest } from "@x-tech-laboratories/x-app/plugins";

import { app_info } from "../collectors/collector.ts";
import type { ConnectionItems, SourceKind } from "../sources/model.ts";

// ── Names ────────────────────────────────────────────────────────────────────

// The synced setting holding the servers, one of the settings only the user may change.
export const mcp_servers_setting = "mcp_servers";

export const mcp_plugin_id = "codex.mcp";

export const mcp_manifest: PluginManifest = {
  id: mcp_plugin_id,
  name: "Connections' tools",
  version: app_info.version,
  app: app_info.id,
  description: "Offers the assistant the tools of the connections you add below, each a tool plugin of its own with its own marks.",
};

// The id each server's tools are provided under, which is their namespace: mcp_<id>__<tool>.
export function mcp_provider_of(server_id: string): string {
  return `mcp_${server_id}`;
}

// The key its marks and tool choices are kept under, as for any tool plugin.
export function mcp_key_of(server_id: string): string {
  return `${mcp_plugin_id}/${mcp_provider_of(server_id)}`;
}

// ── Servers ──────────────────────────────────────────────────────────────────

// A server as CODEX keeps it: X-App's McpServerTarget with every field filled, and what CODEX adds.
export interface McpServerRecord extends McpServerTarget {
  id: string;
  name: string;
  transport: McpTransport;
  // For http: the address it answers at, and a bearer token, empty for none.
  address: string;
  token: string;
  // For stdio: the program started, without a shell, its arguments, and the names of CODEX's own environment
  // variables passed to it.
  command: string;
  args: string[];
  variables: string[];
  // For stdio: the id of the device that added it, the only one that starts it; empty for http, and for a server
  // added before CODEX recorded it, which starts nowhere until it is moved to a device.
  device: string;
  enabled: boolean;
  tools: McpToolRecord[];
  // What the server said of how to use it when its tools were last listed, its own words; left out for nothing.
  instructions?: string;
  // When its tools were last listed.
  listed_at: string;
  // What list_item_kinds answered when its tools were last listed, when they include the standard item calls; left out
  // for a server that does not answer them.
  kinds?: SourceKind[];
}

// What the page sends to add or change a server; a token left null keeps the one stored.
export interface McpServerFields {
  name: string;
  transport: McpTransport;
  address?: string;
  token?: string | null;
  command?: string;
  args?: string[];
  variables?: string[];
  enabled?: boolean;
}

export interface McpServerSummary {
  id: string;
  name: string;
  transport: McpTransport;
  address: string;
  has_token: boolean;
  command: string;
  args: string[];
  variables: string[];
  enabled: boolean;
  tools: { name: string; description: string; read_only: boolean }[];
  listed_at: string;
  // The key its marks and tool choices are kept under.
  key: string;
  // Its tools count as sending their arguments outside this machine.
  sends_outside: boolean;
  // Whether it runs on this device: always for http, and for stdio only on the device that added it.
  runs_here: boolean;
  // For stdio: the id of the device it runs on, empty when none was recorded, and its name, empty when not known here.
  device: string;
  device_name: string;
  // What it brings as a source of items, when its tools include the standard item calls; null for none.
  items: ConnectionItems | null;
}

// What the user confirms to move a local server to this device: the program and its arguments, as they were shown.
export interface McpCommandConfirmation {
  command: string;
  args: string[];
}

// ── Where it runs ────────────────────────────────────────────────────────────

// Whether a server may be started or reached from the device given: one at an address from anywhere, a local command
// only on the device that added it.
export function runs_on(server: Pick<McpServerRecord, "transport" | "device">, device_id: string): boolean {
  return server.transport === "http" || (server.device !== "" && server.device === device_id);
}

// How the store reaches MCP servers: a connector set once where the store runs, since starting a local server needs
// Node, which this folder may not import.

// ── Imports ──────────────────────────────────────────────────────────────────

import type { McpListing } from "@x-tech-laboratories/x-app/mcp_servers";

import { host_part } from "../host.ts";
import type { McpServerRecord } from "./model.ts";

// ── Connector ────────────────────────────────────────────────────────────────

export interface McpConnector {
  // The tools the server lists now, with its instructions; throws a plain error when it cannot be reached or does not answer.
  list_tools(server: McpServerRecord): Promise<McpListing>;
  // Runs one tool and answers with its text; throws a plain error when the tool or the server fails.
  call_tool(server: McpServerRecord, name: string, args: Record<string, unknown>, signal: AbortSignal): Promise<string>;
  // Closes the connection to one server, or to every server, stopping a local one.
  forget(server_id?: string): Promise<void>;
}

export function mcp_connector(): McpConnector {
  return host_part("mcp", "MCP servers are reached");
}

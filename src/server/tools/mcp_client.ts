// The store's connector to MCP servers: one X-App MCP client, named CODEX, keeping a connection per server while used.

// ── Imports ──────────────────────────────────────────────────────────────────

import { create_mcp_client } from "@x-tech-laboratories/x-app/server/mcp_client";

import { app_info } from "../../shared/collectors/collector.ts";
import type { McpConnector } from "../../shared/mcp/connector.ts";

// ── Connector ────────────────────────────────────────────────────────────────

export const mcp_client = create_mcp_client({ name: "CODEX", version: app_info.version });

export const node_mcp_connector: McpConnector = mcp_client;

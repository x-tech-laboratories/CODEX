// What the host CODEX's store runs in, the web server or the desktop daemon, hands the store: the assistant's runs,
// the jobs, the maintenance, the search index, the MCP connector, the declared configuration and the plugins. The
// host sets each part once as it starts it and clears it as it stops; the store reads them here.

// ── Imports ──────────────────────────────────────────────────────────────────

import type { ContextPlugin } from "./collectors/host.ts";
import type { AssistantHost } from "./conversations/host.ts";
import type { DeclaredSource } from "./declared/current.ts";
import type { JobHost } from "./jobs/runner.ts";
import type { MaintenanceHost } from "./maintenance/loop.ts";
import type { McpConnector } from "./mcp/connector.ts";
import type { IndexHost } from "./search/indexer.ts";

// ── Host ─────────────────────────────────────────────────────────────────────

export interface CodexHost {
  assistant: AssistantHost | null;
  jobs: JobHost | null;
  maintenance: MaintenanceHost | null;
  index: IndexHost | null;
  mcp: McpConnector | null;
  declared: DeclaredSource | null;
  // The plugins every host starts, bundled and from the plugins folder.
  plugins: ContextPlugin[];
}

const nothing: CodexHost = { assistant: null, jobs: null, maintenance: null, index: null, mcp: null, declared: null, plugins: [] };

let current: CodexHost = nothing;

// Sets the parts given, leaving the rest; null takes a part away.
export function use_host(parts: Partial<CodexHost>): void {
  current = { ...current, ...parts };
}

// Takes every part away, as a test does between cases.
export function clear_host(): void {
  current = nothing;
}

export function host(): Readonly<CodexHost> {
  return current;
}

// Where the assistant's runs live, so a run started by a call can outlive it and stream to open pages.
export function assistant_host(): AssistantHost {
  return host_part("assistant", "The assistant runs");
}

// How the store reaches MCP servers, which needs Node to start a local one.
export function mcp_connector(): McpConnector {
  return host_part("mcp", "MCP servers are reached");
}

// One part, or a plain error saying it runs only where the store does.
export function host_part<Part extends Exclude<keyof CodexHost, "plugins">>(part: Part, what: string): NonNullable<CodexHost[Part]> {
  const found = current[part];
  if (!found) throw new Error(`${what} only where the store runs: on the server or in the desktop app's daemon.`);
  return found as NonNullable<CodexHost[Part]>;
}

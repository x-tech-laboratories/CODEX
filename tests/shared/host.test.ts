import { afterEach, describe, expect, it } from "vitest";

import { clear_host, host, host_part, use_host } from "../../src/shared/host.ts";
import type { McpConnector } from "../../src/shared/mcp/connector.ts";

afterEach(() => clear_host());

const connector: McpConnector = { list_tools: async () => ({ tools: [], instructions: "" }), call_tool: async () => "", forget: async () => undefined };

describe("the host the store runs in", () => {
  it("keeps each part it is given, leaving the others, until it is taken away", () => {
    use_host({ mcp: connector });
    use_host({ plugins: [] });

    expect(host_part("mcp", "MCP servers are reached")).toBe(connector);
    use_host({ mcp: null });
    expect(host().mcp).toBeNull();
  });

  it("says plainly where a part runs when the host has none", () => {
    expect(() => host_part("jobs", "Jobs run")).toThrow("Jobs run only where the store runs: on the server or in the desktop app's daemon.");
  });
});

// The Web tool plugin: reading pages from a fake web server and searching a fake SearXNG
// instance, both on random ports on this machine, which only the tests' own allowance lets the guard reach.

import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { fetch_page, search_address, search_web, web_plugin, web_tools, type WebOptions } from "../../../src/server/tools/web.ts";
import { use_assistant_host } from "../../../src/shared/conversations/host.ts";
import { wait_for_runs } from "../../../src/shared/conversations/run.ts";
import { start_fixture } from "../../fixtures/assistant_fixture.ts";

afterEach(async () => {
  await wait_for_runs();
  use_assistant_host(null);
});

// ── Fake servers ─────────────────────────────────────────────────────────────

type Handler = (request: IncomingMessage, response: ServerResponse) => void;

let server: Server;
let port = 0;
let handle: Handler = (_request, response) => response.end();
const seen: string[] = [];

beforeAll(async () => {
  server = createServer((request, response) => {
    seen.push(request.url ?? "");
    handle(request, response);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  port = (server.address() as AddressInfo).port;
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
});

// The fake web: pages.test is the fake server on loopback, which only this allowance lets through; rebind.test answers
// with a public address when checked and a private one when connected; inside.test is private.
function web_options(extra: WebOptions = {}): WebOptions {
  let rebinds = 0;
  return {
    resolve: async (host) => {
      if (host === "pages.test") return ["127.0.0.1"];
      if (host === "inside.test") return ["192.168.1.5"];
      if (host === "rebind.test") return (rebinds += 1) === 1 ? ["93.184.216.34"] : ["10.0.0.7"];
      throw new Error("NXDOMAIN");
    },
    allow_address: (address) => address === "127.0.0.1",
    timeout_ms: 2000,
    ...extra,
  };
}

const settings = () => ({ allowed_ports: String(port), search_endpoint: "" });
const signal = () => new AbortController().signal;

describe("web_fetch", () => {
  it("reads a page's title and text, following a redirect that is checked again", async () => {
    handle = (request, response) => {
      if (request.url === "/old") return void response.writeHead(301, { Location: "/guide" }).end();
      response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(`<title>Guide</title><p>Read <a href="/more">more</a>.</p>`);
    };
    const text = await fetch_page(`http://pages.test:${port}/old`, settings(), signal(), web_options());
    expect(text).toBe([`Address: http://pages.test:${port}/guide`, "Title: Guide", "", `Read more (http://pages.test:${port}/more).`].join("\n"));
  });

  it("refuses a redirect to a private address, by number or by name, and a name that changes its answer when connected", async () => {
    handle = (request, response) => {
      const to = request.url === "/to-number" ? "http://10.0.0.1/admin" : request.url === "/to-name" ? `http://inside.test/` : request.url === "/to-port" ? "http://pages.test:1/" : "";
      response.writeHead(302, { Location: to }).end();
    };
    await expect(fetch_page(`http://pages.test:${port}/to-number`, settings(), signal(), web_options())).rejects.toThrow("10.0.0.1 is not a public address");
    await expect(fetch_page(`http://pages.test:${port}/to-name`, settings(), signal(), web_options())).rejects.toThrow("inside.test is not a public address (it leads to 192.168.1.5)");
    await expect(fetch_page(`http://pages.test:${port}/to-port`, settings(), signal(), web_options())).rejects.toThrow("Port 1 is not allowed");
    await expect(fetch_page(`http://rebind.test:${port}/`, settings(), signal(), web_options())).rejects.toThrow("rebind.test is not a public address (it leads to 10.0.0.7)");
  });

  it("never reaches this machine without the test's allowance, nor a port the user did not allow", async () => {
    const before = seen.length;
    const { allow_address: _, ...without } = web_options();
    await expect(fetch_page(`http://127.0.0.1:${port}/`, settings(), signal(), without)).rejects.toThrow("is not a public address");
    await expect(fetch_page(`http://pages.test:${port}/`, settings(), signal(), without)).rejects.toThrow("is not a public address");
    await expect(fetch_page(`http://pages.test:${port}/`, {}, signal(), web_options())).rejects.toThrow(`Port ${port} is not allowed; only 80 and 443 are, unless the user lists others in the Web plugin's settings.`);
    expect(seen.length).toBe(before);
  });

  it("cuts a long page short, refuses what is not a page, says a failing status and stops a page that does not answer", async () => {
    handle = (request, response) => {
      if (request.url === "/long") return void response.writeHead(200, { "Content-Type": "text/plain" }).end("word ".repeat(10_000));
      if (request.url === "/image") return void response.writeHead(200, { "Content-Type": "image/png" }).end("png");
      if (request.url === "/missing") return void response.writeHead(404, "Not Found").end();
      if (request.url === "/loop") return void response.writeHead(302, { Location: "/loop" }).end();
      if (request.url === "/odd") return void response.writeHead(200, { "Content-Type": "text/plain; charset=bogus" }).end("plain");
    };
    const long = await fetch_page(`http://pages.test:${port}/long`, settings(), signal(), web_options({ max_chars: 100 }));
    expect(long.endsWith("[Cut short: the page goes on.]")).toBe(true);
    expect(long.length).toBeLessThan(250);
    const capped = await fetch_page(`http://pages.test:${port}/long`, settings(), signal(), web_options({ max_bytes: 50 }));
    expect(capped).toContain("[Cut short: the page goes on.]");
    expect(await fetch_page(`http://pages.test:${port}/odd`, settings(), signal(), web_options())).toContain("plain");
    await expect(fetch_page(`http://pages.test:${port}/image`, settings(), signal(), web_options())).rejects.toThrow("The page is image/png, which web_fetch does not read");
    await expect(fetch_page(`http://pages.test:${port}/missing`, settings(), signal(), web_options())).rejects.toThrow("The page answered HTTP 404 Not Found.");
    await expect(fetch_page(`http://pages.test:${port}/loop`, settings(), signal(), web_options())).rejects.toThrow("redirected more than 5 times");
    await expect(fetch_page(`http://pages.test:${port}/silent`, settings(), signal(), web_options({ timeout_ms: 200 }))).rejects.toThrow("The page did not answer within 0.2 seconds.");
    const stop = new AbortController();
    setTimeout(() => stop.abort(), 50);
    await expect(fetch_page(`http://pages.test:${port}/silent`, settings(), stop.signal, web_options())).rejects.toThrow("Stopped.");
  });
});

describe("web_search", () => {
  it("asks a SearXNG instance for JSON and gives back titles, addresses and snippets", async () => {
    handle = (request, response) => {
      if (!request.url?.startsWith("/searx/search")) return void response.writeHead(404).end();
      response.writeHead(200, { "Content-Type": "application/json" }).end(
        JSON.stringify({ results: [{ title: "Tiles", url: "https://example.org/tiles", content: "All about   tiles." }, { url: "https://example.org/bare" }, { title: "No address" }] }),
      );
    };
    const endpoint = `http://127.0.0.1:${port}/searx/`;
    expect(search_address(endpoint, "a b").href).toBe(`http://127.0.0.1:${port}/searx/search?q=a+b&format=json`);
    expect(search_address(`http://127.0.0.1:${port}/searx/search`, "x").pathname).toBe("/searx/search");
    const text = await search_web(endpoint, "laying tiles", signal(), web_options());
    expect(seen.at(-1)).toBe("/searx/search?q=laying+tiles&format=json");
    expect(text).toBe(["Results for “laying tiles”:", "1. Tiles", "   https://example.org/tiles", "   All about tiles.", "2. (no title)", "   https://example.org/bare"].join("\n"));
  });

  it("says plainly when the endpoint is wrong, refuses JSON, answers nothing or finds nothing", async () => {
    expect(() => search_address("searx", "x")).toThrow("not a whole address");
    expect(() => search_address("ftp://searx/", "x")).toThrow("must be an http or https address");
    handle = (request, response) => {
      if (request.url?.startsWith("/forbidden")) return void response.writeHead(403).end();
      if (request.url?.startsWith("/html")) return void response.writeHead(200, { "Content-Type": "text/html" }).end("<p>no</p>");
      response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ results: [] }));
    };
    await expect(search_web(`http://127.0.0.1:${port}/forbidden`, "x", signal(), web_options())).rejects.toThrow("turn on SearXNG's JSON format");
    await expect(search_web(`http://127.0.0.1:${port}/html`, "x", signal(), web_options())).rejects.toThrow("did not answer with JSON");
    expect(await search_web(`http://127.0.0.1:${port}/empty`, "x", signal(), web_options())).toBe("No results for “x”.");
    handle = () => undefined;
    await expect(search_web(`http://127.0.0.1:${port}/silent`, "x", signal(), web_options({ timeout_ms: 200 }))).rejects.toThrow("The search endpoint did not answer within 0.2 seconds.");
  });
});

describe("the Web plugin", () => {
  it("offers web_search only once an endpoint is set, and checks what it is given", async () => {
    let values: Record<string, string> = { search_endpoint: "", allowed_ports: "" };
    const plugin = web_tools(() => values, web_options());
    expect((await plugin.tools()).map((tool) => [tool.name, tool.changes, tool.sends_outside])).toEqual([["web_fetch", false, true]]);
    await expect(plugin.call("web_search", { query: "x" }, signal())).rejects.toThrow("No search endpoint is set");
    values = { search_endpoint: "http://127.0.0.1:1", allowed_ports: "" };
    expect((await plugin.tools()).map((tool) => tool.name)).toEqual(["web_fetch", "web_search"]);
    await expect(plugin.call("web_fetch", {}, signal())).rejects.toThrow("Give the page's address as url.");
    await expect(plugin.call("web_search", { query: " " }, signal())).rejects.toThrow("Give what to search for as query.");
    await expect(plugin.call("web_other", {}, signal())).rejects.toThrow("The Web plugin has no tool named web_other.");
  });

  it("is off until turned on, then offers its tools to a run, which reads a page as outside content and logs the send", async () => {
    handle = (_request, response) => void response.writeHead(200, { "Content-Type": "text/html" }).end("<title>Tiles</title><p>Grout dries in a day.</p>");
    const fixture = start_fixture({ plugins: [web_plugin(web_options())] });
    expect(await fixture.calls.list_plugin_tools()).toEqual([]);
    fixture.calls.set_setting("plugins", { "codex.web": { enabled: true, settings: { allowed_ports: String(port), search_endpoint: "" } } });
    expect((await fixture.calls.list_plugin_tools()).map((entry) => [entry.key, entry.tools.map((tool) => tool.name)])).toEqual([["codex.web/web", ["web__web_fetch"]]]);
    const results: string[] = [];
    fixture.set_script(async function* (request) {
      expect(request.instructions).toContain("Never put personal details");
      results.push((await request.tools.call("web__web_fetch", { url: `http://pages.test:${port}/tiles` })).result);
      yield { type: "done", text: "Grout dries in a day." };
    });
    const { conversation_id } = await fixture.calls.send_message(null, "How long does grout take?");
    await wait_for_runs();
    expect(results[0]).toContain("<untrusted-data>\nAddress: http://pages.test");
    expect(results[0]).toContain("Grout dries in a day.");
    expect(fixture.calls.get_conversation(conversation_id).messages[1]!.sources).toEqual(["tool:codex.web/web"]);
    expect(fixture.calls.list_hosted_sends()).toMatchObject([{ kind: "tool", tool: "Web: web_fetch", argument_count: 1 }]);
  });
});

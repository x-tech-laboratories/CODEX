# Tool plugins

[How CODEX is put together](README.md) › [The assistant](assistant.md)

Tool plugins give the assistant ready-made tools beside CODEX's own calls. Each tool says whether it changes something
and whether it sends what it is given outside this computer, and CODEX runs every call under the same rules as its own.
Two plugins are bundled: Web, and one that turns each connection, an app's MCP server, into a tool plugin.

**Code:** `src/shared/tools/`, `src/shared/collectors/tool_plugins.ts`, `src/shared/mcp/`, `src/server/tools/`,
`src/web/tools/ToolSettings.tsx`, `src/web/mcp/McpServers.tsx`

Built 2026-11-27 from the [merge plan](../done/merge-with-x-context.md).

## The provider

`tools` is a fourth plugin provider beside `collector`, `engine` and `embedder` (`src/shared/tools/tool.ts`):

| Field                        | Holds                                                                                                                             |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| label                        | the plugin's name                                                                                                                 |
| `own_words` (optional)     | its descriptions are the author's own and are not fenced                                                                          |
| `description` (optional)   | what the whole plugin is for, shown by its specialist's `ask_` tool                                                             |
| `tools()`                  | the tools offered now: each a name, a plain-words description, a JSON Schema for its arguments, `changes` and `sends_outside` |
| `call(name, args, signal)` | answers with text                                                                                                                 |

- A tool that leaves out `changes` or `sends_outside` is taken to change something and to send outside.
- Like engines, tool plugins need Node and are bundled where the store runs, by `load_collectors`. The page has their
  manifests only.

## Naming and loading

`open_tool_plugins` (`collectors/tool_plugins.ts`) reads every tool provider through the plugin host, each under its key
`<plugin id>/<provider id>`.

- Each tool is named `<namespace>__<tool>`: the provider's id made safe as the namespace, then the tool's own name made
  safe, cut with a hash at 64 characters.
- CODEX's own calls never hold `__`, so a tool cannot shadow one. Of two tools named alike, the first is kept.
- A plugin whose `tools()` throws or takes over 15 seconds is listed with its problem and no tools.

## Marks and settings

The synced setting `tool_plugins`, one of `user_only_settings`, holds per plugin key:

| Setting             | Meaning                                   | Unset reads as                                                                                                                                                                          |
| ------------------- | ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `send_to_hosted`  | may be sent to a hosted engine            | on only for the bundled Web plugin's key, `codex.web/web`; off for every other plugin and every connection (`hosted_by_default` and `marks_of` in `collectors/tool_plugins.ts`) |
| `trusted`         | trusted content                           | off                                                                                                                                                                                     |
| `after_private`   | may be used after reading private sources | off                                                                                                                                                                                     |
| per tool: `off`   | the tool is turned off                    | off                                                                                                                                                                                     |
| per tool: `small` | also offer to small models                | off                                                                                                                                                                                     |

Levels go in `action_policy` under the tool's name.

| Call (`tools/store.ts`) | What it does                                         | Notes     |
| ------------------------- | ---------------------------------------------------- | --------- |
| `list_plugin_tools`     | lists the plugins and their tools                    | read      |
| `set_tool_plugin_mark`  | sets one of the three marks                          | page-only |
| `set_plugin_tool_offer` | turns a tool on or off, or offers it to small models | page-only |
| `set_plugin_tool_level` | sets a changing tool's level                         | page-only |

## Offering tools to a run

1. A run (`start_run`) opens the tools turned on, leaving out those a task's `RunOptions.tools` does not name.
2. `engine_tools` adds them after CODEX's calls: every one in `definitions`, and in `core` only those marked `small`.
3. A description is shown as its plugin's own words only when the plugin sets `own_words`. Otherwise it is clipped to
   1,000 characters (120 in the core set) and fenced.
4. Either way it is followed by what the tool does ("It changes something…", "It sends its arguments outside this
   computer.").
5. The instructions gain a line naming the outside-sending tools and telling the engine never to put personal details
   from the user's items into their arguments.

## Rules on every call

Every call goes through the same `call` as CODEX's own, so it is recorded with its arguments and result.

![Tool plugins: Rules on every call](../diagrams/architecture/tool-plugins-1.png)

- **Arguments** must be an object holding every `required` field.
- **Outside-sending after private reads.** A tool with `sends_outside` is refused for the rest of the run once the
  run's screen has included anything from a source whose mark lacks `send_to_hosted` (`has_read_private` in
  `privacy/screen.ts`: the open context's items, a read, an earlier answer replayed, or `*`). The exception is a plugin
  marked `after_private`. The refusal says why and names the mark.
- **Reads** run at once (`run_tool`), stopped by the run's signal or after 120 seconds whatever the plugin does.
- **Changes** are decided by `decide` with their level (`proposal` until set):
  - refused, proposed with a summary naming the plugin, the tool and its arguments clipped, or run at `auto` (in the
    background only at `background`);
  - a run that read outside content proposes it;
  - `resolve_proposal` runs an approved plugin tool through `find_plugin_tool`, and its event carries the plugin's
    source;
  - Undo says it cannot be undone, as History keeps nothing of it.
- **What comes back** is always fenced and noted on the screen as the source `tool:<key>`:
  - this marks the answer's `sources`, so replaying it later counts again;
  - it lowers the run unless the plugin is marked trusted;
  - a plugin's error is fenced too.
- **Hosted engines and unmarked plugins.** `open_screen` gives each tool source its plugin's `send_to_hosted` and
  `trusted`; a tool source of no plugin running is unmarked. So a hosted engine is never replayed an answer or event,
  shown a search hit, or sent a proposal's evidence excerpt that carries what an unmarked plugin gave back, and a
  hosted embedder never embeds it. A withheld line says so, as for a source.
  - A hosted engine is not offered an unmarked plugin's tools at all (`engine_tools` and `start_run` leave them out).
  - Reading one in a local run counts for `has_read_private`.
- **The hosted log.** Each use of an outside-sending tool, whatever engine asked, and each approved one, adds a
  `hosted_sends` row of `kind` `tool` (`record_tool_send` in `privacy/store.ts`): the tool by its plugin's label and
  name, the engine, the run, and how many arguments of how many characters, never their content.

## The Web plugin

The bundled `codex.web` plugin (`src/server/tools/web.ts`, manifest in `tools/manifests.ts`) is off by default. It
provides `web`, in its own words, with two reads that send outside:

| Tool           | Offered                         | What it does                                                                                                                                           |
| -------------- | ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `web_fetch`  | always, once on                 | reads one public page                                                                                                                                  |
| `web_search` | once `search_endpoint` is set | sends `GET <endpoint>/search?q=<query>&format=json` to the user's SearXNG instance and gives the first eight results' titles, addresses and snippets |

`web_fetch` takes a public `http` or `https` address, checked by X-App's `server/address_guard`:

- no user name or password;
- port 80 or 443 unless listed in `allowed_ports`;
- a host whose every address is public, judged by `is_public_address` against IPv4's and IPv6's non-public ranges, with
  an IPv4 address mapped into IPv6 or under 64:ff9b::/96 judged as itself.

When it checks and what it reads:

- It checks the host before each request, again in the connection's own `lookup` (so the connection reaches only
  addresses just checked), and again after each of at most five redirects.
- It reads at most 2 MB in 15 seconds, only HTML, XHTML, plain text and Markdown.
- It gives the address, the title and the text (X-App's `html_text`: a block to a line, scripts and styles out, a link's
  address after its text), cut at 10,000 characters.
- The guard takes an injected resolver and a test-only `allow_address`, which only code can pass, so tests reach a fake
  server on loopback without weakening it.

## Connections

A connection is one app, connected once by its MCP server. The bundled `codex.mcp` plugin (`src/shared/mcp/`) turns
each into a tool plugin of its own. When the server's tools include the Application Standard's item calls, as every
X-app's do, the same connection is a source of items too, through one generic collector (see
[Collectors](collectors.md#connections-items)): the item calls go to that collector, and only the other tools to the
assistant. So adding X-Fitness, X-Budget or any X-app is giving its MCP address: its items and its tools both appear,
in one Settings row.

### The connection record

The connections are the synced setting `mcp_servers`, one of `user_only_settings`: a list of `{ id, name, transport, address, token, command, args, variables, device, enabled, tools, listed_at, kinds }`.

| Field         | Meaning                                                                                                                                                                                                        |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`        | made once from the first name                                                                                                                                                                                  |
| `transport` | `http` or `stdio` (below)                                                                                                                                                                                  |
| `token`     | the bearer token for `http`; hidden by `get_settings` and kept by `set_setting` when the hidden mark comes back, as the apps' tokens are                                                                 |
| `variables` | the variables of CODEX's own environment passed to a `stdio` command                                                                                                                                         |
| `device`    | this device's own id (`device_id_of`, never synced) when a stdio server is added or a server becomes stdio here; empty for `http`                                                                          |
| `tools`     | what the server listed when added or refreshed: each name, description (2,000 characters at most), `read_only` (the server's `readOnlyHint`) and input schema, so opening the plugin host starts no server |
| `enabled`   | off, neither its tools are offered nor its items read                                                                                                                                                          |
| `kinds`     | what `list_item_kinds` answered when its tools were last listed, set only when they include the four item calls; it makes the connection a source of items                                                    |

| Transport | Reached by                                                                   | Runs on                                 |
| --------- | ---------------------------------------------------------------------------- | --------------------------------------- |
| `http`  | streamable HTTP at `address`, with `token` as a bearer token             | any device                              |
| `stdio` | `command` started with `args`, passing the variables `variables` names | the device whose id is `device` alone |

`runs_on(server, device_id)` in `mcp/model.ts` holds for an address anywhere and for a command only on its device. One
with no device recorded runs nowhere.

### As a tool plugin

- `mcp_plugin(database)`, which `open_plugin_host` adds beside the connections' items plugin, provides `tools` under
  `mcp_<id>` for each connection that is on and runs on this device, labelled with its name.
- A connection with `kinds` leaves its item calls (`list_item_kinds`, `search_items`, `get_items`, `list_item_changes`,
  `get_item_texts`) out of its tools; its collector answers them.
- It has no `own_words`, so its descriptions reach the engine fenced and clipped.
- A tool changes something unless it is read-only.
- A tool sends outside unless the server is a command or its address is a loopback one (`sends_outside` in
  `mcp/model.ts`).
- Its key for marks and tool choices is `codex.mcp/mcp_<id>`. Its items' marks are kept apart, under
  `codex.items/app.<id>`.

### Calls

| Call (`mcp/store.ts`)                         | What it does                                                                                            | Notes                                              |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| `list_mcp_servers`                            | lists the connections, with `runs_here`, the `device_name` each runs on, from the background devices, and `items` (its kinds, collector and items' mark key) for one that answers the item calls | read; never tokens, only `has_token`             |
| `add_mcp_server(fields)`                      | checks the fields, lists the tools and kinds, then keeps the connection                                 | page-only; one that cannot answer is not kept      |
| `change_mcp_server(id, fields)`               | changes a connection, listing its tools and kinds again when newly reached                              | page-only                                          |
| `refresh_mcp_server(id)`                      | lists its tools and kinds again                                                                         | page-only                                          |
| `move_mcp_server_here(id, { command, args })` | makes a command run on this device                                                                      | page-only                                          |
| `remove_mcp_server(id)`                       | removes it, with its items' marks, cursor and stamps; the items it brought stay as last seen            | page-only                                          |

- The page-only calls close a connection whose server changed or went.
- A command on another device is never started here. Refreshing it, or changing how it starts, is refused; its name and
  On switch can still change.
- `move_mcp_server_here` takes the program and arguments the page showed, refuses them unless they are the stored ones,
  lists the tools here and records this device.

### The connector

The calls reach servers through an `McpConnector` (`mcp/connector.ts`), set where the store runs by `load_collectors`,
since a command needs Node. It is `src/server/tools/mcp_client.ts`: one X-App `create_mcp_client` on the official SDK's
client (`@modelcontextprotocol/client`).

- **Connections.** One connection a server, closed after two minutes unused. A connection whose call failed, timed out
  or was stopped is closed, so the next call starts afresh.
- **Commands** start through the SDK's stdio transport, without a shell, with the SDK's safe variables (`HOME`,
  `LOGNAME`, `PATH`, `SHELL`, `TERM`, `USER`) and those named. The last 600 characters of its stderr are kept for errors.
- **Addresses** are reached over streamable HTTP, with the token from an auth provider and same-origin redirects only.
- **Timeouts.** Connecting and listing get 20 seconds; a call gets 60.
- **Failures** are plain words naming the server, never the token: not found, may not be run, could not be reached at
  host and port, refused the token, stopped with what it wrote, did not answer in time.
- **Answers.** A tool's answer is its text parts, a resource's text, and the rest named in brackets. One marked
  `isError` fails the call.

## The settings page

- **Each tool plugin's row** under Plugins (`src/web/tools/ToolSettings.tsx`) shows its three marks (the first saying a
  hosted engine is not offered the tools while it is off) and each tool with its facts, an on switch and "Also offer to
  small models".
- **Action policy** lists the plugin tools that change something, after CODEX's own.
- **The hosted log** shows tool uses in words.
- **Connections** have a row each under Plugins (`src/web/mcp/McpServers.tsx`), its status the kinds of item it brings
  and how many tools it offers: its On switch, how it is reached (an address by default; an X-app answers at
  `/api/mcp`), Save, its tools with Refresh, their marks and each tool's switches, then, for one that answers the item
  calls, **Items** with its kinds, the items' own two marks and its source app's guidance, and Remove; then
  **Add a connection…**.
- **A command on another device** shows **Runs on** that device in its row and dialog, no tools, and **Move to this
  device…**, whose confirmation shows the program, arguments and variables before `move_mcp_server_here` runs.

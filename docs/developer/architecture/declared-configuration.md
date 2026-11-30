# Declared configuration

[How CODEX is put together](../architecture.md)

A machine's own configuration, such as its NixOS config, can set CODEX up so it starts connected. Nothing declared is
stored or synced, secrets are only ever file paths, and the user cannot change a declared entry, except a declared
engine's model.

**Code:** `src/shared/declared/` (`model.ts`, `current.ts`), `src/server/declared.ts`, `src/shared/engines/choices.ts`,
`src/web/declared/declared.tsx`

```mermaid
flowchart LR
  Nix["programs.codex.declared"] --> File["declared.json"]
  File -- "read at start,<br/>watch_config on change" --> Read["read_declarations<br/>checks against manifests"]
  Read -- "problems" --> Page["get_declared_config<br/>page only"]
  Read --> Use["use_declared"]
  Secrets["Secret files"] -- "read_secret_from,<br/>each use" --> Use
  Use --> Plugins["Plugin host<br/>with_declared overlay"]
  Use --> Choice["find_engine · find_embedder"]
  Use --> MCP["codex.mcp<br/>cfg-#lt;id#gt; servers"]
```

Built 2026-11-27.

## What can be declared, and where

The file can declare engines, the embedder, the engine that answers, the X-Tasks and Trilium collectors, the Web plugin
and MCP servers, as JSON.

| Host                                            | File                                                                                                |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| The user's own desktop daemon                   | `/etc/codex/declared.json`                                                                        |
| A daemon on another profile (such as a dev run) | None: the window passes it an empty `CODEX_DECLARED_FILE`                                         |
| The server                                      | The file `CODEX_DECLARED_FILE` names, which the NixOS module's `programs.codex.declared` writes |

## Reading the file

`read_declarations` (`model.ts`) checks the file against the plugins' manifests:

- An entry's settings must be its manifest's and fit their fields.
- A secret field is taken only as `<key>_file`.
- An engine's or the embedder's key is taken only as `key_file`, never `api_key_command`.
- An MCP server gets the id `cfg-<id>`, so it never meets one the user added.
- What is wrong goes into `problems`, on the entry or the whole, and only that part is left out.

`keep_declared` reads the file at start, and with X-App `watch_config` when it changes. It then lists each declared MCP
server's tools in the background.

## Reading secrets

Where the store runs, `use_declared` (`current.ts`) sets the declarations and the reader of secret files,
`read_secret_from`:

- It reads the file, trimmed.
- It refuses one that is missing, unreadable, a folder, empty, or longer than a secret.
- It names the file and never its content.

## How each declared part is applied

### Plugins

The plugin host's storage lays each declared plugin over the stored records as it reads them (`with_declared`):

- the plugin is on, with its settings;
- each secret field is read from its file now;
- an empty `api_key_command` is set when it has a `key_file`.

Before it writes, it puts every declared plugin's record back as stored (`without_declared`). So a toggle or a settings
change never writes a declared value or a secret.

- A file that cannot be read leaves its field empty, and the plugin says it is not set up.
- An engine's or the embedder's key comes from `plugin_key`: the declared `key_file`, read for each run or batch, else
  the key command.
- A key file that cannot be read fails the run with its own plain words (`DeclaredKeyFailure`).

### A declared engine's model

The declared model is only the default.

- `set_engine_model` keeps the owner's choice for a declared engine in `job_device`, this device's own unsynced table
  (`engine_model:<plugin id>`, `src/shared/engines/choices.ts`).
- The plugin host's storage lays it over the declared `model` as it reads (`with_declared`'s `chosen_models`). So it
  holds from the next reply and after a restart.
- Choosing the declared model again, or an empty one, removes it.
- No other declared field can be overridden, and no declared option turns this on. The model's name only picks among
  what the declared endpoint serves with the declared key.

### Choices

| Finder            | Takes                                                                                                                                                                         |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `find_engine`   | The synced `engine` setting when the user has chosen one, else the declared engine (a lone declared engine when none is named). Answering lists it with every other engine. |
| `find_embedder` | The declared embedder over the synced setting                                                                                                                                 |

### A server linked to a collector

A declared MCP server may name the collector for the same app by its id: `collector`, such as `x-tasks` or `trilium`
(the NixOS module's `mcpServers.*.collector`).

- That field is the only link, never the address or the name.
- `open_collector_sources` gives the collector the server's tool key (`tools_key`, `codex.mcp/mcp_cfg-<id>`), and its
  specialist gets the server's tools (see [Specialists](specialists.md)).
- A collector named by a second server, or a value that is not a collector id, is a problem and links nothing.
- A server's own `collector` that names no running collector links nothing either, and the server keeps a specialist of
  its own.
- Servers the user adds in Settings carry no link.

### MCP servers

`codex.mcp` provides each declared server's tools beside the user's.

- Its record is made at each use, with the token read from its file (`server_record`), so a changed token reconnects.
- Its tools, as listed, are kept in memory on this device alone. `refresh_declared_mcp_server` lists them again.
- `change_mcp_server`, `remove_mcp_server`, `refresh_mcp_server` and `move_mcp_server_here` refuse a declared id.
- `list_mcp_servers` and `get_settings` never show one.
- Its tools are tool plugins like any other: marks, offers and levels in the synced `tool_plugins` and policy settings,
  off and at `proposal` until the user sets them.

### The page

| Call                            | What it does                                                                                                                                               | Notes     |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| `get_declared_config`         | Gives `declared_summary`: each entry's settings, which fields are read from files, the declared servers' tools and every problem, never a file's content | Page-only |
| `refresh_declared_mcp_server` | Lists a declared server's tools again                                                                                                                      | Page-only |

`src/web/declared/declared.tsx` shows, each marked "Set by this computer's configuration":

- a declared plugin's settings, read-only, in place of its controls;
- the declared engine and embedder in place of their choices;
- a row per declared MCP server, with Refresh and its tools' switches;
- the file's own problems, under Plugins.

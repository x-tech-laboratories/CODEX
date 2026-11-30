# The hosts

[How CODEX is put together](../architecture.md)

CODEX runs on the same base app as every other X-app. The base app handles the database, upgrades, sync and serving
calls; CODEX adds its own background services beside it.

**Code:** `src/app.ts`, `src/server/services.ts`, `src/shared/host.ts`, `tests/shared/layers.test.ts`

```mermaid
flowchart TB
  Store["store.ts"] --> L5["5: maintenance · inbox · items"]
  L5 --> L4["4: policy · conversations · mood · jobs · tools · graph · history"]
  L4 --> L3["3: privacy · search · blueprints · interests · mcp · sources · guidance"]
  L3 --> L2["2: contexts · declared · collectors · embedders · engines"]
  L2 --> L1["1: prompts"]
  L1 --> Base["Base modules<br/>host.ts · devices.ts · activity.ts · rows.ts · settings.ts"]
```

## What the base app does

X-App's base app runs CODEX from `src/app.ts` on every host: the server, the desktop daemon and window, and the page.
On each it:

- opens the database;
- backs it up before an upgrade;
- brings the store up to date;
- syncs it with the paired peers;
- serves its calls.

## What CODEX runs beside it

`codex_services` (`src/server/services.ts`) runs, on the server and in the daemon:

- the collectors;
- the declared configuration;
- the search index;
- the maintenance, with the refresh of the items among its jobs;
- the assistant's jobs;
- the assistant itself, with the desktop's notices.

## The host registry

The store reaches what only a host has through one registry, `src/shared/host.ts`.

| Function                                             | What it does                                                                                                                                   |
| ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `use_host({ ... })`                                | Sets the assistant, the jobs, the maintenance, the search index, the MCP connector, the declared configuration and the plugins, as each starts |
| `host_part`, `assistant_host`, `mcp_connector` | Read what was set                                                                                                                              |
| `clear_host`                                       | Clears it; called by tests                                                                                                                     |

## Layers

The features sit in five layers, lowest first. A feature's code imports from its own layer and those below.

| Layer | Features                                                                                   | What they are                     |
| ----- | ------------------------------------------------------------------------------------------ | --------------------------------- |
| 1     | `prompts`                                                                                | The text written for models       |
| 2     | `contexts`, `declared`, `collectors`, `embedders`, `engines`                     | The data and the plugins          |
| 3     | `privacy`, `search`, `blueprints`, `interests`, `mcp`, `sources`, `guidance` | What is read and found            |
| 4     | `policy`, `conversations`, `mood`, `jobs`, `tools`, `graph`, `history`       | The assistant and what it changes |
| 5     | `maintenance`, `inbox`, `items`                                                      | What gathers from all of them     |

- Any layer may import a feature's `model.ts`, `schema.ts` and `manifests.ts`, which hold what they share.
- Base modules beside the features (`host.ts`, `devices.ts`, `activity.ts`, `rows.ts`, `settings.ts`) sit below every
  layer.
- `store.ts` sits above all of them, naming the plugins that answer from the database (`add_store_plugins`).
- `tests/shared/layers.test.ts` holds the rule.

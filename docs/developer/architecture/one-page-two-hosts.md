# One page, two hosts

[How CODEX is put together](../architecture.md)

One React page runs both in a browser and in the desktop app. In a browser it talks to the server; on the desktop it
talks to a local daemon that keeps its own copy of the data and syncs it.

**Code:** `src/web/main.tsx`, `src/web/api.ts`, `src/shared/store.ts`

```mermaid
flowchart LR
  View["View<br/>calls() · use_data"] --> Api["PageApi<br/>picked by render_app"]
  Api -- "web: POST api/call/method" --> Server["Server<br/>SQLite file"]
  Api -- "desktop: IPC via preload" --> Main["Electron main"]
  Main -- "HTTP over daemon socket" --> Daemon["Daemon<br/>codex.db"]
  Daemon <-. "sync_peer" .-> Peers[("Paired devices<br/>and server")]
  Server -. "data_watch bump" .-> View
  Daemon -. "data_watch bump" .-> View
```

## How the page finds its host

CODEX runs on X-App's base app. `src/shared/store.ts` defines it with `define_app`. `src/web/main.tsx` calls
`render_app`, which picks the host it runs on and hands the page the base app's `PageApi`.

| Host    | Where the data is                         | How a call travels                                                              | Sync                                                                            |
| ------- | ----------------------------------------- | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| web     | the server's SQLite file                  | `POST api/call/<method>` with the arguments as JSON                           | none; the browser is online                                                     |
| desktop | `codex.db` in Electron's profile folder | IPC through the preload to the main process, then HTTP over the daemon's socket | X-App `sync_peer` in the daemon, paired with the other devices and the server |

## How views load and reload

- Views call `calls().<method>(...)` from `src/web/api.ts`.
- They load with `use_data`, which reloads quietly whenever `data_watch` is bumped.
- `data_watch` is bumped after this page writes, and when another page or device changed something.

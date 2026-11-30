# History

[How CODEX is put together](../architecture.md)

History keeps every version of a context and of the graph's entities and links, so any of them can be restored.

**Code:** `src/shared/history/store.ts`, `src/shared/graph/history.ts`

```mermaid
flowchart LR
  Write["Write to a context,<br/>entity or link"] --> CH["create_history"]
  CH --> V[("Versions<br/>synced")]
  V -- "restore" --> Ctx["Context back,<br/>with links whose ends exist"]
```

## What is kept

After every write, through X-App `create_history`, `src/shared/history/store.ts` keeps a version of:

- a context: its row, its memberships, its feeds and the graph's links to it;
- each entity of the graph;
- each link of the graph.

## Restoring

- Restoring a removed context brings back each of its links that is gone while both its ends exist.
- A link still there is left as it is.

## Under sync

- Versions sync.
- Writes that arrive by sync are recorded by the device that made them.

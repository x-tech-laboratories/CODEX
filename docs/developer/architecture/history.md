# History

[How CODEX is put together](../architecture.md)

History keeps every version of a context, an entry (entities among them), a blueprint, a job and the guidance kept in
settings, so any of them can be restored.

**Code:** `src/shared/history/store.ts`, `src/shared/entries/history.ts`

![History](../../diagrams/architecture/history-1.png)

## What is kept

After every write, through X-App `create_history`, `src/shared/history/store.ts` keeps a version of:

- a context: its entry and the attributes History keeps, its memberships, its feeds and the entries' links to it;
- each entry, with its attributes, the links touching it and its references ([Entries](entries.md#history)); an
  entity is an entry like the rest;
- each blueprint, each job, and the guidance kept in settings.

## Restoring

- Restoring a removed context brings back each of its links that is gone while both its ends exist.
- A link still there is left as it is.
- Restoring an entry brings back its links whose other end exists, and its references.

## Older versions

The old graph's own History kinds, `entity` and `link`, are gone, and their versions with them: the graph's migration
step `drop_old_graph` drops their tables along with `graph_entities`, `graph_links` and `graph_decisions`. A context's
version made before then may hold the old graph's links; restoring it puts the context back without them. This is tested
in `tests/shared/graph/graph.test.ts`.

## Under sync

- Versions sync.
- Writes that arrive by sync are recorded by the device that made them.

# History

[How CODEX is put together](../architecture.md)

History keeps every version of a node of the tree (an entry of any type, notes, entities and guidance among them), a
blueprint and a job, so any of them can be restored.

**Code:** `src/shared/history/store.ts`, `src/shared/entries/history.ts`

![History](../../diagrams/architecture/history-1.png)

## What is kept

After every write, through X-App `create_history`, `src/shared/history/store.ts` keeps a version of:

- each node, under the kind `entry`, with its attributes but its view and card places, the links touching it, its rows
  in the tree, the items filed under it and its feeds ([Entries](entries.md#history)); a note, an entity and a guidance
  node are nodes like the rest;
- each blueprint and each job.

Versions of the kind `guidance`, which kept the two guidance settings before guidance was entries, stay in the
database unread. Versions of the kind `context`, kept before contexts became notes of the tree, stay readable and
restorable, and no new ones are kept ([The tree and its items](contexts-and-items.md#history-and-undo)).

## Restoring

- Restoring a node brings back its links whose other end exists, its place in the tree while its parent exists (else
  under Global), and the items filed under it.
- Restoring a removed node brings back the nodes removed along with it beneath it.
- Restoring a context's version from before the tree puts back the note it is now; there a link still there is left
  as it is.

## Older versions

The old graph's own History kinds, `entity` and `link`, are gone, and their versions with them: the graph's migration
step `drop_old_graph` drops their tables along with `graph_entities`, `graph_links` and `graph_decisions`. A context's
version made before then may hold the old graph's links; restoring it puts the note back without them. This is tested
in `tests/shared/graph/graph.test.ts`.

## Under sync

- Versions sync.
- Writes that arrive by sync are recorded by the device that made them.

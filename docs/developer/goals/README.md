# Goal

CODEX is a personal assistant and a personal knowledge base in one application, running on the user's own computer. It knows where the user's tasks, notes, files, mail and links are and what they are about, notices what happens, prepares what is needed, and acts where the user allows.

**One memory, shaped as a tree:** everything CODEX knows about the user, itself, its jobs and its guidance is a node of one tree of ever more specific subjects, such as Career › Qualifications › University degree › Semester 4 › JavaScript class. A node has a type, attributes, children and links, and nests without limit. Finding something means walking the tree, not searching loose links.

**Items stay where they live:** a task stays in the tasks app and a note in the notes app. CODEX keeps a pointer to each, filed under the nodes it belongs to, and reads or changes the item through its app when it acts. What CODEX derives from items, such as its search index, can be rebuilt.

**Its own harness, built for small local models:** the loop that plans, acts, checks and repeats belongs to CODEX and runs the same under every engine. An engine is a plugin that supplies a model: a local one, or a hosted one such as Claude or a GPT model. The harness does in code what a small model does badly, such as holding state, checking a plan, splitting work that is too big and verifying results, so a model that fits a 4 GB GPU can do real work.

**Three modes:** in the background it tends its memory and runs its jobs with nobody present, and cannot act for the user. In open conversation it talks with the user and brings up what it found. In action mode it works one task to a verified end.

**Local by default, hosted by choice:** the model runs on the user's hardware unless the user picks a hosted one. Each source is marked for whether its content may be sent to a hosted engine, and every reply a hosted engine wrote is logged with what was sent.

**Asks before it acts:** every call that changes something has a level the user sets: never, propose and wait, apply while the user is present, or apply in the background. New calls start at propose. Only the user, at CODEX's own page, approves a change or raises a level, and a run that has read outside content can only propose.

**The long-range aim:** an always-on assistant that perceives what happens across the user's subjects, prioritises, prepares and reflects, organising and learning in idle time.

**What is settled and what is not:** [the decisions](../decisions/) record what the owner has decided, the newest winning. [The open questions](../open-questions/README.md) hold what is undecided, and [the roadmap](../roadmap/README.md) the order of work.

## The docs

Paths are from `docs/`.

- `user/overview.md`: a map of CODEX for people using it.
- `developer/goals/`: this file.
- `developer/architecture/`: how the app is put together, starting at its `README.md`, with a short map in `overview.md` and drawings in `diagrams.md`.
- `developer/open-questions/`: the open questions and the unbuilt approaches that answer them, with ideas still to review in `ideas/`.
- `developer/decisions/`: what the owner decided and when: the merge with X-Context, then long term memory, the newer winning where they disagree.
- `developer/roadmap/`: order, status, and how to measure each step.
- `developer/diagrams/`: the draw.io sources and their exported pictures.
- `developer/done/`: finished designs, reports and research, kept for their reasoning.

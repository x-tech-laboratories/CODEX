# First assistant design chat: what CODEX can still take from it

A review of the earliest written design for this assistant: a chat with Claude on 2026-07-25, kept in the owner's Trilium note "Work on AI System". It predates CODEX (first commit 2026-10-19) and Nexus, and ran on Qwen through LM Studio. Reviewed 2026-11-30 against docs 1 and 4. Like the [Nexus review](research-nexus-review.md), each idea gets a verdict.

## What the chat asked and proposed

The goal: a personal assistant that loops continuously, "thinking and sorting information and responding to events as they come in, kind of like a mini consciousness".

The answer proposed four parts around a local OpenAI-compatible endpoint (`http://localhost:1234/v1`):

1. **Event bus:** messages, file changes, reminders, sensor readings and scheduled check-ins all go onto a queue. The loop reads the queue and never polls the world itself.
2. **Cognitive loop:** wakes when an event lands, or on a heartbeat (30 to 60 s) for idle reflection. Each tick builds a prompt from the persona and goals, relevant memory and pending events, then decides whether to think more, act, store a memory or sleep.
3. **Tiered memory:** a small working memory for the tick, a short-term rolling buffer summarised from time to time, and long-term facts, preferences and past decisions in a vector store (Chroma, or SQLite with embeddings), retrieved by relevance.
4. **Action executor:** what the model decides is carried out by a separate step, so a hallucinated action cannot act directly.

It also gave these practical points:

- Most heartbeats should be a rules check ("anything new? no, sleep"), with the model called only when there is something to reason about.
- Use two models: a small, fast one triages each event ("does this need deep thought?"), and the large one reasons only when it does.
- Build the summariser early. Without it, memory silently outgrows the context window, and early instructions get lost.
- Persist state in SQLite so that a restart does not wipe it.

## Comparison with CODEX

| Chat idea | CODEX today | Verdict |
| --- | --- | --- |
| Local OpenAI-compatible endpoint | Engines as plugins; an OpenAI-compatible endpoint on loopback counts as local (doc 4, decision 6 and its notes) | Covered. |
| Persist state in SQLite | One SQLite store, synced; run checkpoints | Covered. |
| Action executor separate from the model | Action policy: every change goes through CODEX's calls at a level the user sets, starts at proposal, and is lowered by outside content (doc 4, "Action policy") | Covered, and stronger: the chat had no approval step and no taint. |
| Long-term memory in a vector store, retrieved by relevance | Index with FTS5 and vectors fused, the knowledge graph, blueprints and interests recalled per run (doc 1) | Covered. |
| Heartbeat that is mostly a cheap check | Job runner checks every 30 s; a job with `only_when_changed` hashes its context and skips the engine call when nothing changed; daily run and token caps (doc 1, "Jobs and background runs") | Covered. This is the chat's advice, built. |
| Idle reflection | Maintenance jobs, curiosity in idle time (doc 4, "Mood and curiosity") | Covered in design; drives that start jobs are not built yet. |
| **Event bus: a run woken by an event** | Jobs are woken only by time. A change is noticed at the job's next due check, never when it lands; mail triage, the one event path, left with mail (doc 4, decision 9) | **Open.** Candidate: a job schedule of kind `on_change` (a collector or the `changed` table reports a change in the job's context, and the job becomes due after a short debounce), under the same caps and `only_when_changed` mark. Worth doing once a source has events worth reacting to within minutes rather than half an hour. |
| **Small model triages before the large one** | One engine per run; legacy had header heuristics then one schema-constrained triage call, now frozen in X-Mail | **Open.** Candidate: an optional "triage engine" for background runs. It answers a yes/no on a grammar ("does this change need a run?") before a job's full run starts. Measure it against `only_when_changed` alone: it pays only if many changed contexts still need no work. |
| **Summarise the short-term buffer** | When a conversation outgrows the context, old tool results are blanked, long messages shortened, and then whole turns dropped, oldest first, with a notice (doc 1, history fitting) | **Open, docs first.** Dropped turns are lost to the model. Candidate: before turns go, fold them into a running summary kept with the conversation, rebuilt only when more turns drop. Matters most for job conversations, which grow run after run. Test on a long job conversation: does the answer still use facts from dropped turns? |
| "Mini consciousness" framing | Nexus took this further (see its review); CODEX keeps mood as presentation only and drives as job starters | Settled by the Nexus review. Nothing to add. |

## Takeaways

The chat's architecture is the one CODEX ended up with: a store, a scheduler with cheap checks, retrieval and a policy-gated executor. Doc 2's reactive-assistant target ("many sources, one queue", "cheap triage first", "rolling thread summaries") already named the three ideas that remain unbuilt; this review ties them to what the merged store does today. Event-woken runs and summarisation of dropped turns are the two worth keeping on the list. Two-model triage should wait for a measurement showing that `only_when_changed` lets through too many runs.

The chat's data-flow diagram is redrawn in [research-first-assistant-chat.drawio](research-first-assistant-chat.drawio). Messages, scheduled ticks, and sensors and files feed the event queue. The queue feeds the cognitive loop, which reads and writes short-term and long-term memory and hands decisions to the action executor. The executor's effects (notify, send, write a file) leave the system, and the new events it raises loop back to the queue.

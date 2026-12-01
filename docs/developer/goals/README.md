# Goal

CODEX is a personable personal assistant that runs on the user's own computer. It handles the user's email, calendar, tasks, bookmarks, notes, files and research: noticing what happens, preparing what is needed, and acting where the user allows.

**A pluggable engine:** the reasoning comes from an engine CODEX can swap: [SmartHarness](https://github.com/x-tech-laboratories/SmartHarness)'s task tree, which makes small local models capable, or a direct loop that lets an able model, such as Claude or a GPT model, work a request on its own. Memory and research come from SmartHarness's knowledge store and background learning whichever engine runs. CODEX adds what an assistant needs around them: a daemon that is always on, interfaces, event sources such as mail, an Inbox of proposed actions, a persona and a face.

**Local by default, hosted by choice:** the model runs on the user's hardware unless the user picks a hosted one, such as Claude or a GPT model, and that choice is made per job: requests can go to a hosted model while background work and mail stay local. Every run names the model it used. CODEX uses whichever model serves the user best, which need not be the small reference model the harness is measured with.

**Asks before it acts:** CODEX proposes; the user approves. Drafts are never sent, and outside content cannot make it change anything unattended.

**The long-range aim:** an always-on assistant that perceives what happens across the user's domains, prioritizes, prepares and reflects, learning in idle time.

**Becoming a knowledge base too:** X-Context merged into CODEX, which will own its knowledge graph instead of using SmartHarness's store; doc 4 has the plan and the decisions. X-Context was a separate application whose code became CODEX's skeleton on 2026-11-26; its repository no longer exists.

**Nothing is settled.** The design in docs 1–2 records what is built and why, not a commitment.

## The docs

Paths are from `docs/`.

- `user/overview.md`: a map of CODEX for people using it.
- `developer/goals/`: this file.
- `developer/architecture/`: how the app is put together, starting at its `README.md`, with a short map in `overview.md` and drawings in `diagrams.md`.
- `developer/open-questions/`: the assistant's open questions and the unbuilt approaches that answer them, with ideas still to review in `ideas/`.
- `developer/decisions/`: what the owner decided and when: the merge with X-Context, then long term memory, the newer winning where they disagree.
- `developer/roadmap/`: order, status, and how to measure each step.
- `developer/diagrams/`: the draw.io sources and their exported pictures.
- `developer/done/`: finished designs, reports and research, kept for their reasoning.

SmartHarness keeps the same four docs for the harness itself.

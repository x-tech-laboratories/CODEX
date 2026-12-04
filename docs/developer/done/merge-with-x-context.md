# Merge with X-Context

> [!NOTE]
> Archived 2026-12-01. Its decisions are in [the decisions log](../decisions/README.md), several since replaced; what is
> built is in [the architecture](../architecture/README.md). Kept for its reasoning and its list of known gaps.

The plan to make CODEX one application: a personal knowledge base, a knowledge management tool and a personal assistant. X-Context, a separate application, moved into this repository: its code became CODEX's skeleton on 2026-11-26, and its repository no longer exists. Decided 2026-11-26; where this doc and docs 0–3 disagree, this one is newer.

## What it becomes

- **Gathers:** an engine reads notes, tasks, bookmarks, files, contacts and mail from the apps that hold them, through MCP, plugins and APIs.
- **Relates:** it links related items and groups them into contexts, guided by the user.
- **Learns:** a knowledge graph of its own, with embeddings and retrieval, holds what it has learned about the user's world.
- **Works with the user:** conversations are items: a context holds as many as the user starts, listed with its other items, and those started with nothing else open are Global's; the assistant has a face and a mood.

*Conversations are items by the owner's decision of 2026-11-26, replacing one conversation stream per context, and
built the same day (doc 1, "Conversations and runs"): each is an item of kind `conversation` owned by CODEX, answered
for by an internal collector, with a per-membership note, History of its memberships, "also in", search, and a
`codex://conversation/<id>` link that opens it in the pane. It can be moved or sit in several contexts; the
pane shows the open context's most recently used one, with a switcher and New conversation. Removing a context deletes
the conversations no other context holds.*

*Global, decided by the owner and built 2026-11-27 (doc 1, "Global"): "no context" is gone. Global is the root of the
tree, a context with the fixed id `global` that always exists and can be renamed but never moved, archived or deleted
(the owner chose the name over "Home", which reads as living spaces). It is selected whenever nothing else is, holds the
conversations started there and any item kept directly in it, and its notes are standing guidance in every
conversation's instructions, cut short when long. In Global, search and the assistant cover everything; in any other
context the scope stays that context and those under it. A new migration step makes it, puts the top-level contexts
under it and moves what was in no context into it; every device does so on its own and sync merges them into one, and
a copy not yet updated sees it as an ordinary context. Calls that took null for "no context" take it for Global.*
- **Keeps itself up:** in idle time it re-reads the graph, researches, and proposes new links.
- **Remembers how:** schedules for its own recurring jobs, and blueprints for workflows the user has taught it.

**Window:** the context tree on the left, the workspace in the middle (the items of a context, opened and edited), and the mascot with the context's conversations on the right.

## Decisions

1. **CODEX owns the knowledge.** The graph, embeddings, schedules, conversations and blueprints live in CODEX's store. SmartHarness keeps a store of its own for its evals and is one engine among several. An engine can be swapped without moving what CODEX knows.
2. **Items stay where they live.** X-Context's rule holds: CODEX keeps a pointer to an item, never its content. What CODEX stores is derived (search index, embeddings, entities, links) and can be rebuilt, plus the assistant's own records (conversations, memories, blueprints). The workspace edits an item through its source app.
3. **One application, named CODEX.** X-Context's code is the skeleton: one SQLite store built from features, sync, History, backups, and every call served over REST and MCP. CODEX's daemon socket protocol is retired in the port.
4. **Engines are plugins.** An engine plugin takes the conversation so far and the tools CODEX offers, and streams events back. Planned: the Anthropic API, OpenAI-compatible endpoints, a Claude subscription through its command-line client, and SmartHarness's task tree. An engine may run its own tool loop.
   *SmartHarness's task tree built 2026-11-27 as the experimental `codex.smartharness` (doc 1, "The SmartHarness
   engine"): its own tools and store are not used, CODEX's tools reach the tree as one MCP server of the run's own, and
   the model is an OpenAI-compatible endpoint.*
5. **Tools belong to CODEX.** Every engine reaches CODEX's data through CODEX's own calls, the same ones served over MCP. Approval, the action policy and the rule that a run which read outside content cannot change anything are enforced there, once, for every engine. Tools come from four places, all under the same policy:
   - **CODEX's own calls** (contexts, items, links, jobs, blueprints).
   - **The sources' MCP servers.**
     *Built 2026-11-27 as the bundled `codex.mcp` tool plugin (`src/shared/mcp/`, described in doc 1): the user adds any
     MCP server in Settings, at an address over streamable HTTP with an optional bearer token or as a local command over
     stdio, and its tools become plugin tools under the same rules, each server with its own marks; adding, changing
     and removing servers, and the command a server runs, are the user's alone at the page.*
   - **Tool plugins:** prebuilt tools installed like any other plugin, beside collector and engine plugins.
     *Built 2026-11-27 (`src/shared/tools/`, described in doc 1): a `tools` provider whose tools are offered beside
     CODEX's calls through the same wrapper, under the action policy (a change at `proposal` until set, set in Settings
     → Action policy), fenced and lowering the run unless the plugin is marked "Trusted content", and kept from hosted
     engines, as an unmarked source is, unless marked "May be sent to a hosted engine". A tool that sends its
     arguments outside is refused once the run has had a source not marked for hosted engines in front of it, unless
     the plugin is marked "May be used after reading private sources", and each use is in the hosted log. Each tool can
     be turned off, and the core set takes one only when the user ticks it. The bundled Web plugin reads public pages
     behind an address guard and searches a SearXNG instance the user names. MCP servers are tool plugins too (above).*
   - **Tools the engine writes:** a script saved by proposal, read by the user before its first use, and run in a sandbox where it can call only CODEX's tools.
6. **Sources are other apps' MCP servers,** chosen during setup, each marked for whether its content may be sent to a hosted engine. The X-apps follow one shared convention for this (proposed for the Application Standard), so one collector reads them all.
   *Built 2026-11-26: the convention is the Application Standard's four item calls, and one collector reads every app
   answering them, each app added in Settings with an address and read-only token and marked on its own
   (`src/shared/sources/`, described in doc 1).*
   *Since 2026-11-30 an app is connected once, by its MCP server: a connection whose tools include the item calls is
   read for its items through them as MCP tools, and its other tools go to the assistant
   ([Collectors](../architecture/collectors.md#connections-items)).*
   *Built 2026-11-26 for the collector plugins (`src/shared/privacy/`, described in doc 1): each has two marks in its
   row under Settings → Plugins, both off until turned on. "May be sent to a hosted engine": an engine is hosted unless
   it says it is local (Anthropic never is; an OpenAI-compatible endpoint is when its host is loopback or a
   private-network address), and a hosted engine is never given an unmarked source's items, titles included, in its
   instructions or any tool result, only a line saying how many were withheld and why. "Trusted content": reading
   that source's items no longer counts as outside content (see "Action policy"). A log under Settings → Assistant
   lists each reply a hosted engine wrote, with its engine, model and the items sent and withheld per source as counts,
   kept 90 days unless changed.*
7. **It runs on the desktop,** on the machine with the GPU. Embeddings stay local whichever engine answers, so changing engine never forces a re-embed.
8. **Recurring work is split.** The user's recurring tasks live in X-Tasks. The assistant's recurring jobs are CODEX's own, and the engine may create and delete them during a conversation.
   *Built 2026-11-26 (`src/shared/jobs/`, described in doc 1): the engine lists, adds, changes and removes jobs as
   changes under the action policy; each run is an ordinary run in the job's own conversation with nobody present.*
9. **Mail leaves.** Mail belongs in an application of its own with an MCP server; CODEX reads it like any other source. The mail code here (`legacy/src/assistant/mail*.ts`, `imap.ts`, `triage.ts`, `draftReply.ts`) is frozen and seeds that application; it is not ported.
10. **A machine can declare its setup.** *Decided and built 2026-11-27 (doc 1, "Declared configuration"): the owner's
    NixOS config sets CODEX up so a deploy comes up connected, with engines, the embedder, the X-Tasks and Trilium
    collectors, the Web plugin and MCP servers declared in a file whose secrets are paths to files (such as sops-nix
    writes), read when needed and never stored, synced or shown. Declared entries are the device's own and read-only in
    Settings; every rule above holds for them, and their marks start off unless set.*

## Action policy

Every function that changes something has a level, set by the user per function. From least to most permissive:

| Level | Meaning |
| --- | --- |
| Restricted | Never permitted. |
| Proposal only | The change waits in the Inbox for the user to approve. |
| Auto allowed | Applied without asking, while the user is in the conversation. |
| Background allowed | Also applied by background jobs with nobody present. The most dangerous level. |

Built 2026-11-26 for conversations (`src/shared/policy/`, described in doc 1): the four levels in a synced setting, a
proposal kept on the conversation it was asked for in (the Inbox comes later), and a run that read outside content
proposing every change. An applied change records whether the user approved it or the engine made it at auto. Since
2026-11-26 a proposal carries its evidence (the message that asked, what the run read first, excerpts only where the
source's marks allow), and an applied change can be undone from its conversation through History, by the user alone,
while nothing has changed it since; one History keeps nothing of, such as a refresh, says it cannot be.

Built 2026-11-26 as well: outside content is judged by source. Items from a source marked "Trusted content" do not
lower a run (they are still fenced as data); items from an unmarked source do, whether a tool read them or they came
in the open context's instructions; context names and notes the user wrote in CODEX never do. `set_source_mark`,
like `set_action_level`, answers only the user at the page.

These settings are the user's alone (built 2026-11-26): the action policy, the source marks, which engine answers and
which embedder the index uses, how long the hosted log is kept, and every plugin's on or off and settings (which hold
each engine's and embedder's endpoint and key command). Only the user at CODEX's own page, a signed-in browser or the
desktop window, can write them, through `set_setting` or the calls above; a token over the API and every MCP client are
refused, and no engine is offered any of these calls (a test holds the engine's tools to a written allow-list). They
read as before, keys hidden, and sync from the user's own devices as before. Sync honours the rule too (built
2026-11-26): the server takes a change to one of these settings only from a device that signed in for sync, so a
program's token cannot change them through the sync exchange, and it cannot replace the server's data either. The
marking lives in X-App (`page_only` specs, `page_only_calls`, and sync's `device_only`), so every app can use it.
Backups honour it as well (built 2026-11-26): restoring a server's backup, deleting one and changing the backup
schedule answer only the user at the page, so no token, an admin's included, can put back a crafted backup holding
other settings; MCP offers no backup call, and the desktop's backups are reached only from its window.

Withheld content has no side door (built 2026-11-26): every stored answer, event and proposal records which sources'
content its run had read, as collector ids, and a proposal also the sources its summary names. A hosted engine is not
replayed an earlier answer or event, nor shown a message found by search, that carries a source not marked for it; it
gets one line saying what was left out and why, and the log counts it. The user's own typed messages are always sent.
Answers and events kept before 2026-11-26 recorded nothing, so they count as carrying unknown sources and are withheld
from hosted engines and hosted embedders.

- **Only the user approves or raises a level.** `resolve_proposal` and `set_action_level` answer only the user at the page (a signed-in browser, or the desktop window); a token over the API is refused, and MCP and engines are never offered them.
- **New functions start at proposal only.**
- **Every applied change is recorded** with what made it (user, rule or engine), the evidence, and an undo.
- **Outside content lowers a run:** a run that has read mail, a web page or any other untrusted text is treated as proposal only, whatever the level.

## Knowledge graph

- **Nodes:** the items CODEX already points to, plus entities (people, organisations, topics) found in them.
- **Links:** typed, each with where it came from, when it was true (from, until) and when it was recorded, and a status: proposed, accepted or rejected. A fact that stops being true is closed, not deleted.
- **Cheap first:** structured data becomes nodes with no model call; entities are matched by exact keys (address, URL, id) before any model is asked; model extraction runs only on free text, in batches.
- **Never merged on a name alone:** two records of one person are joined by an alias link that can be undone.
- **Learning signal:** the user's accepts and rejects, which also stop a rejected proposal from coming back.
- **Search:** full-text and vector results fused, scoped to a context and its children.

## Blueprints

A blueprint is a workflow the user has taught. When the user and the assistant work through a task, such as sorting mail, and the user gives rules, actions and their order, the assistant writes them up so the same task runs the same way next time.

- **Holds:** when it applies, the rules, the steps in order, and the tools each step uses.
- **Saved by proposal:** at the end of a session the assistant offers to save or amend one; the user reads it first.
- **Recalled at the start of a task** by matching the request against each blueprint's description.
- **The user's to edit:** opened in the workspace like any note, versioned in History, attached to a context or global.

*Built 2026-11-26 (`src/shared/blueprints/`, described in doc 1): blueprints are items of kind `blueprint`, written by
the user (active at once) or proposed by an engine through `propose_blueprint` and `propose_blueprint_change` (and by a
program through a token or MCP), accepted or rejected only at the page after reading the whole text or the change's
diff; **Save as blueprint** in the pane asks for one. CODEX recalls them itself at the start of each run, by words and,
with an embedder, by meaning, at most three in 4,000 characters, and puts them in the instructions unfenced, with a
notice naming each.*

*Guidance in one place, built 2026-11-30 at the owner's request for "a place to store guidance for each context, each
workflow, how information is supposed to be linked together and used" (doc 1, "Guidance"): a **Guidance** page shows
Global's notes, every context's notes, a new linking guidance, every app's and plugin's guidance and the blueprints as
workflows, each edited in place in the field it is kept in, with **Open in Guidance** links from a context's notes and
from Plugins and links back. The linking guidance is a synced, user-only setting of its own, given whole to the graph's
specialist and to Suggest links (foreground and in idle time) and shortened to a run. The open context's notes, which
already reached its conversations whole, are now cut past 1,500 characters as Global's are. The assistant reads it with
`list_guidance` and `get_guidance` and changes it with `set_guidance`, a change under the action policy rather than a
proposing call, so it waits in the Inbox with a diff at `proposal` (its default), is applied at `auto`, and waits
whatever the level in the background or after reading outside content; History keeps each version, the two settings
included. It is told to save a standing rule or preference, or a clarifying answer that will hold, to the right place,
asking the user when unsure, and with specialists `ask_blueprints` became `ask_guidance`, holding the blueprints' calls
and the guidance's.*

## Mood and curiosity

RoboBuddy is the face. The mood is a small state the user can see and switch off.

- **Appraisal:** what CODEX knows sets a short-lived emotion: the user's birthday, a project finished, a person the graph records as having died coming up in conversation. It drives the face and the tone of a reply.
- **Drives:** levels that drift toward a baseline and move with events (a run failing, a proposal rejected, a backlog growing, a long idle spell), after Nexus's drive model. A drive over its threshold starts a job instead of colouring a prompt.
- **Curiosity:** the assistant keeps interests of its own, started by conversations with the user, and researches them in idle time within a budget. What it finds goes in a context of its own that the user can read.
- **Limits:** a mood never changes a fact, a permission or an action policy level; it never asks for attention or blames the user; research queries carry no personal data.

*Mood built 2026-11-27 (`src/shared/mood/`, described in doc 1): one mood in synced data (neutral, happy, celebrating,
sad, curious or concerned, all faces RoboBuddy already has) with a strength fading to half each hour and a plain reason;
set by the engine through `set_mood` at once and kept with the reply, by dates the user lists under Settings → Assistant
→ Mood (there is no user profile to hold a birthday), and mildly by background work finding something new or a job
failing; a sad or celebrating mood ends when a later reply in its conversation does not keep it. It shows on the face,
with why on hover or tap, and in one instruction line about tone, its reason screened like the reply it came from. It is
never an input to the action policy, screening, the tools offered or budgets, and never notifies, fills the Inbox or
starts a run, each held by a test. Drives (levels that start jobs) are not built: a mood starts nothing.*

*Curiosity built 2026-11-27 (`src/shared/interests/`, `src/shared/maintenance/research.ts`, described in doc 1):
interests (proposed, accepted, paused, dropped) that an engine only proposes, through `propose_interest`, and the user
adds, accepts, pauses and drops at the page alone, accepting with the exact topic shown and editable since it is the text
sent to a search engine, at most five accepted unless changed. An eighth maintenance job, Research interests, off by
default and budgeted in model calls, tokens and web requests, researches the accepted interest looked at longest ago in
a run built to hold no private data: told only the topic and its earlier findings' titles, offered only the Web plugin's
two tools and `save_finding`, with no context, history, blueprint or mood, which a test holds to that exact list and
that request. Findings are items of CODEX's own in "The assistant's interests", carrying the web as their source so they
stay fenced and screened; the digest lists them, search finds them, a new one leaves the mood mildly curious, and a run
may propose one interest. Since 2026-11-27 a proposed interest is in the Inbox too, accepted there only through the same
dialog showing the exact topic, never ticked with others; a mood still never makes an entry.*

## Order of work

1. **Engine interface:** replace the interim one (`legacy/src/engine/engine.ts`, which has the task tree's signature) with conversation in, CODEX's tools in, events out. The hosted model adapters (`legacy/src/assistant/*Model.ts`, `models.ts`) and the direct loop carry over. *Done 2026-11-26: `src/shared/engines/engine.ts`, with the Anthropic and OpenAI-compatible engine plugins on the ported direct loop; the legacy files are deleted.*
2. **Skeleton and conversation:** X-Context's code moves in (done 2026-11-26: it is `src/`, under CODEX's name, and the old code is in `legacy/`); conversations; the right pane with the mascot; engines as plugins. Needs a three-pane shell in X-App. *Done 2026-11-26: conversations, engines as plugins, the action policy for them, and the right pane with RoboBuddy's face, on X-App's `side_pane`.*
3. **Inbox and background queue** ported onto the new store, with the action policy. *Built 2026-11-26
   (`src/shared/inbox/`, `src/shared/jobs/runner.ts`): one Inbox page lists every proposal, graph proposal, blueprint
   proposal and job run that ended badly, decided in place or several at once; the background queue is the jobs'
   runner, on one device the user chooses, behind a global switch and daily caps.*
4. **Index and graph:** content extraction, embeddings, fused search, entities, links, proposals, the graph view. *Built
   2026-11-26. Index
   built 2026-11-26 (`src/shared/search/`, described in doc 1): content read through an optional `content` on each
   collector and held only in a local index file beside the database, never synced or backed up; FTS5 and vectors from
   an `embedder` plugin, fused by reciprocal rank and scoped to a context and those inside it; only changed documents
   indexed again, embedding in the background and waiting for replies; the engine searches it as a tool under the
   source marks. Entities, links and their proposals built 2026-11-26 (`src/shared/graph/`, described in doc 1): rules on
   exact keys and similarity of embeddings make links without a model, engines propose through two tools, and only the
   user accepts or rejects. The graph views built the same day on X-App's `GraphView`: a context's Graph view, a
   Graph page for the whole graph, the selected node's links in the workspace, proposals accepted or rejected from the
   graph and a Proposed links list, and Suggest links on a context.*
5. **Workspace:** an editor per kind of item, writing back through collectors.
6. **Jobs and blueprints.** *Built 2026-11-26: blueprints (proposed, accepted at the page, recalled into each run) and
   the assistant's jobs (scheduled, limited, run in the background), both described in doc 1.*
7. **Self-maintenance:** jobs chosen by what changed, each with a budget, skipped when there is nothing to do.
   *Built 2026-11-27 (`src/shared/maintenance/`, described in doc 1): seven built-in jobs beside the assistant's (the
   index, embeddings, the rules' links, similar items, tidying the graph, Suggest links and a daily digest in the
   Inbox), each with a cheap check that calls no model and no app, a switch and a budget of runs a day, items and time
   a run, and for Suggest links, the only one calling a model and off until turned on, model calls and tokens a day; a
   tick every 30 minutes, waiting for a live reply and stopping at a pause; changes under the action policy, the rest
   proposed; a local engine unless the user allows a hosted one; and one device, named in a synced setting the user
   changes at the page, doing the work, though every device keeps its own index.*
8. **Mood and curiosity.** *Built 2026-11-27: the mood (one fading state the face and one tone line show, set by
   replies, dates the user lists and background work, never an input to the policy, screening, tools or budgets) and
   curiosity (interests proposed by the engine and accepted at the page, researched in the background by a run built to
   hold no private data, its findings kept in a context of the assistant's own), both described in doc 1.*
9. **SmartHarness as an engine:** conversation history and CODEX's tools in the task tree; a recorded set of real assistant jobs as the eval, with a hosted engine as the baseline. SmartHarness takes over one class of job at a time once it matches the baseline there. *Engine
   built 2026-11-27 (`src/server/engines/smartharness.ts`, described in doc 1), experimental and off until turned on: the
   newest message is the tree's request and CODEX's instructions with as many earlier turns as fit are its standing
   instructions; the tree acts only through the run's own tools, served as an MCP server on a loopback port with a token
   of the run's, never SmartHarness's web, file or test tools (a test fails if a model request offers any other tool);
   it is given no knowledge store, agents, skills or instruction files, so SmartHarness keeps nothing of the user's; the
   model is any OpenAI-compatible endpoint through the `codex.openai` client, each step's JSON schema sent as the reply
   format; each step streams as thinking and each model call as usage. SmartHarness is installed without
   `node-llama-cpp` (a stub stands in), so it cannot load a GGUF file itself. The eval (recorded jobs, a hosted
   baseline) is not built: no recording of runs exists yet, since it needs an unsynced per-device switch and folder
   that both hosts lack.*
10. **A specialist agent per plugin (marked important by the owner on 2026-11-27; built 2026-11-27 and 2026-11-28).**
    *Built for tool plugins and MCP servers (doc 1, "Specialists"): each offered as one `ask_<plugin>` tool that runs
    the same engine afresh with only that plugin's tools, the user's message pinned and the request, under every
    safeguard of the run asking it, depth 1, with its calls nested under the ask; a per-engine **Specialists** setting,
    automatic when the plugin tools would take half the context. Then for the source apps: each collector that can
    search, resolve or list feeds gets an `ask_<app>` tool whose specialist has only that app's read calls with its id
    bound, while adding and following stay with the orchestrator; and guidance per plugin and app, from the MCP server's
    own instructions (fenced), the bundled plugins' authors and the user's Markdown under Plugins, whole for the
    specialist and shortened in the run's instructions. Then CODEX's own calls: grouped by feature into `ask_contexts`
    (contexts, items, feeds and search), `ask_graph`, `ask_blueprints`, `ask_interests` and `ask_jobs`, through the same
    machinery, so with specialists in use the orchestrator holds only `ask_` tools and `set_mood`, with shorter
    instructions that leave each part's tool lines to its specialist; Automatic chooses specialists for any context of
    32,768 tokens or less, which on a laptop-like setup takes the request from about 7,000 tokens to about 3,900. Left: a
    measured comparison on a real model, previewing a feed's items without following it, and SmartHarness's native
    delegation.* Instead of one run seeing every collector's, plugin's and MCP server's tools and CODEX's own calls,
    each becomes a specialist with a fresh window and only its own tools, and the orchestrating run sees one "ask the
    <part> agent" tool per specialist.
    - **Why:** SmartHarness built this (its doc 1, "Agents") and measured it: on its scaled eval (26 servers, 116 tools,
      22 tasks) a 4B model passed 0/66 with one flat tool list and 54/66 with specialists, with tool choice at 18%
      against 91%. CODEX's flat list grows with every plugin added.
    - **Where:** CODEX's engine layer, so every engine gets it. Specialists are generated from what is installed, with
      optional guidance per plugin, not hand-written files. Every specialist call still goes through the action
      policy, fencing, tainting, hosted screening and the hosted log.
    - **When it runs:** on for local engines and many plugins, off for large hosted models, user-settable.
    - **SmartHarness engine:** CODEX passes its generated specialists and tools in, which needs SmartHarness to accept
      agents and tools from the caller instead of its own folders.
    - **Costs:** a routing call plus a run per specialist, so more model calls; context lost at hand-offs, answered as
      SmartHarness does by pinning the user's own words into every brief.
    - **Order:** after the local gpt-oss-20b engine is set up and a real-model run gives a baseline to measure against.

**Sources to start with:** X-Tasks and Trilium, read-only until the bugs are ironed out.
*The owner withdrew the read-only rule for sources on 2026-11-28: each source app's specialist gets the full powers of
its app's MCP server. Built the same day (doc 1, "Specialists" and "Declared configuration"): a declared MCP server
naming a collector (`collector: "x-tasks"`) gives that app one `ask_` tool whose specialist has the collector's read
calls and every tool of the server, each change under the action policy (a proposal until the user sets a level) and
every other safeguard; and every collector that can reads an item whole and live with `get_source_content`, Trilium
with its labels and relations, X-Tasks with its full notes, tags, due date and parent, never kept. CODEX's own calls
still never change an item in its app; decision 2 holds, since what is read is not stored.*

## Known gaps

As of 2026-11-26 (closed on 2026-11-26: CODEX answers the four standard item calls; a reply's tool calls show where each
was made in it; a token can no longer restore or delete the server's backups; proposals carry their evidence and
applied changes can be undone; a link or entity added through a token or MCP is a program's proposal; History brings a
removed context back with its links; blueprints, jobs and the Inbox are built; closed on 2026-11-27, after a second run
on a local 4B model: the token estimate follows what the engine reports instead of keeping its most cautious ratio,
over-long earlier messages are shortened before whole turns are left out, the Thinking row opens to ten lines and
follows the stream, an absolute `CODEX_USER_DATA` and `CODEX_SOCKET` are honoured, the index's last problem is in plain
words and clears when the embedder answers or its settings change, a proposal's "From" names only what its run had in
front of it, Suggest links is shaped for a small model, similar items are judged against the rest rather than a fixed
cosine, a job's conversation is no longer the pane's default, and each tool plugin has a "May be sent to a hosted engine"
mark, without which a hosted engine is not offered its tools and is sent nothing that drew on them; the
self-maintenance loop is built and one device, chosen in a synced setting, does all background work; that mark starts
on for the bundled Web plugin alone, so a remote MCP server holding private data is not sent to a hosted engine until
the user marks it; a local MCP server's command runs only on the device that added it, and moving it to another is the
user's at the page after reading the command; a proposed interest is in the Inbox, accepted there only through its
dialog):

- No real model has run a background job: a scripted fake engine has, in tests and in the desktop app. How a real model
  keeps to a job's instruction with nobody to ask, and how many rounds and tokens real jobs need, is unknown.
- A job the engine asked for and the user approved is recorded as made by the user; only one the engine made at a level
  that let it is recorded as made by the engine.
- Background runs apply only `background`-level changes and propose the rest; a `restricted` change is still refused,
  not proposed.
- "Every so many" schedules count from the last run or check, and times of day are in the local time of the device that
  runs jobs, so moving that switch to a device in another time zone moves the times.
- The server sends no notifications; only the desktop daemon notifies, through `agent/desktop_notify`.

- No real model has run Suggest links in the background; the scripted fake engine has, in tests. How many contexts a
  day the default budget (four runs, 24 model calls, 60,000 tokens) covers on a real local model is unknown.
- The device that runs background work is chosen in a synced setting; two devices starting at once with none chosen
  can each name itself before they sync, and the one whose write syncs last wins. Until then both may do the work, as
  before.
- Every device keeps its own index, so "Refresh the index" and "Embed documents" run on each, and each embeds with its
  own embedder; a device that is not chosen still reads items' text from their apps for its own index.
- A pass after a write still reads up to 50 items' text from their apps outside any budget, so search finds a change at
  once; reading text is the only part of a maintenance job a budget's time limit cannot stop mid-way, since an app's
  text call is not stopped part way.
- The digest is written at the first look of a day that finds something to say, covering the day before; it is not
  held for a time of day.
- Ending links covers items an app no longer has (`missing`); a context or entity removed already takes its links, as
  before. Ending a link the user made at `background` level is listed in the run but has no undo of its own; the link
  can be opened again by clearing when it ended.
- Likely duplicate entities are found by a shared name or other name of one kind only; nothing finds two names of one
  person, which waits for an engine.
- How well a real model extracts entities and proposes links is unverified; only a scripted fake engine has proposed.
  Suggest links in its new shape (its graph in the instructions, four tools, six rounds) has not been run on a real
  model.
- The Claude-subscription engine is not built.
- No real model has answered through the SmartHarness engine (2026-11-27): a scripted model has, in tests (through a
  fake OpenAI-compatible server among them), and in the built desktop app, where a reply called `list_contexts` through
  the bridge and wrote nothing under SmartHarness's own folders. Unknown on a real
  model: whether a small model's decisions choose `act` for CODEX's tools (SmartHarness offers connected tools only to
  acting tasks, so a task that decides `research` or `files` reaches no tool at all), how many model calls and tokens a
  reply takes, whether CODEX's instructions leave a 4B model at 8,192 tokens room to work, and whether llama.cpp's server
  and Ollama keep every step to its `json_schema` reply format.
- Each SmartHarness model call counts as a round, so a background job's round limit (set for the direct loop's tool
  rounds) stops a task tree after a few steps; a job meant for it needs a higher limit.
- SmartHarness is used through its exported `TaskTreeRun` and a stand-in for its `Toolbox` class, with two methods
  overridden, rather than through `executeTaskTree`, so a change to those inside SmartHarness can break the engine
  without a type error. What SmartHarness would need so that it need not be (for its maintainers):
  1. `executeTaskTree` options to run with no built-in tools and no automatic web search, and to take the caller's
     tools as a `ToolboxLike` (definitions and a call) rather than only through MCP servers, offered to whichever
     approach uses tools, not only `act`.
  2. A way to say the run has connected tools for the decision's note and for `canAct` without an MCP server.
  3. An option to read no instruction, skill or agent files (`loadSkills` reads the config folder and the filesystem
     root whatever the run's instructions are), and an exported `Toolbox` interface, since the class has private
     fields and a stand-in must be cast.
  4. `node-llama-cpp` as an optional peer dependency (it is imported lazily already), so an application that supplies
     its own `ModelSource` installs no llama.cpp builds and needs no override.
  5. The conversation so far as an input of its own, rather than folded into the standing instructions.
- The eval of step 9 is not built: no switch records runs for replay. It needs a per-device, unsynced setting and a
  local folder on both the server and the desktop, which CODEX has no shared place for yet.
- Engine-written tools (decision 5's fourth place) are not built. No real model has used a plugin tool: a scripted fake
  engine has, in tests and in the desktop app, and only fake MCP servers have been added.
- MCP servers that ask for OAuth, prompts and resources are not supported; only tools, with a bearer token at most.
- A local MCP server added before 2026-11-27 recorded no device, so it starts nowhere until the user moves it to one
  under Settings → Plugins.
- No hosted model has been tried. A local 4B reasoning model (llama.cpp's server, 8,192 tokens of context, on a CPU)
  answered end to end on 2026-11-26, and again after the first fixes: tool calls, proposals, trusted sources and
  stopping worked. What the second run found (requests settling far under the context, a huge message costing every
  older turn, a cramped Thinking row, an unclear index problem, a "From" line naming sources never read, Suggest links
  reading without proposing) is fixed, but not yet tried on a real model again.
- A connection's kinds are read when its tools are listed, not on each refresh, so a kind an app adds later shows once
  the connection is refreshed.
- CODEX's own items (`codex://entity/<id>` among them) are not read by the index's `app_link` rule as links to
  entities, and the graph gives an entity node no `uri`; the item calls' links open entities on the Graph page.
- A device still on the shape before conversations were items deletes, after any write of its own, the messages of
  every conversation whose id is not a context's, and syncs those deletions; every device should be updated together.
- Undo covers contexts only: a change's effect on the graph (its links closed or removed with a context) comes back
  with the context, but an item row a change made stays, as items always do.
- A change applied while another write runs at the same moment (an index pass or sync on the desktop) could count that
  write's context versions as its own; changes are synchronous, so only a slow call, such as following a feed, can.
- No real model has written, amended or followed a blueprint; a scripted fake engine has. Recall by words is a rule of
  shared content words with an English stop list, so a blueprint written in another language matches by meaning only.
- Search's meaning rule (`meaning_floor`) was set on one real run's scores, with the unrelated documents' scores filled
  in from the range it gave; a run with a real model should check it on a larger set. Search's scores with real
  embeddings, the embedder's query prefix, and similar-item proposals, which now use the same rule, are all still
  untested on a real model.
- No real model has set a mood; the scripted fake engine has, in tests and in the desktop app. How often a real model
  calls `set_mood`, and whether the tone line keeps to tone, is unknown.
- A sad or celebrating mood "ends with the topic" when a later reply in its conversation does not set it again; a reply
  that stays on the topic without setting it ends it too.
- A date's mood is read in the local time of the device answering, the server for a browser.
- Drives (levels that start jobs) are not built; a mood starts nothing, by design.
- No real model has researched an interest or proposed one; the scripted fake engine has, in tests and in the desktop
  app, against a fake search engine and fake pages. How well a real model keeps personal details out of a proposed
  topic, and how much a run finds within its budget, is unknown; the user's reading of the topic at acceptance is the
  guard.
- A research run's tools are the Web plugin's alone: an interest cannot be researched through another plugin or MCP
  server, and the Web plugin must have a search endpoint.
- The topic is sent as accepted, but what the engine types into each search is its own choice; the run holds nothing
  private to put there, and each search is in the hosted log like any other use of a tool that sends outside.
- A finding taken out of every context stays as an item in no context, as items do; its interest no longer counts it.

## Later, as separate projects

- **A mail application** with an MCP server: X-Mail, seeded by the mail code moved there from `legacy/`.
- **X-Contacts.**

## Risks

- **Injected instructions** in mail, pages and files: the trust rule under "Action policy".
- **Wrong links trusted:** every model-made link is a proposal with its evidence until accepted.
- **Hosted engines see personal data:** the per-source mark in decision 6, and a log of what was sent (both built).
- **Background cost:** budgets per job, and no model call when nothing changed (built 2026-11-27).
- **Mood that flatters:** the limits under "Mood and curiosity" (enforced in code and tests since 2026-11-27).

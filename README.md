# CODEX

<a href="https://liberapay.com/BeatLink/donate"><img alt="Donate using Liberapay" src="https://liberapay.com/assets/widgets/donate.svg"></a> <a href="https://ko-fi.com/I4V52ANK6N"><img alt="Support me on Ko-fi" src="https://ko-fi.com/img/githubbutton_sm.svg"></a>

A personal knowledge base on its way to being a personal assistant as well. CODEX keeps one tree of subjects, ever more
specific beneath broader ones, such as Career › Qualifications › University degree › Semester 4 › JavaScript class ›
Test on Monday, and files under each the tasks, notes, files, emails and links that belong to it, from the apps that
keep them. CODEX never keeps the items themselves: each is a pointer with what was last seen of it, and it opens in its
own app. The calls and some of the words below still say "context", the name a node of the tree had before: a context
is a note that has nodes beneath it, and every call that takes one takes any node.

**The assistant is coming back.** CODEX was an assistant on [SmartHarness](https://github.com/x-tech-laboratories/SmartHarness)
until version 0.2.1; from 0.3.0 it is built on the code of X-Context, a separate application whose code became CODEX's
skeleton on 2026-11-26 and whose repository no longer exists. The conversation pane, its
engines, the action policy, the Inbox, the background queue and the graph view are back, as
[the merge plan](docs/developer/done/merge-with-x-context.md) sets out. What is left of the old assistant's code,
such as its workbench and command line, sits in [`legacy/`](legacy/README.md), where nothing builds or tests it.

- **The tree** is in the sidebar, every node in it: notes, guidance, entities and, as they come, jobs and the rest,
  each with a dot in its type's colour. Any node can have nodes of any type beneath it, so a job sits beneath the note
  it watches. Drag a row onto or beside another to move it; a node that genuinely belongs in two places can be put under
  a second parent with **Also put under…**, and shows there too as an italic "also here" row, while its breadcrumb
  follows its home.
- **Global** is the root of the tree: it is open whenever no other node is, and it cannot be moved, archived or deleted,
  though it can be renamed. Guidance directly under it is your standing guidance, given to the assistant in every
  conversation wherever it was started (long guidance is cut short there, with a pointer to the rest). Conversations
  started with nothing else open are Global's, items can be filed under it directly as a catch-all, and in Global search
  and the assistant cover everything.
- **A node's page** is the same outline for every type: its breadcrumb and name; its body, what it is for and where
  things are, in a card of its own you edit in place; what its type adds, such as a guidance node's kind; **Beneath**,
  the narrower nodes unfolding down to their items; **Items filed here**, each with a few words on what it is to the
  node, what the checks found (Missing, Not checked, Restates) and the other nodes it is filed under; and its
  **Links**. A task shows an empty circle while open and a ticked one once done. **Move to…** and **Also file under…** on
  any item's menu move it to another node or file it under more; the conversations with the assistant are items too.
- **Collectors** are plugins that bring items from other apps. Each searches its app, or takes items typed in by hand,
  or is sent items from elsewhere, and says what became of them: a refresh keeps new titles and states, and marks
  missing an item its app no longer has.
- **Cards:** a node's items show as a list grouped by kind, as a **Graph** (see below), or switched to **Cards**, as cards in a grid you drag
  by their handle and resize from their corner (or move with the arrow keys, and resize with Shift and the arrows).
  **Grouped** puts a card per kind instead, such as one holding every task and one every link, each listing its items.
  Where each card sits is kept with the node, for each view, and syncs, but leaves no version in History.
- **Search** in the sidebar searches everything kept.

## Search

The **Search** page, and the assistant's `search_index` tool, look through a search index CODEX keeps beside
its data: every item filed under a node with your notes on it and, where its app can give it cheaply, its text (plain text
and Markdown files up to 256 KB, an X-Tasks task's notes, a Trilium text or code note), every node of the tree (its notes, entities and guidance among them),
and the conversations. It finds by words at once. To find by meaning too, run an embedding model, such as Ollama's
(`ollama pull nomic-embed-text`), and under **Settings → Index** pick **OpenAI-compatible embeddings** as the
embedder; its row holds the endpoint (`http://localhost:11434/v1` unless changed), the model, its dimensions (768 for
nomic-embed-text), an optional query prefix and an optional API key command. Some models, such as Qwen3-Embedding,
want an instruction before a search but not before what is searched; give it as the **Query prefix**, writing `\n`
for a new line (`Instruct: Given a search query, retrieve relevant notes and tasks\nQuery: `). Changing it embeds
nothing again. Embedding runs in the background and waits while the assistant writes a reply. A hosted embedder is
never sent text from a source not marked **May be sent to a hosted engine**. Settings → Index shows the last problem in
plain words, such as which endpoint could not be reached and what to do, with the raw message under **Details**, until a
later attempt gets past it; changing the embedder's settings clears it and is tried at once.

A document counts as found by meaning only when it stands out from how near everything else is to the same search,
since every model rates unrelated text somewhat near and each on its own scale: a search whose best match does not
stand clearly above the rest finds nothing by meaning, and words alone answer it. Items, contexts and entries rank
ahead of messages that score about the same; the first page gathers a conversation's matching messages under the
conversation, and the assistant's own search never finds the conversation it is answering in.

The index is a file of its own (`codex-index.db` in the desktop app's profile, `<database>-index.db` beside the
server's), never synced and never in backups. It is safe to delete, and **Rebuild** builds it again from nothing.

## The knowledge graph

What CODEX remembers between conversations is kept as entries, each a node of the tree: notes, guidance, and the
people, organisations, topics, places and other things your items are about (entities, each with its kind and other
names), also joined by typed links (about, related to, depends on, or same as for two entities that are one). Where a
node sits in the tree matters more than its links. The graph draws those
entries and their links; the tasks, notes, files and emails themselves are never drawn, and CODEX never links one item
to another. An entry instead has the items it is about filed under it, and opens each in its own app. Each link says who made
it, where it came from, and when it was true; a link that stops being true is closed rather than deleted.

- **By the assistant:** it adds entities and links with the same calls as any entry, under the Action policy for each
  call and entry type (such as "Add entry (entity)"), every one asking first until you choose otherwise. Adding an
  entity already known by that name or another of its names, of the same kind, gives back the one already there.
- **Yours to decide:** a proposal waits until you accept or reject it, only from CODEX's own page; a rejection is
  remembered, so the same entry or link is never proposed again. Two entities found to be one are joined, never merged,
  and the join can be undone; background work only ever proposes a join, for two of one kind that share a name.
- **By other programs:** an entry or link added through a token or MCP is proposed, made by a program, and waits for
  you; what you add at CODEX's own page is yours and accepted at once.

**Seeing it:** **Graph** beside List, Cards and Grouped on a node's page draws the node, every node beneath it and
those linked to them, with proposed links dashed; **Show everything** widens it
to every entry, which the **Graph** page in the sidebar also draws, with a box to find an entry by name. Entities are
hexagons and every other entry a circle. Choosing an entry shows its type, title and text beside the
drawing, its links with who made each, and the items it references, each opening in its app: link it to another entry
found by search, close or remove a link, accept or reject a proposal, or rename, remove or join an entity (and undo a
join). **Proposals** under the drawing lists what waits, with where each came from, to accept or reject one by one or a
ticked selection at once. Every entry and link is also in a list under the drawing, worked by keyboard. **New
entity…** adds one by hand.


## Entries

CODEX is moving what it knows into entries: short, typed records of its own, such as a **note** of what a group of
tasks and notes is for, linked to each other and pointing at the items in their apps by id rather than copying them.
Each says who made it and where it came from. What you write is yours at once; what another program writes through a
token or MCP is proposed for you to accept or reject; the assistant's changes follow the action policy, with a level
for each kind of entry under **Settings → Action policy**. Entries keep their history and sync like the rest; the API
and MCP offer their calls.

**Notes** in the sidebar lists your notes. Choose one to see it beside the list as the Graph page shows an entry:
change its title and body, retire it or bring it back, remove it, link it, and see the items it references, each marked
**Missing** when its app no longer has it, **Not checked** when CODEX keeps no pointer to it, or **Restates** when the
note repeats the item's state, a date its app holds or a run of its words, which is for you to trim. Reference an
item by finding it or typing its id. When you write to the assistant, the notes and other entries that match your
message in the context you have open go with it, each naming its items by id and title only, so the assistant reads
an item from its app before acting on it; a note above the reply names them.

## The assistant

The **Assistant** pane on the right, opened and closed from the robot button in the top bar, holds conversations with
CODEX about the context that is open. A context can hold as many conversations as you start: each is an item of the
context, listed with its tasks and notes in every view, with its title (its first message until you rename it), its
latest exchange and when it was last used, and like any item it takes a note, moves to another context and can sit in
several. The pane shows the context's most recently used conversation, leaving aside those background jobs run in; the
title under the face opens a list of the others, showing which have a reply being written, with the jobs' under their
own heading, and **+** starts a new one. A reply keeps being written while you look
at another. Its ⋮ menu renames, moves, adds to more contexts, copies the conversation's `codex://conversation/<id>`
link, or deletes it. With no other context open, the pane is on Global and holds Global's conversations. Taking a
conversation out of the last context holding it deletes it, after asking; deleting a context deletes the conversations
no other context holds.

Its face sleeps until an engine is set up, thinks while it writes, and smiles or frowns for a moment when a reply ends.

**Mood.** Between replies the face shows the assistant's mood: neutral, happy, celebrating, sad, curious or a little
concerned. A reply may set it with its `set_mood` tool when the conversation gives a clear reason, such as celebrating
your news or being sad with you about a loss; that runs at once, since it changes nothing of yours, and shows among the
reply's tool calls. A date you list under **Settings → Assistant → Mood → Dates to remember** (a birthday, a day to
celebrate, or a day to remember quietly) sets it all that day, under any mood a reply sets; background work finding
something new leaves it mildly curious, and a job failing mildly concerned. A mood fades to half each hour and is
neutral again within the hour or two; a sad or celebrating mood a reply set ends when a later reply in that
conversation does not keep it. Hover over the face, or tap it, to see the mood and why. While **Mood colours the tone of
replies** is on, the assistant is told its mood, never why, so it cannot take the reason for something you just said; it
is told to colour its tone only and to set the mood again only when your newest message gives a new reason, and setting
the mood it already has changes nothing. It is told the rules that a mood never
changes a fact or an assessment, never flatters, never asks for your attention, never blames you and is never a reason
it gives you to do something, and that agreeing with you is not a mood. The mood is never an input to the action policy,
what reaches a hosted engine, which tools are offered or any budget, and it never notifies you, adds to the Inbox or
starts anything. The mood is kept from a hosted engine when the reply that set it read a source not marked for one.
Turn **Mood** off and the face stays neutral, showing only when it is thinking. These switches and the dates are yours
alone, at CODEX's own page.
Enter sends, Shift+Enter starts a new line, and **Stop** ends a reply early. Each tool call it made shows where in the reply it
was made, and folds open to show its arguments and what came back. Wide tables and code in a reply scroll sideways on
their own. While a reasoning model thinks, a folded **Thinking…** row opens to about ten lines of its
thinking, following it as it streams unless you scroll up. The thinking stays with the reply, folded under **Thinking**
where it happened, between the text and tool calls, and syncs with the conversation; it is never sent back to the model.
Turn **Keep thinking** off under **Settings → Assistant → Engine** and it shows only while the reply is written. When a reply fails, the pane says what happened
and what to do in plain words, with the raw message folded under **Details**.

**Setting up an engine,** under **Settings → Assistant → Engine**: pick the engine under **Answering**, then open its row
and fill in its settings.

| Engine | Settings |
| ------ | -------- |
| Anthropic | the model (`claude-opus-5-5` unless changed), the window size, the tools offered, and an API key command |
| OpenAI-compatible | the endpoint, ending in `/v1` (empty for OpenAI's own), the model's name there, the window size, the tools offered, and an API key command |
| SmartHarness (experimental) | off until its row is turned on; the endpoint and model as for OpenAI-compatible, the window size, the longest step, levels of subtasks, most tasks, tool calls a task, the tools offered, and an API key command |

**Choosing the model.** For OpenAI-compatible and SmartHarness the **Model** setting lists the models the endpoint
offers (asked at its `/models` with the engine's own key, which is never shown) and still takes any name typed, for an
endpoint that lists none. The pane's head shows the same list beside the engine as a compact picker: a model picked
there answers from the next reply on, and is kept. A llama.cpp router (`llama-server --models-preset <file>`) holds
several models and loads the one a request names, unloading the last, so the list says which is loaded, and the pane
says the first reply after a switch may take a minute or more while the model loads. Each reply names the engine and
model that wrote it, so a switch shows in the conversation.

Embedders, which give the search index its sense of meaning, are plugins too; see [Search](#search).

The **API key command** is a program whose first line of output is the key, such as `pass show anthropic/api-key`. It
runs each time the engine answers, where CODEX's data is (the desktop app's daemon, or the server), and the key is kept
nowhere: not in the database, a log or what the page reads. On a NixOS server the service has no home folder and a
bare `PATH`, so give the command by its full path.

**A local model** needs no key: run an OpenAI-compatible server such as Ollama (`ollama serve`, then
`ollama pull qwen3`) or llama.cpp's `llama-server -m model.gguf --port 8080 --jinja`, choose **OpenAI-compatible**, and
give its endpoint (`http://localhost:11434/v1` for Ollama, `http://localhost:8080/v1` for llama-server), the model's
name and its window size: how many tokens it reads at once. The model has to support tool calls to read or change your contexts.

**Running a small local model.** Give the engine the window size the server really has (its context size there: llama-server's `-c`, Ollama's
`num_ctx`); CODEX fits every request into it. It counts its instructions, the tools as sent and a reply, estimates
tokens cautiously at first and then by what the server reports each request cost, tightening at once when a request
comes in larger than estimated and loosening as reports show room, so requests grow toward what fits. When the
conversation is too long it first shortens the middle of over-long earlier messages, then leaves out the oldest
messages, then shortens the middle of your newest one, for that request alone, saying so in the pane. When all the tools would take half the window or more it offers the model a core set of twenty-seven tools
(the reads, reading and adding from the source apps, the most-used changes and the proposing calls, briefly described) instead of all of them, which keeps the prompt to about a
quarter; **Tools offered** in the engine's settings chooses **Automatic**, **Core set** or **All tools**. Expect a
4B model on a CPU at 8,192 tokens to spend a minute or more reading the prompt before its first word, longer on a
cold start, and a reasoning model to think for a while first, which the pane shows as it goes. If the window is too
small for the instructions, the tools and a reply, nothing is sent and the pane says to raise the window size or
start a new conversation.

Tool plugins and MCP servers can add hundreds of tools, far more than a small model can read. **Specialists** in the
engine's settings hands each plugin to a specialist instead: the model sees one tool per plugin, such as
`ask_x_budget`, listing what its tools are called, and asks it in plain words. The specialist is a fresh run of the same
engine with only that plugin's tools, your latest message and the request, and it answers briefly with what it found or
did. Its tools are under the same action policy, marks and log as everywhere else, its changes are proposed to you as
usual, and its calls show inside the ask in the reply. **Automatic** (the default) does this when the plugins' tools,
fully described, would take half the window or more, so a local model with a small window gets specialists and a
large hosted model usually sees the tools themselves; **Always** and **Never** fix it. A specialist takes at most 8
rounds and 12 tool calls, cannot ask another specialist, and stops with the reply. CODEX's own calls go to specialists the
same way: `ask_tree` holds every call that changes the tree, its nodes, their links and the items filed under them, such
as moving or merging two nodes, while the model reads the tree itself one level at a time with `list_nodes`,
`list_node_items` and `get_node_path`, each answering a page at a time. Asked to read, a specialist answers with the data
alone. What CODEX tells the model with your message, such as the date or what became of a change, is labelled as
CODEX's, never yours.

**SmartHarness (experimental)** works each message as [SmartHarness](https://github.com/x-tech-laboratories/SmartHarness)'s
task tree: it decides how to do the task, may split it into subtasks, acts through CODEX's tools, writes, checks the
result against what was asked and revises once, one narrow step per model call, which helps a small local model and
costs many calls a reply (a single task takes three to six, more with tool calls). It reaches the model through the
same client as **OpenAI-compatible**, so point it at the llama.cpp server or Ollama you already run (it is local by the
same rule); it cannot load a GGUF file itself, since CODEX installs SmartHarness without llama.cpp. It acts only
through the tools CODEX offers the reply, under the same Action policy, marks and log, never SmartHarness's own web,
file or test tools, and it keeps nothing: no knowledge store, memories, background research, agents or skills of
SmartHarness's. The pane's Thinking row shows each step as it runs, and a note under the reply says how many tasks met
what was asked and how many model calls it took. Each model call counts as a round toward a background job's limit.
No real model has answered through it yet.

**What it can do:** read and change contexts and their items, search the collectors and bind nodes to their groups, through the same
calls the API and MCP serve; never your settings, plugins, accounts, sync, backups or History. Each kind of change has
a level under **Settings → Assistant → Action policy**: **Never**, **Ask me first** (the default for every change),
**Allowed while I'm in the conversation**, or **Allowed, even in the background** (for its jobs, below). A change that has to ask shows as a card in the conversation with **Approve** and **Reject**, and under
**Why, and from what** the message that asked for it and what the assistant read first, quoting another app's text only
when that app is marked **May be sent to a hosted engine**. Answering a plain yes, such as "yes" or "go ahead", right
after a reply that proposed changes approves the changes that reply proposed, and only those, as **Approve** does; a
plain no rejects them; anything else leaves them waiting, and the assistant is told so. Only your own answer at CODEX's
page counts: the same words sent by a program with a token or through MCP decide nothing. A list of changes it asked you
to confirm becomes the tasks in its working memory, so the next reply carries on with what is left. Every change it made, by your approval or on its own, has
**Undo** on its row in the conversation for as long as nothing has changed those contexts since; the undo goes through
History and is noted in the conversation, and only you can do it, from CODEX's own page. A change History keeps nothing
of, such as a refresh, says on its row that it cannot be undone. Once a reply
has read text that came from another app, such as an item's title or a search, every change it asks for waits for you,
whatever its level, since that text could carry someone else's instructions.

**Blueprints** are the workflows you teach it. When you work through a task together, such as sorting mail, and give
it rules and an order of steps, ask it to save them (or pick **Save as blueprint** from the pane's ⋮ menu): it proposes
a blueprint, a title, a sentence saying when it applies, and the rules and steps in Markdown. A proposed blueprint, or
a proposed change to one, shows as a card in its conversation and on the **Blueprints** page with its whole text, or,
for a change, what it adds and takes away, and does nothing until you **Accept** it; only you can, from CODEX's own
page. Each time you send a message, CODEX itself matches it against the active blueprints that apply where you are
(the open context and the contexts above it, up to Global, whose blueprints apply everywhere): by its words, and by meaning too once an
embedder is set up, picking only those that stand out, at most three and about 4,000 characters. The ones that match
are put in the assistant's instructions with a note above the reply saying which were recalled, and the assistant is
asked to say which it follows. A blueprint is an item: it lists in its context with its own icon, moves like any other
item, opens in the workspace at `codex://blueprint/<id>`, where you edit its title, "applies when" and steps, choose
where it applies, retire it so it is no longer recalled, or delete it; History keeps each version. Those that apply
everywhere, which are Global's, are on the **Blueprints** page in the sidebar, and **New blueprint…** in a context's menu writes one there.
What you write or edit yourself is active at once; one added through a token or MCP is only proposed. A proposed
blueprint written after reading another app's text carries that app as its source, so a hosted engine is not shown it
until you accept it, after which it is your own.

**Guidance** in the sidebar shows, in one place, everything you have told the assistant about how to work, kept as
guidance entries in its memory: what goes into every conversation; each context's, which goes into its conversations
and those of the contexts inside it (cut, with a pointer to the rest, past 1,500 characters); how information should be
linked together and used, which the tree's specialist is given whole and a conversation shortened; each app's and
plugin's guidance, the same text as under **Settings → Plugins**; the conventions you keep, such as how tasks are
titled, which the assistant follows too, in a section of their own; and the blueprints, your workflows. Each place is
edited in place and changes the same entries a context's page or Plugins does; a context's Guidance and each guidance
field under Plugins have **Open in Guidance**, and each place links back. When you state a standing rule or preference, or answer a question in
a way that should hold next time, the assistant offers to save it in the right place (asking you which when unsure)
with `set_guidance`, a change under the action policy at your levels for guidance entries: it waits in the Inbox with
what would change until you approve it, unless you set those levels to auto, and History keeps every version.

**Jobs** are the assistant's own recurring work (your own recurring tasks belong in X-Tasks): a title, what it does,
written as you would ask it, the context it works in, when it runs (every so many minutes, hours or days, or at a time
on chosen weekdays), whether it runs only when something in its context changed since its last run, and its limits:
the most rounds and tokens one run may use and the most runs a day. Make them on the **Jobs** page or from a context's
⋮ menu, or ask the assistant in a conversation: adding, changing and removing a job are changes under the action
policy like any other, so by default its request is a card you approve. Each run is an ordinary reply in a
conversation of the job's own, named after it in its context, with nobody present: only changes set to **Allowed, even
in the background** are made, everything else waits for you as a proposal, and text from other apps makes every change
wait as in a conversation. A run that reaches its round or token limit stops with a note saying so. The Jobs page shows
each job's schedule, next turn, latest run and the device that ran it, with **Run now**, an on switch and its runs.

None of the assistant's jobs runs until you turn on **The assistant's jobs** under **Settings → Assistant → The
assistant's jobs**, which also holds the caps on runs and tokens a day for every job together, with today's use. A job
never runs twice at once and runs once however many turns it missed; a conversation you are in always goes first, and
a job's run that is writing stops to make way and runs again at its next turn; a job set to run only on change makes
no call to the engine while nothing changed.

**Background work** keeps CODEX up by itself, under **Settings → Assistant**:

- **One device does it.** Since your data syncs to several devices and a server, only the one named under **Device
  that does it** asks your apps what changed, keeps the graph tidy, researches interests, writes the digest and runs the
  assistant's jobs; the others do none of it. The first desktop app or server to start is that device until you choose
  another. Every device still keeps its own search index up to date, since the index never syncs.
- **Pause background work** stops all of it, on every device, at its next safe point, until you turn it off.
- **Chosen by what changed.** Every 30 minutes (**Look for work every**) each job is asked whether anything changed,
  which calls no model and no app; a job with nothing to do does not run, and Settings shows why it last did nothing
  and how many times today it looked.
- **Maintenance** lists the built-in jobs, which can be turned off but not removed: **Refresh the index**, **Embed
  documents**, **Check references** and **Check restatements** (marking what notes reference, as on the Notes page;
the digest says what they flagged), **Tidy the graph** (proposing to join entities of one kind that share a name), **Research interests** (off until you turn it on; see **Curiosity** below)
  and a **Daily digest**: one Inbox entry a day saying what
  background work did and what waits for you, written without a model, and none when there is nothing to say.
- **Budgets.** Each job has its runs a day, the most it handles in one run and its longest run; Research interests
  also its model calls and tokens a day and its web requests in one run. A job that uses up a day's budget waits until the next day, and the digest says so.
  Each job's **Open** shows its budget with today's use, its last run and what it did.
- **Your rules still hold.** Background work changes something only where its level under the Action policy is
  **Allowed, even in the background**; everything else waits in the Inbox. It never writes to another app.
- **A local engine** does background model work unless you turn on **Background work may use a hosted engine**; with
  it off and no local engine, Research interests waits and says why. When it is on, the marks on your sources and tool
  plugins, and the log of what hosted engines were sent, still apply.

**Curiosity.** The assistant can keep interests of its own: topics it would like to read about on the public web for
its own knowledge, such as one a conversation showed you care about. In a conversation it may propose one
(`propose_interest`); it only ever proposes, and a proposed one waits in the Inbox. Under **Settings → Assistant →
Interests** you see each with its state
(proposed, accepted, paused, dropped), who made it and from which conversation; **Accept…** shows the exact topic, the
text a search engine is sent, and lets you edit it first, whatever the Action policy says; you can also add your own,
pause and drop them, and set the most accepted at once (five unless changed). With **Research interests** on under
Maintenance, the Web plugin on with a search endpoint, and a local engine (or **Background work may use a hosted
engine**), the job takes the accepted interest researched longest ago and has the assistant search and read about it
within its budget. That run is built to hold none of your data: it is told only the topic and the titles of what it
found before, and it may use only the Web plugin's two tools and one that saves a finding; no search of your items,
contexts, conversations, blueprints, mood or other plugins, and no open context. What it saves, at most three findings a
run with their addresses and date, goes in a context of its own, **The assistant's interests**, with one context inside
it per interest, where you can read, move or remove them. Findings count as the web's text: fenced when an engine reads
them, and kept from a hosted engine while Web is not marked for one. The digest lists new findings, a new finding leaves
the face mildly curious, ordinary search finds them, and the assistant mentions one only when it bears on what you ask.
A research run may propose one new interest, which waits for you like any other.

**The Inbox** in the sidebar, with its count, lists everything that waits for you, newest first: changes proposed in
conversations and jobs, with why and from what (for a change to guidance, what it adds and takes away); proposed links and entities; proposed blueprints and changes to them;
interests the assistant proposed; job runs that failed or stopped at a limit; and the day's digest of background work.
Each opens its conversation or page, and each can be approved or accepted, rejected, or for a run set aside, in place;
tick several to decide them at once after a confirmation. A proposed interest is never ticked: **Accept…** opens the
same dialog as under Settings, showing the exact topic sent to a search engine, and **Drop** drops it. On the
desktop the tray shows the count too, and while the window is not in front a notification says when a job left
something waiting (**Settings → Desktop app**).

**Privacy and trust by source:** each collector's row under **Settings → Plugins**, and each app's row under **Apps**,
has two switches, both off at first.
**May be sent to a hosted engine** lets its items, titles included, reach an engine a company runs, such as Anthropic, or
an OpenAI-compatible endpoint that is not on this computer or a private network; without it such an engine is told
only how many items were left out, so it can say so. A local engine sees everything. **Trusted content** says the app
holds only your own words, so reading its items no longer makes changes wait for you; context names and guidance you write
in CODEX never do. **Settings → Assistant → Sent to hosted engines** lists every reply a hosted engine wrote, with how
many items of each source it was sent, for 90 days unless changed. An earlier answer, an approved or rejected change, or
a message found by search that drew on a source not marked for hosted engines is withheld from one the same way;
answers kept before 2026-11-26 recorded no sources and are withheld from hosted engines. An earlier answer that drew
on a source not marked **Trusted content** makes the changes of every later reply in its conversation wait for you, as
reading that source again would. Your conversations' titles are your own words, and a reply is never shown another
conversation's latest exchange.

**Tool plugins** give the assistant prebuilt tools beside CODEX's own calls, installed like any other plugin. Each
appears under **Settings → Plugins** with its tools, each with what it does, whether it changes anything and whether it
sends what it is given outside this computer. Every tool is on once its plugin is, and can be turned off on its own;
small models (the core set) are offered a tool only when you tick **Also offer to small models** for it. CODEX stays
in charge of them as of its own calls: every call is kept in the conversation with its arguments and result, and what
comes back is fenced as outside data and makes the reply's changes wait for you, like another app's text, unless the
plugin is marked **Trusted content**. A tool that only reads runs at once; one that changes something has a level
under **Settings → Assistant → Action policy**, after CODEX's own, **Ask me first** until you choose another, and
approving its card runs it. Background jobs use the same tools under the same rules. Their names carry their plugin's
name, such as `web__web_fetch`, so they never clash with CODEX's own calls or each other.

What a tool plugin gives back is a source of its own, with its own **May be sent to a hosted engine** mark. Off, a
hosted engine is not offered that plugin's tools at all, since what they give back would be kept from it, and it is
never replayed an earlier answer, shown a search hit or sent anything else that drew on them, only a line saying it
was left out. The mark is on to begin with only for the bundled Web plugin, which reads public pages, and off for
every other plugin and every MCP server until you turn it on, since a server, even one at a remote address, may give
back what is private to you, such as a notes service behind a token.

A tool that sends what it is given outside this computer, such as a web search, is an outside destination like a hosted
engine. Each tool plugin has another mark, **May be used after reading private sources**, off at first: without it,
once a reply has had anything in front of it from a source or tool plugin not marked **May be sent to a hosted engine** (an item
listed in the open context's instructions counts), that plugin's outside-sending tools are refused for the rest of the
reply, and the assistant is told why so it can tell you. Each use of such a tool is listed under **Settings →
Assistant → Sent to hosted engines** with the tool, the engine that asked, and how many arguments of how many
characters it sent, never what. The assistant is told never to put personal details from your items into a search
query or a web address.

**The Web plugin** (bundled, off until you turn it on under **Settings → Plugins → Web**) offers two tools, both
reading only and sending outside:

- `web_fetch(url)` reads a public web page and gives back its address, its title, then its readable text, links kept as
  plain text with their addresses, at most about 10,000 characters of 2 MB read, within 15 seconds. It refuses anything
  but a public `http` or `https` address: loopback, private, link-local, shared, documentation, multicast and other
  non-public ranges, for IPv4 and IPv6 (an IPv4 address inside IPv6 judged as itself), a name with a password in it,
  and a port other than 80 or 443 unless you list it under **Other ports allowed**. The host's addresses are checked
  when the name is resolved, again as the connection is made, so a name cannot change its answer in between, and again
  after every redirect, at most five.
- `web_search(query)` answers from a SearXNG instance you name. To set it up, run or choose a SearXNG instance with its
  JSON format turned on (in its `settings.yml`, `search: formats: [html, json]`), and put its address, such as
  `https://searx.example.org`, in **Search endpoint**. CODEX then sends
  `GET <address>/search?q=<query>&format=json`, with no cookies or key, and gives the assistant the first eight
  results' titles, addresses and snippets. With no endpoint set the tool is not offered.

**Connections** connect an app once, by its MCP server: the assistant gets its tools, and when the app answers the
X-Tech item calls, as every X-app does, CODEX reads its items too (see [Connections' items](#collectors) below). So
adding X-Fitness, X-Budget or any X-app is giving its MCP address. Under **Settings → Plugins**, choose
**Add a connection…**, give it a name, and either:

- **A command on this computer (stdio):** the program that starts the server, by its full path or a name on the
  `PATH`, its arguments one a line, and the names of any variables of CODEX's own it needs, such as `GITHUB_TOKEN`. It
  is started without a shell, with only `HOME`, `LOGNAME`, `PATH`, `SHELL`, `TERM`, `USER` and the variables you name.
  It runs only on the device you add it from: the desktop app's daemon, or the server when you add it from a browser, so
  on a NixOS server give the program by its full path. The servers sync between your devices, but a command is never
  started on another one: there it shows as **Runs on** that device, and its tools are not offered. **Move to this
  device…** in its dialog shows the program, its arguments and the variables passed, and runs it here instead once you
  confirm. A server that exits or stops answering gives a plain error, with the last of what it wrote, and never
  stops CODEX; one left unused for two minutes is stopped and started again when next needed.
- **An address (streamable HTTP):** where it answers MCP (an X-app answers at `/api/mcp`, such as
  `https://tasks.example.org/api/mcp`), and a bearer token if it needs one, such as one made on an X-app's account page,
  kept like a plugin's key: never shown again, and kept when you save without typing a new one. A read-only token gives
  the app's items and its read-only tools alone.

CODEX lists the server's tools as you add it (and on **Refresh**), so a server that does not answer is not added. The
item calls among them are not offered as tools: they are how CODEX reads the app's items. A
tool the server marks read-only runs at once; every other tool counts as changing something and asks you first until
you set another level under **Action policy**. A command's tools, and those of a server on a loopback address, stay on
this computer; any other server's tools send what they are given outside. Each server is a tool plugin of its own with
its own **May be sent to a hosted engine**, **Trusted content** and **May be used after reading private sources**, can be turned off whole with its **On**
switch, and each of its tools on its own. Its tools are named after it, such as `mcp_files__read_file`, so a server
cannot take the place of CODEX's own calls, and what it says of its tools and what they give back reach the model fenced
as outside data, its descriptions clipped. Adding, changing, refreshing and removing a connection, above all the command
it runs, are yours alone: only CODEX's own page can do them, and the connections sync only between your own devices.

A tool plugin of your own is a folder plugin, like a collector, providing `tools`: a label and a list of tools, each a
name, a plain-words description, a JSON Schema for its arguments, `changes` and `sends_outside`, answered by
`call(name, args, signal)` with text. A tool that leaves either fact out is taken to change something and to send
outside; descriptions are shown to the engine fenced as outside data unless the plugin sets `own_words`. An optional
`description` says what the plugin as a whole is for, which its specialist's `ask_` tool shows.

The assistant's settings, the marks, the engine and embedder in use, every plugin's settings, the tool plugins' marks,
which of their tools are offered and at what level can be changed only on CODEX's own page; a token or an MCP client
can read them, with keys hidden, but not change them. The same holds for the connections, their addresses, tokens and
commands.

## Collectors

| Collector | Brings | Set up under Settings → Plugins |
| --------- | ------ | ------------------------------- |
| Files     | files and folders found by name, as `file://` links | the folders searched, one per line, and how deep |
| X-Tasks   | tasks, with whether each is done, as `x-tasks://task/<id>` links | the X-Tasks server's address and a read-only token from its account page |
| Trilium   | notes through Trilium's ETAPI, linked into its page | the Trilium server's address and an ETAPI token |
| Firefox bookmarks | bookmarks found by title or address, and each bookmark folder to bind to | the Firefox profile folder, or nothing for Firefox's default profile |
| Web links | web pages typed in by address and title | nothing |
| Email     | emails sent from Thunderbird with the X-Mail add-on, as `mid:` links keyed by their Message-ID | nothing here; the add-on has its own options |
| Connections' items | the items of any connection that answers the X-Tech item calls, such as any X-app, opening by the app's own links | each app under **Connections**: its MCP address and a token |

Files reads the disk of the machine its server or daemon runs on, so on a server it finds the server's files. Firefox
bookmarks runs in the desktop app alone: it reads a copy of the profile's `places.sqlite`, since Firefox keeps the file
locked, and what it brings syncs to the server and other devices like anything else.

**Connections' items.** Every X-app answers the same four read-only calls about its items (`list_item_kinds`,
`search_items`, `get_items`, `list_item_changes`), and an app whose items hold longer text a fifth (`get_item_texts`),
over its MCP server like every other call. So a connection whose tools include them, any X-app or any other app that
answers them, is a source of items with no plugin of its own: a collector named as you named the connection, with the
kinds the app gave, shown in the connection's row with the items' own **May be sent to a hosted engine** and **Trusted
content** switches (apart from its tools' marks). CODEX reads its items through those calls and nothing else: it
searches with `search_items`, and a refresh asks `list_item_changes` for what changed since the last refresh, so only
changed items are read again; an item the app deleted is marked missing. The index gets each item's full text where the
app answers `get_item_texts` for a kind that says `has_text`, read again only once the item's `changed_at` moved, and
otherwise its snippet; the text stays in this device's index and never reaches the synced store. Removing a connection
leaves the items it brought in their contexts as last seen. An app added for its items alone before connections (the
older **Apps** rows) shows as a connection at its address with `/api/mcp` added, keeping its items and marks; press
**Refresh** in its row to list its other tools.

**X-Tasks, both ways.** X-Tasks answers the item calls too, so it can be read either way. The **X-Tasks** collector
above knows more than the item calls say: it offers tags and tasks with subtasks to follow, gives a task's tags by
path and links a task to its parent. Use it for X-Tasks' items. An X-Tasks connection gives the assistant its tools,
and searches, refreshes and reads tasks, but follows nothing. The two keep their items apart (`x-tasks:<id>` and
`app.<name>:<id>`), so nothing moves from one to the other.

A collector of your own is a plugin in a subfolder of the plugins folder (`plugins_folder` in the server's config, or
`plugins/` in the desktop app's profile) whose `package.json` names its built server entry under
`"x-plugin": { "server": "dist/server.js" }`. It provides a `collector` as `src/shared/collectors/collector.ts` describes, an `engine` as
`src/shared/engines/engine.ts` does, or an `embedder` as `src/shared/embedders/embedder.ts` does.
Plugins run with the app's full rights and are not sandboxed, so install only plugins you trust.

## Bindings

A node can be bound to a group or container in another app: an X-Tasks tag (with the tags inside it) or task with its
subtasks, a Files folder, a Firefox bookmark folder. **Add binding…** in a node's **More** menu picks the app, what in
it to bind to, and a direction:

- **Pull** files what the group holds under the node; on every refresh new items join and items that left the group
  leave. An item you added by hand, or gave a note, stays.
- **Push** places the items filed under the node into the container, moving them there in their app (a file into the
  folder, a bookmark into the bookmark folder), when you sync the binding or a routing rule files them there.
- **Both** does each.

The node's page lists its bindings in a table, and the **Bindings** page lists every node's, grouped by node, with the
app, what each binds to, its direction, how many items it brought and when and how it last synced. Sort, filter and
group by any column, show and hide columns, and the table keeps how you left it. Tick rows to sync, change or remove
several at once; drag a binding onto another node's group to move it there; double-click a row to change it. **Sync
now** pulls and pushes at once, asking first when pushing would move items in other apps. Removing a binding asks
whether the items it brought go too. A red badge beside **Bindings** counts those whose last sync failed.

**From another app…** on the first page makes a note for each group you tick, already bound to pull it. It lists tags
and tasks with subtasks on tabs of their own, and what you tick stays ticked as you switch.

Its **Filter groups** tab makes contexts from a whole X-Tasks filter group: the group becomes a context, with a context
inside it bound to each of its tags (a tag under another tag of the group is left to its parent's context). A tag
added to the group later shows on that context's page under **New in …**, to add as a context with one click or to
stop suggesting.

X-Tasks offers the tags given by hand (not those it gives by a rule) and the open tasks that have subtasks. Done tasks
leave a bound node unless **Include done tasks** is on in the X-Tasks plugin's settings.

## The Thunderbird add-on

The add-on lives in [X-Mail](https://github.com/x-tech-laboratories/X-Mail), which says how to build and load it. In
its options, give the CODEX server's address and a token made on **Your account** with changes allowed. Then **Add to
context** on any email ticks the contexts it belongs in, with a note.

An email added this way opens through its `mid:` link, on a desktop where Thunderbird is set to open `mid:` links;
its Message-ID finds it wherever it was filed.

## Running it

```sh
nix develop ./nix         # Node 24 and an Electron that runs on NixOS
npm install
npm run build             # makes out/, with the password command
npm run seed              # sample contexts in dev-data/server/, and sample files for the Files collector
npm run hash-password -- dev-data/password.hash  # the owner's password hash, which the dev server reads
npm run dev:server        # the server on http://127.0.0.1:7770, with the data in dev-data/
npm run dev:web           # the page with live reload, reaching that server
npm run dev               # the desktop app, with its profile in dev-data/desktop
```

The desktop app opens the profile folder `CODEX_USER_DATA` names (an absolute path as given, a relative one from the
working directory), or the installed app's own when it is unset; a profile other than its own gets a daemon and socket
of its own. `CODEX_SOCKET` names the socket the window and its daemon share instead.

**Measuring a model's tidy-up.** `node evals/messy_tree/run.ts --endpoint http://127.0.0.1:8080/v1 --model <name>
--window 12288` builds a deliberately messy tree in a throwaway database, asks the assistant to tidy it through any
OpenAI-compatible endpoint, answers "yes" while changes wait and "carry on" while its working memory has tasks open, and prints how
many items sit under the right node, how many junk and duplicate nodes are left, and the calls and tokens it took.
`--auto` lets every change through at once, `--plan-first off` turns planning off, `--turns` caps the replies and
`--api-key-env` names the variable a key is read from. It is never part of the tests or CI.

`npm run build` type-checks and builds the page into `out/web` and the server into `out/server`; `npm start` runs it.
`npm run build:desktop` builds the desktop app into `out/`. The build draws the page's icons from `resources/icon.svg`.

## Configuration

The server reads a JSON file named by `CODEX_CONFIG`; `npx x-app config` prints the whole default:

| Field            | Means                                                     |
| ---------------- | --------------------------------------------------------- |
| `database`       | the SQLite file, made if missing                          |
| `backups_folder` | where the server's backups are kept                       |
| `plugins_folder` | optional; each subfolder a plugin, such as a collector    |

The address and port come from `CODEX_HOST` and `CODEX_PORT` (or `--host` and `--port`), 127.0.0.1:7770 unless set.
The owner's password hash is read from the file `CODEX_PASSWORD_HASH_FILE` names, which `npm run hash-password --
<file>` writes, asking for the password rather than taking it on the command line. An older accounts file with several
`name:hash` lines signs in with the first. The server syncs on port 27771, over TCP and UDP; `CODEX_PEER_PORT` moves it.

## Declared configuration

A machine's own configuration, such as its NixOS config, can set CODEX up so it starts connected: engines, the
embedder, which engine answers, the X-Tasks and Trilium collectors, the Web plugin's search endpoint and MCP servers.
It is a JSON file, `/etc/codex/declared.json` for the desktop daemon (`CODEX_DECLARED_FILE` names another, and empty
names none; a dev run with its own profile reads none) and, for the server, the file `CODEX_DECLARED_FILE` names:

```json
{
  "engines": { "codex.openai": { "endpoint": "http://127.0.0.1:8080/v1", "model": "qwen3-8b", "key_file": "/run/keys/engine" } },
  "engine": "openai",
  "embedder": { "endpoint": "http://127.0.0.1:11434/v1", "model": "nomic-embed-text" },
  "sources": { "codex.x-tasks": { "address": "https://tasks.example.org", "token_file": "/run/keys/x-tasks" } },
  "web": { "search_endpoint": "https://searx.example.org" },
  "mcp_servers": [{ "id": "x-budget", "name": "X-Budget", "address": "https://budget.example.org/api/mcp", "token_file": "/run/keys/x-budget" }]
}
```

- A secret is only ever the path of a file: `key_file` for an engine's or the embedder's API key, `<field>_file`
  (`token_file`) for a collector's secret field, `token_file` for an MCP server. CODEX reads the file each time it
  needs the secret, so a renewed token holds at once, and never copies it into the settings, sync, History, backups,
  logs or any call's answer. A file that is missing or cannot be read is said on its entry and leaves the rest working.
- A declared entry is this device's alone: never synced and never stored in the settings. Settings shows it as "Set by
  this computer's configuration", with its settings and "From a file" for each secret, and does not let you change or
  remove it, but for a declared engine's model: the declared model is only the default, and one you choose under
  Settings or in the pane holds over it on this device alone, never synced, and survives restarts (**Use** with the
  declared model's name goes back to it); the endpoint, key and the rest stay as declared. Your own entries beside it keep working. A declared plugin is on, the declared engine answers until you choose another under
  **Settings → Assistant → Answering** (your choice holds over it from then on), the declared embedder is the one in use, and a declared MCP server's tools are listed when the file is read and with **Refresh**.
- An MCP server may name the collector for the same app with `collector`, such as `"collector": "x-tasks"` beside
  its `id`, `address` and `token_file` (`collector = "x-tasks";` in the NixOS module). The assistant then asks one
  X-Tasks specialist that has both the collector's reads and every tool of the server, instead of one for each; only
  this field links them, never the address. Each change it makes through the server still waits for your approval
  until you set a level, and if the server's address is not this computer's, mark it **May be used after reading
  private sources** for its tools to run once the reply has read your tasks.
- Everything else holds as for your own entries: the marks start off (set them in Settings), an MCP server's tools
  that change something wait at `proposal`, and a hosted engine is screened. Only the page reads the declarations
  (`get_declared_config`, page-only); no token, MCP client or engine can read or change them or a file's content.
- The file is read again a few seconds after it changes. What is wrong in it is said under **Settings → Plugins**, and
  only that part is left out.

## The desktop app in the background

The desktop app runs as two processes: a daemon that holds the data and does the work, and the window that shows it.
The daemon keeps `codex.db` in the app's profile folder and serves the window on `$XDG_RUNTIME_DIR/codex/daemon.sock`.
The window first opens over most of the screen and then keeps the size and place you leave it at.
Closing the window leaves sync, backups, refreshing, the assistant's jobs and the MCP server running. A tray icon opens
the Inbox, showing how many things wait there, lists the top-level contexts to open and brings the window back; **Quit completely** there or under **Settings → Desktop app** stops the
daemon too. The daemon tells you with a desktop notification when a refresh finds items gone from their apps, and
when a job left something waiting in the Inbox while the window is not in front; each kind can be turned off under
**Settings → Desktop app**. The server sends no notifications yet. The app
opens `codex://context/<id>` links on that context, and `codex://conversation/<id>` links on a context holding the
conversation, with it in the pane.

## Signing in, sync, backups and history

These work as in every X-app on X-App's base app. An install has one owner and no other users: a browser signs in
with the password alone, and **Your account** turns on a second factor, shows where you are signed in and makes tokens.
Every copy backs itself up daily, keeping the last 14.

**Syncing your devices.** Each desktop and the server are peers, syncing over [js-libp2p](https://libp2p.io) through
X-App, Noise-encrypted, with no account involved. Link two of them once: press **Link a device** under **Settings →
Sync** on either one, pick the other from the devices found on the network (or type its address), and check that both
show the same code before accepting on both. After that, changes go both ways within seconds, pass on through any
device both reach, and a device that was offline catches up once it is back; **Remove** stops a device syncing.

A computer or server syncs on port **27771**, over TCP and over UDP (WebRTC-Direct), both of which a firewall must let
in; it was 7771 before. `CODEX_PEER_PORT`, the port under **Settings → Sync → Advanced** or the NixOS option `syncPort`
move it. Old and new versions do not sync with each other, so update every device together.

**Daemon settings**, folded at the end of the desktop app's Settings, choose which daemon the window works on: this
computer's, or another at its https address, signed in once with its owner's password. They also say whether web pages
on other devices may reach this computer's daemon, always over https. None of it changes sync between devices.

**Updating to the base app** (2026-11-28): a desktop that synced with a server through the old exchange is paired with
it again once, under **Settings → Sync**; nothing it holds is lost. The server moves its accounts from `codex.db` into
`accounts.db` beside it the first time it starts, after a backup, and tokens made before keep working. A desktop's
`backup-schedule.json` moves into its settings, and History's days into `history_days`. The server's backups are
the owner's to manage, but restoring one, deleting one or changing the schedule is done only on the page, signed in
with a password: every token is refused them, the owner's and a device's included, and MCP offers no backup call, since
a restored backup could rewrite the settings only you may change. Listing backups and taking one stay open to the
owner's tokens. Every change to a
node, its name, its place in the tree and the items filed under it, is kept under **History**, where any version can be
restored and a deleted node brought back, with what was beneath it and its links to what still exists; a refresh is left out, since it changes only what
the apps said.

**Updating to Global** (2026-11-27): the first time an updated copy opens its data, it makes Global, puts every
top-level context under it and moves the conversations and blueprints that were in no context into it; History shows
Global as first seen and each context it took in as edited. Every device does the same on its own, and since Global's
id is always `global`, sync merges them into one. A copy not yet updated keeps working: it sees Global as an ordinary
top-level context holding everything, and a context it makes at the top level, or a conversation it starts with none
open, lands in Global on the updated copies. Do not delete Global from a copy not yet updated, since that copy would
delete everything inside it too (History can bring it back); update every device instead.

**Updating to the tree of nodes** (2026-11-30): the first time an updated copy opens its data, every context becomes a
note with the same id in the same place, the items it kept and the items entries referenced become items filed under
them, and an entry's `part_of` links become its places in the tree. Every device does the same on its own. A copy not
yet updated keeps its own tree as it was, and the items it files do not reach the updated copies, nor theirs it, while
a context it makes or moves is taken in by them as a note in that place; update every device
([The tree and its items](docs/developer/architecture/contexts-and-items.md#a-device-not-yet-updated)).

## Coming from X-Context

X-Context was a separate application whose code became CODEX's skeleton on 2026-11-26; its repository no longer
exists. An X-Context database moves over through the JSON files of **Settings → Import and export**: export the contexts
in X-Context, then import that file in CODEX, which reads X-Context's exports as its own. Collector settings, such as
the X-Tasks address and token, are set again under **Settings → Plugins**, since the plugins now carry CODEX's ids.
The old CODEX's knowledge database is not carried over.

## Other programs: the API and MCP

Every call the page makes is open to other programs on the server, behind a token made on **Your account** and sent as
`Authorization: Bearer <token>`: `POST /api/call/<method>` with the arguments as a JSON list or by name as a JSON
object, `GET /api/openapi.json` describing every call, and `/api/mcp` serving each as an MCP tool:

```sh
claude mcp add --transport http codex https://<server>/api/mcp --header "Authorization: Bearer <token>"
```

The desktop app serves the same tools on its own data once **Settings → MCP server** is on, at
`http://127.0.0.1:3922/mcp`. `get_context` gives an AI client everything a context holds in one call. Plugin keys,
such as a Trilium token, are left out of what the API and MCP read.

Global's id is `global`. A call that takes a context, such as `send_message`, `list_conversations`, `add_context`,
`move_context`, `add_blueprint` or `add_job`, still takes `null` where it used to mean "no context": `null` now means
Global, so tokens, MCP clients and engines made before Global keep working. `remove_context`, `move_context` and
`set_context_archived` refuse Global with a plain message.

**Items for other apps.** Like every X-app, CODEX answers the read-only item calls of the Application Standard,
so another app or an assistant reads it with the same code it reads any X-app with, a read-only token being enough:
`list_item_kinds`, `search_items(query, limit)`, `get_items(ids)`, `list_item_changes(since, limit)` and
`get_item_texts(ids)`, which gives a context's guidance and a blueprint's body as Markdown; conversations and entities
have no text. CODEX's own
items are its contexts (name, its guidance as the snippet, `archived` as the status), its conversations (the title, the
contexts holding it and when it was last used, never a message) and its entities (name, kind and other
names, with `proposed`, `accepted` or `rejected` as the status). Ids carry their kind, such as `context:<id>`, and
links are `codex://context/<id>`, `codex://conversation/<id>` and `codex://entity/<id>`, which the desktop app opens
on the context, on the conversation in the pane, or on the Graph page at the entity. The tasks, notes and files a
context points to are not CODEX's items; their own apps answer for them.

## Not yet

- **More of the assistant:** SmartHarness as an engine, in the order
  [the merge plan](docs/developer/done/merge-with-x-context.md) gives.
- **Notifications from the server** through X-App's channels; only the desktop app notifies so far.
- **Android.** Collectors need Node, so a phone app would show what is kept but search nothing; it waits for collectors
  that run on the server alone.
- **CSV export.** Contexts export and import as JSON only so far.
- **A Firefox add-on.** Bookmarks are read from the profile on the desktop; an add-on, like the Thunderbird one, would
  send the page open in Firefox to a context.

## NixOS

```nix
inputs.codex.url = "github:x-tech-laboratories/CODEX?dir=nix";

imports = [ codex.nixosModules.default ];
services.codex = {
  enable = true;
  # The owner's password hash, such as a sops-nix secret; passwordHashFile, its name before, still works.
  adminsFile = config.sops.secrets.codex_owner.path;
  # Opens the page's port 7770, and syncPort (27771) on TCP and UDP.
  openFirewall = true;
  # Where devices reach this server's sync, if they should find it by address rather than only link from a code.
  syncAddress = "https://codex.example.org/api/";
};
```

The server is X-App's `services.<name>` module, built by X-App's Nix lib from `app.json`.

`programs.codex.enable` installs the desktop app, and `programs.codex.declared` writes the declared configuration
(above) for every desktop daemon on the machine and for the server, its secrets as paths:

```nix
programs.codex = {
  enable = true;
  declared = {
    sources."codex.x-tasks" = { address = "https://tasks.example.org"; token_file = config.sops.secrets.x_tasks_token.path; };
    mcpServers = [ { id = "x-budget"; name = "X-Budget"; address = "https://budget.example.org/api/mcp"; tokenFile = config.sops.secrets.x_budget_token.path; } ];
  };
};
```

A secret file must be readable by the user the daemon runs as; the server runs as a dynamic user, so its secret files
need a group or mode it can read. A path in the Nix store is refused, since the secret would be in the store.

`packages.default` is the server and `packages.desktop` the desktop app. The pre-merge assistant, with its `codex`
command line and `codex-daemon`, is CODEX 0.2.1.

## Layout

```
src/
  app.tsx      CODEX as one object (define_app), which X-App builds and runs as every host
  app.css      CODEX's own styles
  server/      services.ts with CODEX's work on the server and in the desktop daemon, the declared configuration, and
               the collectors, engines, embedders and tools that need Node
  main/        tray_menu.ts, CODEX's rows in the desktop app's tray
  dev/         seed.ts, the sample data
  web/         the React page: views.tsx with what the pages show, and contexts/, assistant/, settings/, history/
  shared/      the store every host runs: contexts/, collectors/, engines/, embedders/, conversations/, policy/, privacy/,
               search/, graph/, entries/, history/ and settings
scripts/       package_firefox_ext.ts, which packages the Firefox extension
evals/         messy_tree/: a messy tree, its answer key and a scorer for a model's tidy-up, run by hand
tests/         one *.test.ts per behaviour, mirroring src/ (shared/, server/, web/), and fixtures/
legacy/        the pre-merge assistant, kept for porting; not built or tested
docs/          user/ for people using CODEX; developer/ with goals, architecture, open-questions, decisions, roadmap,
               diagrams and done/
nix/           flake.nix building CODEX with X-App's Nix lib, its flake.lock, and module.nix for the desktop app and the
               declared configuration
app.json       CODEX's facts for Nix, written by `npm run facts`
config/        the Vitest config and the conformance baseline
```

## License

GPL-3.0-or-later.

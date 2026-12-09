---
title: Overview
sidebar:
  order: 1
---

A short tour of what CODEX is, what it is made of and which other apps it works with. Each part is explained in full
in the [README](../../README.md). If you build or host CODEX, see the
[developer reference](../developer/architecture/overview.md).

## What CODEX does

CODEX keeps one **tree** of the subjects of your life, ever more specific beneath broader ones, such as Career ›
University degree › Semester 4 › JavaScript class › Test on Monday, and files under each the things that belong to it:
your tasks, notes, files, emails, bookmarks and links. It does not copy them: each item stays in the app that keeps it,
and opens there. CODEX also has an **assistant** you can talk to about whatever you have open, and it only changes what
you allow.

## The parts

![The parts of CODEX: conversations, Inbox, the tree, search and the knowledge graph, with you, a model and your apps](../developer/diagrams/user-overview.png)

### Your knowledge

- **The tree.** The tree is in the sidebar, with Global at the top. Every note, guidance, entity and the rest is a node
  of it, any type beneath any other; drag one to move it, or put one that belongs in two places under a second parent
  too, where it shows as an italic "also here". An item can be filed under several nodes.
- **A node's page.** Open a node and the page shows where it sits, its body (what it is for and where things are) in a
  card of its own, what is beneath it unfolding to the items, the items filed here, each with a note on what it is
  there, and its links.
- **Views.** See a node's items as a **List**, as **Cards** you drag and resize, as **Grouped** cards per kind, or as
  a **Graph**.
- **Missing items.** An item its app no longer has is marked **Missing**, and a deleted conversation leaves its item
  behind marked deleted, so History can still put a node back with it. Global's page lists them under **Missing**:
  **Clear** one, or **Clear all**, to take them out of every node for good.
- **Bindings.** Tie a node to a group or container in another app, such as an X-Tasks tag, a folder or a Firefox
  bookmark folder. **Pull** brings its items in, so new ones join and finished ones leave on their own; **Push** places
  the node's items there; **Both** does each. Add one from a node's **More** menu (**Add binding…**). The **Bindings**
  page lists them all, grouped by node, with when and how each last synced: sort, filter and group the table, pick
  rows to sync, change or remove several at once, and drag a binding onto another node's group to move it. Removing
  one asks whether the items it brought go too.
- **Search.** The **Search** page searches everything kept: titles, your notes and, where it is cheap to read, the items'
  own text. Add an embedding model under **Settings → Index** and it finds by meaning too.
- **Knowledge graph.** What CODEX remembers, its notes and the people, organisations, topics and places
  your items are about, drawn with the links between them. What the assistant adds asks you first unless you allow it;
  what other programs add is proposed and waits for you to accept or reject.
- **Notes.** A note is a subject of the tree: what the items filed under it are for and where each is found, written
  by you or the assistant, pointing at the items rather than copying them. The **Notes** page lists them and flags one that points at something gone or repeats
  what an item says; the ones that match what you write to the assistant go with your message.
- **History.** Every change to a node is kept, and any version can be restored, a deleted node included with what was
  beneath it.

### Your assistant

- **Conversations** sit in the **Assistant** pane on the right. Each is filed under a node and kept like any other
  item. The assistant can read and change your tree and its items, search your apps, and use the tools you give it.
- **Working memory.** What the assistant holds while it works in a conversation: its tasks as a tree, each with its
  status and a note, and its notes and decisions. The **Working memory** page shows one conversation's whole, as it
  changes, with the text the assistant reads; the Assistant pane links to it once there is something in it.
- **Engines.** Choose what answers under **Settings → Assistant → Engine**: Anthropic, any OpenAI-compatible server
  (such as Ollama or llama.cpp on your own computer), or the experimental SmartHarness engine for small local models.
- **Action policy.** Each kind of change has a level: **Never**, **Ask me first** (the default), **Allowed while I'm in
  the conversation**, or **Allowed, even in the background**. Changes that ask show **Approve** and **Reject**, and
  every change can be undone.
- **Blueprints** are workflows you teach it, such as how you sort mail. It recalls the right one when a message
  matches.
- **Guidance** gathers everything you have told it about how to work, in one page you can edit.
- **Jobs** are recurring work you give the assistant, with limits on how much each run may do.
- **Background work** keeps search, the graph and your items up to date on one device you choose, and writes a daily
  digest.
- **The Inbox** lists everything waiting for you: proposed changes, links, blueprints, interests, failed jobs and the
  digest.
- **Mood and curiosity.** The assistant's face shows a mood that fades over time, and it can propose topics to read
  about on the public web, which you accept or drop. Both can be turned off.

### Your privacy

- Each app CODEX reads has two switches, both off at first: **May be sent to a hosted engine** and **Trusted
  content**. Without the first, nothing from that app reaches a model run by a company; a model on your own computer
  sees everything.
- Once the assistant reads text from an app not marked trusted, every change it asks for waits for you, since that text
  could carry someone else's instructions.
- **Settings → Assistant → Sent to hosted engines** lists what was sent, and to which engine.
- API keys are given as a command or a file and never stored by CODEX.

## What it works with

| App or service | What it gives CODEX | Set up under |
| -------------- | ------------------- | ------------ |
| X-Tasks | Tasks and subtasks; bind a node to tags or tasks | Settings → Plugins → X-Tasks |
| Trilium | Notes | Settings → Plugins → Trilium |
| Thunderbird (X-Mail add-on) | Emails you add with **Add to context** | the add-on's own options |
| Firefox | Bookmarks and bookmark folders (desktop app only) | Settings → Plugins → Firefox bookmarks |
| Files | Files and folders on the computer CODEX runs on | Settings → Plugins → Files |
| Web pages | Links you type in | nothing |
| Anthropic, Ollama, llama.cpp and other OpenAI-compatible servers | The assistant's answers | Settings → Assistant → Engine |
| An embedding model | Search by meaning | Settings → Index |
| Any X-app (such as X-Budget or X-Fitness), or another MCP server | Its tools for the assistant, and its items, read only, when it answers the X-Tech item calls | Settings → Plugins → **Add a connection…**, with its MCP address (an X-app's ends in `/api/mcp`) |
| A SearXNG instance | Web search for the assistant | Settings → Plugins → Web |
| AI clients such as Claude Code | Read and work with CODEX over MCP | Your account (tokens), or Settings → MCP server on the desktop |

## Where it runs

- **In a browser**, signed in to a CODEX server.
- **As a desktop app**, which keeps running in the background after you close the window, with a tray icon showing
  how many things wait in the Inbox.

Your desktops and your server keep the same data by syncing with each other (**Settings → Sync**), and each copy
backs itself up daily.

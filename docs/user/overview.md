---
title: Overview
sidebar:
  order: 1
---

A short tour of what CODEX is, what it is made of and which other apps it works with. Each part is explained in full
in the [README](../../README.md). If you build or host CODEX, see the
[developer overview](../developer/architecture-overview.md).

## What CODEX does

CODEX brings together everything that belongs to one part of your life (your tasks, notes, files, emails, bookmarks
and links) in one place called a **context**, such as a kitchen renovation or this year's taxes. It does not copy
them: each item stays in the app that keeps it, and opens there. CODEX also has an **assistant** you can talk to about
whatever context you have open, and it only changes what you allow.

## The parts

```mermaid
flowchart LR
  You(["You"])

  subgraph CODEX["CODEX"]
    Contexts["Contexts<br/>your projects and areas"]
    Search["Search<br/>by words and meaning"]
    Graph["Knowledge graph<br/>people, topics, links"]
    Assistant["Assistant<br/>conversations"]
    Inbox["Inbox<br/>what waits for you"]
  end

  Apps["Your apps<br/>X-Tasks · Trilium · Thunderbird<br/>Firefox · files · other X-apps"]
  Models["A model<br/>on your computer, or a hosted one"]

  You --> Contexts
  You --> Assistant
  Apps -- "items" --> Contexts
  Contexts --> Search
  Contexts --> Graph
  Assistant -- "asks before changing" --> Inbox
  Inbox --> You
  Assistant <--> Models
```

### Your knowledge

- **Global and contexts.** Global is the top of the tree; every context sits under it, and contexts nest (Home holds
  Kitchen and Garden). Each has Markdown notes and its items grouped by kind, each with a note on why it is there. An
  item can be in several contexts.
- **Views.** See a context as a **List**, as **Cards** you drag and resize, as **Grouped** cards per kind, or as a
  **Graph**.
- **Following.** A context can follow a group in another app, such as an X-Tasks tag, so new items join and finished
  ones leave on their own.
- **Search.** The first page searches everything kept: titles, your notes and, where it is cheap to read, the items'
  own text. Add an embedding model under **Settings → Index** and it finds by meaning too.
- **Knowledge graph.** CODEX links what it holds to the people, organisations, topics and places in it. Links it can
  be sure of are made at once; the rest are proposed and wait for you to accept or reject.
- **History.** Every change to a context is kept, and any version can be restored, a deleted context included.

### Your assistant

- **Conversations** sit in the **Assistant** pane on the right. Each belongs to a context and is kept like any other
  item. The assistant can read and change your contexts and items, search your apps, and use the tools you give it.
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
| X-Tasks | Tasks and subtasks; follow tags or tasks | Settings → Plugins → X-Tasks |
| Trilium | Notes | Settings → Plugins → Trilium |
| Thunderbird (X-Mail add-on) | Emails you add with **Add to context** | the add-on's own options |
| Firefox | Bookmarks and bookmark folders (desktop app only) | Settings → Plugins → Firefox bookmarks |
| Files | Files and folders on the computer CODEX runs on | Settings → Plugins → Files |
| Any other X-app | Its items, read only | Settings → Plugins → **Add an app…** |
| Web pages | Links you type in | nothing |
| Anthropic, Ollama, llama.cpp and other OpenAI-compatible servers | The assistant's answers | Settings → Assistant → Engine |
| An embedding model | Search by meaning | Settings → Index |
| MCP servers (such as X-Budget or X-Fitness) | More tools for the assistant | Settings → Plugins → **Add an MCP server…** |
| A SearXNG instance | Web search for the assistant | Settings → Plugins → Web |
| AI clients such as Claude Code | Read and work with CODEX over MCP | Your account (tokens), or Settings → MCP server on the desktop |

## Where it runs

- **In a browser**, signed in to a CODEX server.
- **As a desktop app**, which keeps running in the background after you close the window, with a tray icon showing
  how many things wait in the Inbox.

Your desktops and your server keep the same data by syncing with each other (**Settings → Sync**), and each copy
backs itself up daily.

# Behavior

[Architecture](README.md)

## A store call

Every action, whether from the page, a program or the assistant, is a store call.

1. The page calls the server over HTTP, or the desktop window calls the daemon through the window's process.
   Programs call the same calls over REST or MCP with a token.
2. The store runs the call. A read answers at once; a change writes the database and a version to History.
3. Every open page hears of the change, and the change syncs to paired peers.

Settings, privacy marks, engines, plugins and connections change only from CODEX's own page. Changes proposed by
programs wait in the Inbox for the user.

## Bringing in items

1. A collector finds an item in its app, by search, by a feed the node follows (such as an X-Tasks tag), by hand, or
   because the app pushed it (X-Mail sends emails).
2. CODEX files a pointer to it under one or more nodes, with what the collector said of it: its title, state and link.
3. On a schedule, a refresh asks each collector what became of its items: new titles and states are kept, and an item
   the app no longer has is marked missing.
4. The search index reads each item's text from its app where that is cheap, and embeds it for search by meaning.

## A reply

![A reply](../diagrams/reply-sequence.png)

1. The user sends a message in a node's conversation.
2. CODEX gathers what goes with it: the instructions, the guidance that applies at the node, matching blueprints and
   recalled memory, screened by the privacy marks for the chosen engine.
3. The model writes a plan of steps. The harness checks it, then runs each step: a specialist with only its part's
   tools, a narrow model call, or plain code. Working memory holds the tasks, notes and values as it goes.
4. Each tool call goes through CODEX:
   - A read runs at once. Untrusted outside text is fenced, and the run is marked as having read it.
   - A change runs only if its level allows it and the run has read nothing untrusted. Otherwise it becomes a
     proposal that waits in the pane and the Inbox. Every applied change can be undone from History.
5. The reply, its thinking and its tool calls stream to every open page, and the conversation keeps the result.
   Long conversations fold their oldest turns into a summary.

## Background work

One device, chosen in Settings, runs the background work while a live reply gets priority.

- **Maintenance** runs CODEX's own upkeep: refresh items, keep the search index and its vectors current (on every
  device, as the index is per device), check that what memory points at still exists and is not restated, propose
  joining entities that look alike, research accepted interests, and write a daily digest.
- **Jobs** are the user's scheduled instructions. When one is due, it runs as a conversation with nobody present,
  within its limits on rounds, tokens and runs a day. A job set to run only on change skips when its node has not
  changed. A live reply makes it give way.
- Nothing in the background acts outside CODEX: what needs the user is proposed, and it waits in the Inbox.

## Sync

Each device keeps a full copy of the store and exchanges changes with its paired peers. The search index is rebuilt
locally on each device and never syncs.

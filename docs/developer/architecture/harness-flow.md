# The harness, step by step

[How CODEX is put together](README.md) › [The assistant](assistant.md)

> **Design spec — partially built.** This 13-page flowchart maps both built components and decided designs (such as
> [Modes and the loop](modes.md) and step-at-a-time planning). Shape fills and borders distinguish built, part-built,
> decided and open steps.

What CODEX's harness does, from what wakes it to a kept reply, drawn as one flowchart over thirteen pages. Each
shape's fill and border say whether it is built, part built, decided or still open; grey shapes only lead to another
page or another part of the same page.

**Source:** `docs/developer/diagrams/architecture/harness-flow.drawio`, one page of the drawing for each section below.
[Modes and the loop](modes.md) and the pages it links to describe each part in words.

## 1. What wakes CODEX, and which mode runs

![What wakes CODEX, and which mode runs](../diagrams/architecture/harness-flow-1.png)

Each device chooses its own mode from what the user picked and from its two signals, the window in front and the idle
time. Background, open conversation and action mode each continue on their own page.

## 2. Starting a run

![Starting a run: the engine and the instructions](../diagrams/architecture/harness-flow-2.png)

A run finds its engine, screens what a hosted engine may see, and builds the instructions: who CODEX is, the codex and
user nodes, the tree within the mode's budget, the guidance that applies, and the tools or the specialists on offer.

## 3. Recall, fitting the window, and how a run ends

![Recall, fitting the window, and how a run ends](../diagrams/architecture/harness-flow-3.png)

Recall walks the tree in code, with search as the fallback, and names filed items only by id and title. Old turns are
folded into a running summary when the conversation outgrows the window. On the right, the two ways a run ends.

## 4. Think and plan

![Think and plan](../diagrams/architecture/harness-flow-4.png)

Open conversation thinks and replies with no plan. The other modes plan first or run the direct loop, gather what is
missing in a fixed order, take narrow steps on a small local model, and split a step over every item of a list in code.

## 5. Act: the step and the call

![Act: the step and the call](../diagrams/architecture/harness-flow-5.png)

What each kind of plan step does, whether its call fits its window, the call written live in the pane, and where the
call goes: CODEX's own calls, a specialist, or a connected app's tool.

## 6. Act: permission and running the call

![Act: permission and running the call](../diagrams/architecture/harness-flow-6.png)

The harness checks every call in code: background mode never acts outside CODEX, writes to memory take the gate on
page 7, and the user's level, outside content and presence decide the rest. On the right, a question to the user.

## 7. Writing to long term memory

![Writing to long term memory](../diagrams/architecture/harness-flow-7.png)

The write gate: the boundary that a node never holds an item's content, the levels, a second parent that always waits,
and what background mode may make by itself. On the right, deciding a proposal in the Inbox and undoing a change.

## 8. Observe and review

![Observe and review](../diagrams/architecture/harness-flow-8.png)

Checks in code first, the model only where none fits; a failed check is revised once, then split. A failed step follows
what its plan says, and the loop ends when the goal is met or the attempts are used up.

## 9. Background mode

![Background mode](../diagrams/architecture/harness-flow-9.png)

One device does the background work and gives way to a live conversation. Jobs run by time or by event within their
caps, then the upkeep pass. Below, how what the user should hear is floated.

## 10. The upkeep pass: checks and summaries

![The upkeep pass: checks and summaries](../diagrams/architecture/harness-flow-10.png)

Refreshing items, checking that filed items still exist, flagging a node that repeats its item, and summarising a
sitting or an action conversation the user took part in.

## 11. Reviewing long term memory

![Reviewing long term memory](../diagrams/architecture/harness-flow-11.png)

Filing comes first: what is unfiled goes to a tray under Global, groups get a narrower node, and each thing moves down
to the narrowest node a second question confirms. Then nodes are compared two at a time, pruned and linked.

## 12. The upkeep pass: questions, research and the digest

![The upkeep pass: questions, research and the digest](../diagrams/architecture/harness-flow-12.png)

Questions about unfiled items, research on the public web, joining entities that share a name, and the daily digest;
what the pass made or proposed is floated on page 9.

## 13. Open conversation

![Open conversation](../diagrams/architecture/harness-flow-13.png)

The one global conversation brings up what was floated, files the answers to its questions, runs the short loop and
keeps the mood. Work coming out of the talk starts action mode; an idle gap ends the sitting.

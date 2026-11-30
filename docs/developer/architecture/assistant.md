# The assistant

[How CODEX is put together](../architecture.md)

The assistant answers conversations that are kept as items in contexts. An engine plugin writes each reply, and it
reaches CODEX's data only through CODEX's own calls, under the action policy.

**Code:** `src/shared/engines/`, `src/server/engines/`, `src/shared/conversations/`, `src/shared/privacy/`,
`src/shared/policy/`

Built 2026-11-26 on [doc 4](../../4-merge-with-x-context.md)'s decisions 4 and 5.

![The assistant](../../diagrams/architecture/assistant-1.png)

## Its parts

- [Engines](engines.md)
- [The SmartHarness engine](the-smartharness-engine.md)
- [Modes and the loop](modes.md)
- [Conversations and runs](conversations-and-runs.md)
- [Rolling compaction](rolling-compaction.md)
- [Sources: privacy and trust](sources-privacy-and-trust.md)
- [Tools and the action policy](tools-and-the-action-policy.md)
- [Tool plugins](tool-plugins.md)
- [Specialists](specialists.md)
- [The pane](the-pane.md)
- [Blueprints](blueprints.md)
- [Jobs and background runs](jobs-and-background-runs.md)
- [Self-maintenance](self-maintenance.md)
- [The Inbox](the-inbox.md)
- [Guidance](guidance.md)
- [Mood](mood.md)
- [Curiosity](curiosity.md)
- [Still to come](still-to-come.md)

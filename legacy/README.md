# The pre-merge assistant

What is left of CODEX as it was before X-Context's code became its skeleton (version 0.2.1): the assistant on
SmartHarness. See `docs/4-merge-with-x-context.md`.

- **Not built or tested:** no tsconfig, vitest run, coverage, lint or build reads this folder, and the dependencies its
  `package.json` names are not installed. Its configs are kept as they were, as a record of what it built against.
- **Kept as sources for features not yet planned:**
  - **Workbench:** a run shown as a task tree and a force-graph with its steps streaming in, a request box suggesting
    slash commands, and the dialog for a question or approval mid-run: `src/web/views/workbench.tsx`, `run_state.ts`,
    `task_graph.ts`, `task_view.ts`, `slash_commands.ts`, `lib/`, `types.ts` and `widgets/`, with their tests and the
    Markdown checks in `tests/markdown.test.ts`.
  - **Command line:** the `codex` command, in `src/cli/`.
  - **Options and Auto size:** the Options form, which sized the model's settings for the machine:
    `src/web/settings_form.ts`, `src/web/views/options.tsx` and the settings they edit in `src/assistant/settings.ts`.
  - **Mascot redesign:** the style studies in `resources/mascot-redesign/`; the face itself is ported.
- **Ported and deleted:**
  - On 2026-11-26: the engine interface and the direct loop, the hosted model adapters and the direct prompt became
    CODEX's engine plugins (`src/shared/engines/`, `src/server/engines/`), and the mascot became the assistant pane's
    face (`src/web/assistant/`).
  - On 2026-11-28: the Inbox, the background queue and the knowledge view, which CODEX has as `src/shared/inbox/`,
    `src/shared/jobs/` and `src/web/graph/`; the old daemon, its socket bridge, IPC, preload, tray, autostart, backups,
    window shell and desktop entry, which X-App's base app replaced; and the SmartHarness wiring
    (`src/assistant/identity.ts`, `prompts.ts`, `eventHandlers.ts`).
- **Moved to X-Mail:** the mail code went to X-Mail's `legacy/` on 2026-11-28, as the seed of the mail application.

What is left still imports some of what was deleted, such as the old bridge; it is kept as it was, since nothing builds
it. A feature is deleted from here once it is ported.

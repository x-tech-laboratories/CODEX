// The Graph page: every entry CODEX keeps and how they link, with a search box that finds and centres one, opened on
// an entry when a link names it, such as "#/graph/<entry id>".

// ── Imports ──────────────────────────────────────────────────────────────────

import { PageHeading } from "@x-tech-laboratories/x-app/web/react/layout";

import { GraphPanel, open_new_entity_dialog } from "./GraphPanel.tsx";

// ── Page ─────────────────────────────────────────────────────────────────────

export function graph_href(entry_id: string): string {
  return `#/graph/${encodeURIComponent(entry_id)}`;
}

export function GraphPage({ focus = null }: { focus?: string | null }) {
  return (
    <>
      <PageHeading
        title="Graph"
        subtitle="What CODEX remembers: its contexts, notes, people, places and topics, and how they link"
        actions={
          <button type="button" onClick={() => open_new_entity_dialog()}>
            New entity…
          </button>
        }
      />
      <GraphPanel context_id={null} focus={focus} with_search label="Every entry" />
    </>
  );
}

// The Notes page: the unified nodes table filtered to note entries, with Add note and in-place editing in NodePanel.
// A route such as "#/notes/<entry id>" opens on that note, as "#/memory/<entry id>" also does.

// ── Imports ──────────────────────────────────────────────────────────────────

import { useState } from "react";
import { AddIcon, Icon } from "@x-tech-laboratories/x-app/web/react/icons";
import { StickyNote } from "lucide-react";

import { note_type } from "../../shared/entries/model.ts";
import { NodesTablePage } from "../contexts/NodesTablePage.tsx";
import { new_node } from "../contexts/NewNodeDialog.tsx";

// ── Page ─────────────────────────────────────────────────────────────────────

export function note_href(entry_id: string): string {
  return `#/notes/${encodeURIComponent(entry_id)}`;
}

export function NotesPage({ focus = null }: { focus?: string | null }) {
  const [picked, set_picked] = useState<string | null>(focus);
  return (
    <NodesTablePage
      initial_type={note_type}
      lock_type
      focus={picked ?? focus}
      title="Notes"
      empty_title="No notes yet"
      icon={<Icon icon={StickyNote} />}
      subtitle="What CODEX remembers about your items: what each group is for, where each item is found and how they relate. The items stay in their apps; a note references them by id."
      actions={
        <button type="button" onClick={() => new_node({ type: note_type, on_made: set_picked })}>
          <Icon icon={AddIcon} /> Add note
        </button>
      }
    />
  );
}

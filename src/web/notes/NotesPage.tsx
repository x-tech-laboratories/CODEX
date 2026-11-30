// The Notes page: the note entries, each saying what a group of items is for, listed beside the panel the Graph page
// shows for a chosen entry, where it is changed, retired or removed and its references are seen, added and removed.
// Retired ones are listed when asked; a route such as "#/notes/<entry id>" opens on one, as one kept from before the
// page was renamed, "#/memory/<entry id>", does.

// ── Imports ──────────────────────────────────────────────────────────────────

import { useEffect, useState } from "react";
import { Badge } from "@x-tech-laboratories/x-app/web/react/badges";
import { Switch } from "@x-tech-laboratories/x-app/web/react/controls";
import { AddIcon, Icon } from "@x-tech-laboratories/x-app/web/react/icons";
import { PageHeading } from "@x-tech-laboratories/x-app/web/react/layout";
import { Empty, Loaded } from "@x-tech-laboratories/x-app/web/react/states";
import { StickyNote } from "lucide-react";

import { note_type } from "../../shared/entries/model.ts";
import { use_data } from "../api.ts";
import { edit_note, NodePanel } from "../graph/NodePanel.tsx";

// ── Page ─────────────────────────────────────────────────────────────────────

export function note_href(entry_id: string): string {
  return `#/notes/${encodeURIComponent(entry_id)}`;
}

export function NotesPage({ focus = null }: { focus?: string | null }) {
  const [selected, set_selected] = useState<string | null>(focus);
  // A route naming another note opens on it.
  useEffect(() => set_selected(focus), [focus]);
  const [with_retired, set_with_retired] = useState(false);
  const listed = use_data((api) => api.list_entries({ type: note_type, include_retired: with_retired }, 1000), [with_retired]);
  return (
    <>
      <PageHeading
        title="Notes"
        icon={<Icon icon={StickyNote} />}
        subtitle="What CODEX remembers about your items: what each group is for, where each item is found and how they relate. The items stay in their apps; a note references them by id."
        actions={
          <button type="button" onClick={() => edit_note(null, set_selected)}>
            <Icon icon={AddIcon} /> Add note
          </button>
        }
      />
      <div className="graph-layout">
        <div className="graph-main">
          <Switch label="Show retired" show_label checked={with_retired} on_change={set_with_retired} />
          <Loaded resource={listed}>
            {(notes) =>
              notes.length === 0 ? (
                <Empty title="No notes yet" hint="Add one here, or tell the assistant what a group of items is for." />
              ) : (
                <ul className="item-list" aria-label="Notes">
                  {notes.map((note) => (
                    <li key={note.id} className={`item-row${note.id === selected ? " picked" : ""}`}>
                      <div className="item-text">
                        <div className="item-title">
                          <button type="button" className="link" aria-current={note.id === selected} onClick={() => set_selected(note.id)}>
                            {note.title}
                          </button>
                          {note.status === "proposed" && <Badge tone="warn">Proposed</Badge>}
                          {note.retired_at && <Badge>Retired</Badge>}
                        </div>
                        {note.body && <span className="muted item-snippet">{note.body}</span>}
                      </div>
                    </li>
                  ))}
                </ul>
              )
            }
          </Loaded>
        </div>
        <div className="graph-side">
          {selected ? <NodePanel node_id={selected} on_pick={set_selected} on_close={() => set_selected(null)} /> : <p className="muted">Choose a note to see what it references and change it.</p>}
        </div>
      </div>
    </>
  );
}

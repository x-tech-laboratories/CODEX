// Kanban (Board) view built on X-App's Board component: groups contexts and items into columns by a manual Tag Group,
// Kind, Source, or Context, with native drag-and-drop between columns to re-tag or move items.

// ── Imports ──────────────────────────────────────────────────────────────────

import { useMemo } from "react";
import { Badge, Chip, Chips, ColorDot } from "@x-tech-laboratories/x-app/web/react/badges";
import { Board, type BoardColumn } from "@x-tech-laboratories/x-app/web/react/board";
import { Icon } from "@x-tech-laboratories/x-app/web/react/icons";
import { ExternalLink, Tag as TagIcon } from "lucide-react";

import type { ContextSummary } from "../../shared/contexts/model.ts";
import type { Tag, TagGroup } from "../../shared/tags/model.ts";
import { calls, succeeds } from "../api.ts";
import { look_of } from "../contexts/kinds.tsx";
import { TypeDot } from "../contexts/NodeTree.tsx";
import { open_tag_picker_dialog } from "../tags/TagDialogs.tsx";
import { group_unified_entries, visible_tags_for_entry, type UnifiedEntry } from "./model.ts";

// ── Columns ──────────────────────────────────────────────────────────────────

interface UnifiedBoardColumn extends BoardColumn {
  entries: UnifiedEntry[];
}

function default_group_by(groups: readonly TagGroup[]): string {
  const first_manual = groups.find((group) => !group.is_rule);
  return first_manual ? `group:${first_manual.id}` : "kind";
}

function build_columns(
  entries: readonly UnifiedEntry[],
  group_by: string,
  tags: readonly Tag[],
  groups: readonly TagGroup[],
  contexts: readonly ContextSummary[],
): UnifiedBoardColumn[] {
  const accepts_drop = group_by.startsWith("group:") || group_by === "context";
  return group_unified_entries(entries, group_by, tags, groups, contexts, accepts_drop).map((bucket) => ({
    id: bucket.id,
    label: bucket.label,
    extra: bucket.color ? <ColorDot color={bucket.color} /> : undefined,
    accepts_drop,
    count: bucket.entries.length,
    entries: bucket.entries,
  }));
}

export async function move_kanban_entry(
  entry: UnifiedEntry,
  group_by: string,
  from_id: string,
  to_id: string,
  tags: readonly Tag[],
  groups: readonly TagGroup[],
): Promise<void> {
  if (from_id === to_id) return;
  if (group_by.startsWith("group:")) {
    const group_id = group_by.slice(6);
    const group = groups.find((each) => each.id === group_id);
    if (to_id === "__none__") {
      const group_tag_ids = new Set(tags.filter((tag) => tag.group_id === group_id).map((tag) => tag.id));
      for (const tag_id of entry.subject.tag_ids) {
        if (group_tag_ids.has(tag_id)) await succeeds(() => calls().untag_target(entry.target_kind, entry.id, tag_id));
      }
      return;
    }
    if (from_id !== "__none__" && !group?.is_single_choice) {
      await succeeds(() => calls().untag_target(entry.target_kind, entry.id, from_id));
    }
    await succeeds(() => calls().tag_target(entry.target_kind, entry.id, to_id));
    return;
  }

  if (group_by === "context") {
    const dest = to_id === "__unfiled__" ? null : to_id;
    if (entry.target_kind === "node") {
      if (entry.id !== dest) await succeeds(() => calls().move_context(entry.id, dest, 0));
    } else if (dest) {
      if (from_id !== "__unfiled__") {
        await succeeds(() => calls().move_item(from_id, entry.id, dest));
      } else {
        await succeeds(() => calls().add_item_to_contexts(entry.id, [dest]));
      }
    }
  }
}

// ── View ─────────────────────────────────────────────────────────────────────

export function KanbanView({
  entries,
  tags,
  groups,
  contexts,
  group_by,
  on_open,
  on_menu,
}: {
  entries: readonly UnifiedEntry[];
  tags: Tag[];
  groups: TagGroup[];
  contexts: ContextSummary[];
  group_by: string | null;
  on_open: (entry: UnifiedEntry) => void;
  on_menu: (event: React.MouseEvent<HTMLElement>, entry: UnifiedEntry) => void;
}) {
  const effective_group_by = group_by && group_by !== "none" ? group_by : default_group_by(groups);

  const columns = useMemo(
    () => build_columns(entries, effective_group_by, tags, groups, contexts),
    [entries, effective_group_by, tags, groups, contexts],
  );
  const is_movable = effective_group_by.startsWith("group:") || effective_group_by === "context";

  return (
    <div className="kanban-wrap">
      <Board<UnifiedEntry, UnifiedBoardColumn>
        label="Kanban board"
        columns={columns}
        can_move={is_movable ? (entry, move) => move.from.id !== move.to.id && !(effective_group_by === "context" && entry.target_kind === "node" && entry.id === move.to.id) : undefined}
        on_move={is_movable ? (entry, move) => void move_kanban_entry(entry, effective_group_by, move.from.id, move.to.id, tags, groups) : undefined}
        cards={{
          of: (_lane, column) => column.entries,
          id: (entry) => entry.key,
          on_open: (entry) => on_open(entry),
          on_context_menu: (entry, event) => on_menu(event, entry),
          render: (entry, _lane, column) => {
            const row_tags = visible_tags_for_entry(entry, tags).filter((tag) => tag.id !== column.id);
            return (
              <div className="kanban-card-body">
                <div className="unified-card-head">
                  {entry.target_kind === "node" ? <TypeDot type={entry.kind} /> : <Icon icon={look_of(entry.kind).icon} />}
                  <span className="unified-card-title">{entry.title}</span>
                </div>
                {entry.snippet && <p className="muted small unified-card-snippet">{entry.snippet}</p>}
                <div className="unified-card-foot">
                  <Badge>{entry.target_kind === "node" ? entry.kind : look_of(entry.kind).singular}</Badge>
                  {row_tags.length > 0 && (
                    <Chips inline>
                      {row_tags.map((tag) => (
                        <Chip key={tag.id}>
                          {tag.color && <ColorDot color={tag.color} />}
                          {tag.icon ? `${tag.icon} ` : ""}
                          {tag.name}
                        </Chip>
                      ))}
                    </Chips>
                  )}
                  <span className="kanban-card-actions" onClick={(event) => event.stopPropagation()}>
                    {entry.uri && (
                      <a href={entry.uri} target="_blank" rel="noreferrer" className="icon" title="Open link" aria-label={`Open ${entry.title}`}>
                        <ExternalLink size={12} />
                      </a>
                    )}
                    <button
                      type="button"
                      className="icon"
                      title="Tags"
                      aria-label={`Tag ${entry.title}`}
                      onClick={() =>
                        open_tag_picker_dialog({
                          target_kind: entry.target_kind,
                          target_id: entry.id,
                          title: entry.title,
                          groups,
                          tags,
                          current_tag_ids: entry.subject.tag_ids,
                        })
                      }
                    >
                      <TagIcon size={12} />
                    </button>
                  </span>
                </div>
              </div>
            );
          },
        }}
      />
    </div>
  );
}

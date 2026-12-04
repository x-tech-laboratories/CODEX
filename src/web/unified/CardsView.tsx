// Draggable, resizable Cards grid built on X-App's CardGrid: shows one card per entry (with cover artwork, context
// path, snippet, highlights and tags) or one card per group when "Group by" is active, persisting each card's place.

// ── Imports ──────────────────────────────────────────────────────────────────

import { useMemo } from "react";
import { Badge, Chip, Chips, ColorDot } from "@x-tech-laboratories/x-app/web/react/badges";
import { CardGrid, type CardPlace } from "@x-tech-laboratories/x-app/web/react/card_grid";
import { Icon } from "@x-tech-laboratories/x-app/web/react/icons";
import { use_pref } from "@x-tech-laboratories/x-app/web/react/prefs";
import { ExternalLink, Tag as TagIcon } from "lucide-react";

import type { ContextSummary } from "../../shared/contexts/model.ts";
import type { Tag, TagGroup } from "../../shared/tags/model.ts";
import { look_of } from "../contexts/kinds.tsx";
import { TypeDot } from "../contexts/NodeTree.tsx";
import { open_tag_picker_dialog } from "../tags/TagDialogs.tsx";
import { context_path_names, group_unified_entries, visible_tags_for_entry, type EntryGroup, type UnifiedEntry } from "./model.ts";

// ── Helpers ──────────────────────────────────────────────────────────────────

const cover_keys = ["cover", "poster", "image", "thumbnail", "artwork"] as const;
const highlight_detail_keys = ["from", "author", "year", "rating", "platform", "channel"] as const;

function cover_url_of(detail: Record<string, string>): string | null {
  for (const key of cover_keys) {
    const value = detail[key]?.trim();
    if (value && (value.startsWith("https://") || value.startsWith("http://") || value.startsWith("/"))) return value;
  }
  return null;
}

function highlights_of(detail: Record<string, string>): [string, string][] {
  const result: [string, string][] = [];
  for (const key of highlight_detail_keys) {
    const value = detail[key]?.trim();
    if (value) result.push([key, value]);
    if (result.length >= 3) break;
  }
  return result;
}

function is_card_places(value: unknown): value is CardPlace[] {
  return (
    Array.isArray(value) &&
    value.every(
      (item) =>
        typeof item === "object" &&
        item !== null &&
        typeof (item as CardPlace).id === "string" &&
        typeof (item as CardPlace).x === "number" &&
        typeof (item as CardPlace).y === "number" &&
        typeof (item as CardPlace).w === "number" &&
        typeof (item as CardPlace).h === "number",
    )
  );
}

// ── Single entry card ────────────────────────────────────────────────────────

function EntryCard({
  entry,
  tags,
  groups,
  contexts,
  on_open,
  on_menu,
}: {
  entry: UnifiedEntry;
  tags: Tag[];
  groups: TagGroup[];
  contexts: ContextSummary[];
  on_open: (entry: UnifiedEntry) => void;
  on_menu: (event: React.MouseEvent<HTMLElement>, entry: UnifiedEntry) => void;
}) {
  const row_tags = visible_tags_for_entry(entry, tags);
  const cover = cover_url_of(entry.detail);
  const highlights = highlights_of(entry.detail);
  const path = entry.subject.parent_ids[0] ? context_path_names(entry.subject.parent_ids[0], contexts) : [];

  return (
    <article className="unified-card" onClick={() => on_open(entry)} onContextMenu={(event) => on_menu(event, entry)}>
      {cover && (
        <div className="unified-card-cover">
          <img src={cover} alt="" loading="lazy" />
        </div>
      )}
      <div className="unified-card-head">
        {entry.target_kind === "node" ? <TypeDot type={entry.kind} /> : <Icon icon={look_of(entry.kind).icon} />}
        <span className="unified-card-title">{entry.title}</span>
        <span className="kanban-card-actions" onClick={(event) => event.stopPropagation()}>
          {entry.uri && (
            <a href={entry.uri} target="_blank" rel="noreferrer" className="icon" title="Open link" aria-label={`Open ${entry.title}`}>
              <ExternalLink size={13} />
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
            <TagIcon size={13} />
          </button>
        </span>
      </div>

      {path.length > 0 && <div className="muted small unified-card-path">{path.join(" / ")}</div>}
      {entry.snippet && <p className="muted small unified-card-snippet">{entry.snippet}</p>}

      {highlights.length > 0 && (
        <div className="unified-card-highlights">
          {highlights.map(([key, value]) => (
            <span key={key} className="muted small">
              <strong>{key}:</strong> {value}
            </span>
          ))}
        </div>
      )}

      <div className="unified-card-foot">
        <Badge>{entry.target_kind === "node" ? entry.kind : look_of(entry.kind).singular}</Badge>
        {entry.collector && <span className="muted small">{entry.collector}</span>}
        {entry.status && <Badge>{entry.status}</Badge>}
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
      </div>
    </article>
  );
}

// ── Grouped card ─────────────────────────────────────────────────────────────

function GroupCard({
  bucket,
  tags,
  on_open,
  on_menu,
}: {
  bucket: EntryGroup;
  tags: Tag[];
  on_open: (entry: UnifiedEntry) => void;
  on_menu: (event: React.MouseEvent<HTMLElement>, entry: UnifiedEntry) => void;
}) {
  return (
    <div className="unified-group-card">
      <div className="unified-group-card-head">
        {bucket.color && <ColorDot color={bucket.color} />}
        <strong>{bucket.label}</strong>
        <span className="muted small">{bucket.entries.length}</span>
      </div>
      <ul className="unified-group-card-list">
        {bucket.entries.map((entry) => {
          const row_tags = visible_tags_for_entry(entry, tags).filter((tag) => tag.id !== bucket.id);
          return (
            <li
              key={entry.key}
              className="unified-group-card-row"
              onClick={() => on_open(entry)}
              onContextMenu={(event) => on_menu(event, entry)}
            >
              {entry.target_kind === "node" ? <TypeDot type={entry.kind} /> : <Icon icon={look_of(entry.kind).icon} />}
              <span className="unified-row-title">{entry.title}</span>
              {row_tags.length > 0 && (
                <Chips inline>
                  {row_tags.slice(0, 2).map((tag) => (
                    <Chip key={tag.id}>
                      {tag.color && <ColorDot color={tag.color} />}
                      {tag.name}
                    </Chip>
                  ))}
                </Chips>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

// ── View ─────────────────────────────────────────────────────────────────────

export function CardsView({
  view_key,
  group_by,
  entries,
  tags,
  groups,
  contexts,
  on_open,
  on_menu,
}: {
  view_key: string;
  group_by: string | null;
  entries: readonly UnifiedEntry[];
  tags: Tag[];
  groups: TagGroup[];
  contexts: ContextSummary[];
  on_open: (entry: UnifiedEntry) => void;
  on_menu: (event: React.MouseEvent<HTMLElement>, entry: UnifiedEntry) => void;
}) {
  const is_grouped = Boolean(group_by && group_by !== "none");
  const pref_key = `codex-unified-cards:${view_key}:${group_by ?? "none"}`;
  const [places, set_places] = use_pref<CardPlace[]>(pref_key, [], is_card_places);

  const buckets = useMemo(
    () => (is_grouped ? group_unified_entries(entries, group_by!, tags, groups, contexts, false) : []),
    [is_grouped, entries, group_by, tags, groups, contexts],
  );

  const merge_places = (next: CardPlace[]) => {
    const moved = new Set(next.map((place) => place.id));
    set_places([...places.filter((place) => !moved.has(place.id)), ...next]);
  };

  if (is_grouped) {
    return (
      <CardGrid<EntryGroup>
        key={pref_key}
        items={buckets}
        id_of={(bucket) => `group:${bucket.id}`}
        name_of={(bucket) => bucket.label}
        render_card={(bucket) => <GroupCard bucket={bucket} tags={tags} on_open={on_open} on_menu={on_menu} />}
        label="Grouped cards"
        places={places}
        on_places_change={merge_places}
        default_size={{ w: 6, h: 7 }}
        min_size={{ w: 3, h: 4 }}
      />
    );
  }

  return (
    <CardGrid<UnifiedEntry>
      key={pref_key}
      items={[...entries]}
      id_of={(entry) => entry.key}
      name_of={(entry) => entry.title}
      render_card={(entry) => (
        <EntryCard entry={entry} tags={tags} groups={groups} contexts={contexts} on_open={on_open} on_menu={on_menu} />
      )}
      label="Cards"
      places={places}
      on_places_change={merge_places}
      default_size={{ w: 4, h: 5 }}
      min_size={{ w: 2, h: 3 }}
    />
  );
}

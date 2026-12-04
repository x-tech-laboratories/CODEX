// Main-panel detail view for a filed item (#/item/<id>), with a Back button to return to the previous list/filter view
// so the right-hand side pane stays free for the AI Assistant.

// ── Imports ──────────────────────────────────────────────────────────────────

import { useEffect } from "react";
import { Badge, Chip, Chips, ColorDot } from "@x-tech-laboratories/x-app/web/react/badges";
import { Icon } from "@x-tech-laboratories/x-app/web/react/icons";
import { PageHeading, Section } from "@x-tech-laboratories/x-app/web/react/layout";
import { Empty, Loaded } from "@x-tech-laboratories/x-app/web/react/states";
import { ArrowLeft, ExternalLink, Plus } from "lucide-react";

import { calls, succeeds, use_data } from "../api.ts";
import { context_href } from "../contexts/actions.tsx";
import { look_of } from "../contexts/kinds.tsx";
import { open_tag_picker_dialog } from "../tags/TagDialogs.tsx";
import { return_list_hash } from "./model.ts";

// ── Page ─────────────────────────────────────────────────────────────────────

export function ItemDetailPage({ id }: { id: string }) {
  const loaded = use_data(async (api) => {
    const [item, tag_groups, tags, assignments] = await Promise.all([
      api.get_item(id),
      api.list_tag_groups(),
      api.list_tags(),
      api.list_tag_assignments("item", id),
    ]);
    return { item, tag_groups, tags, assignments };
  }, [id]);

  const go_back = () => {
    window.location.hash = return_list_hash().slice(1);
  };

  useEffect(() => {
    const on_key = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable)) return;
      if (document.querySelector("dialog[open]")) return;
      go_back();
    };
    window.addEventListener("keydown", on_key);
    return () => window.removeEventListener("keydown", on_key);
  }, []);

  return (
    <div className="item-detail-page">
      <Loaded resource={loaded}>
        {({ item, tag_groups, tags, assignments }) => {
          if (!item) {
            return (
              <>
                <PageHeading
                  title="Item"
                  icon={
                    <button type="button" className="icon" aria-label="Back" title="Back (Esc)" onClick={go_back}>
                      <ArrowLeft size={16} />
                    </button>
                  }
                />
                <Empty title="This item was not found." />
              </>
            );
          }
          const current_tag_ids = assignments.map((row) => row.tag_id);
          const current_tags = current_tag_ids.map((tag_id) => tags.find((tag) => tag.id === tag_id)).filter((tag): tag is NonNullable<typeof tag> => tag !== undefined);
          const detail_entries = Object.entries(item.detail).filter(([, value]) => value.trim().length > 0);
          const kind_look = look_of(item.kind);

          return (
            <>
              <PageHeading
                title={item.title}
                icon={
                  <button type="button" className="icon" aria-label="Back" title="Back (Esc)" onClick={go_back}>
                    <ArrowLeft size={16} />
                  </button>
                }
                actions={
                  item.uri ? (
                    <a href={item.uri} target="_blank" rel="noreferrer" className="button">
                      <ExternalLink size={14} /> Open
                    </a>
                  ) : undefined
                }
              >
                <div className="item-detail-badges">
                  <Icon icon={kind_look.icon} />
                  <Badge>{kind_look.singular}</Badge>
                  {item.collector && <Badge>{item.collector}</Badge>}
                  {item.status && <Badge>{item.status}</Badge>}
                </div>
              </PageHeading>

              <Section title="Tags">
                <div className="detail-tags-bar">
                  <Chips inline>
                    {current_tags.map((tag) => (
                      <Chip
                        key={tag.id}
                        on_remove={() => void succeeds(() => calls().untag_target("item", item.id, tag.id))}
                        remove_label={`Remove ${tag.name}`}
                      >
                        {tag.color && <ColorDot color={tag.color} />}
                        {tag.icon ? `${tag.icon} ` : ""}
                        {tag.name}
                      </Chip>
                    ))}
                  </Chips>
                  <button
                    type="button"
                    onClick={() =>
                      open_tag_picker_dialog({
                        target_kind: "item",
                        target_id: item.id,
                        title: item.title,
                        groups: tag_groups,
                        tags,
                        current_tag_ids,
                      })
                    }
                  >
                    <Plus size={13} /> Tag
                  </button>
                </div>
              </Section>

              <Section title={`Filed in · ${item.contexts.length}`}>
                {item.contexts.length === 0 ? (
                  <p className="muted">Not filed under any context yet.</p>
                ) : (
                  <Chips inline>
                    {item.contexts.map((context) => (
                      <a key={context.id} href={context_href(context.id)} className="chip-link">
                        <Chip>{context.name}</Chip>
                      </a>
                    ))}
                  </Chips>
                )}
              </Section>

              {item.snippet && (
                <Section title="Preview">
                  <p>{item.snippet}</p>
                </Section>
              )}

              {detail_entries.length > 0 && (
                <Section title="Details">
                  <dl className="item-detail-dl">
                    {detail_entries.map(([key, value]) => (
                      <div key={key} className="item-detail-pair">
                        <dt className="muted">{key}</dt>
                        <dd>{value}</dd>
                      </div>
                    ))}
                  </dl>
                </Section>
              )}
            </>
          );
        }}
      </Loaded>
    </div>
  );
}

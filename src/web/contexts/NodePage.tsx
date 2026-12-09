// The open node's page, the same for every type, as an outline: where it sits in the tree and its name, what it says
// in a card of its own, what its type adds, the narrower nodes beneath it unfolding down to their items, the items filed
// under it, and its links last.

// ── Imports ──────────────────────────────────────────────────────────────────

import { useCallback, useEffect, useState } from "react";
import { Badge, Chip, Chips, ColorDot } from "@x-tech-laboratories/x-app/web/react/badges";
import { Segmented, Select, Switch } from "@x-tech-laboratories/x-app/web/react/controls";
import { Dialog, open_dialog } from "@x-tech-laboratories/x-app/web/react/dialog";
import { AddIcon, HistoryIcon, Icon, MoreIcon, RefreshIcon } from "@x-tech-laboratories/x-app/web/react/icons";
import { Crumbs, FormRow, PageHeading, Section } from "@x-tech-laboratories/x-app/web/react/layout";
import { Markdown } from "@x-tech-laboratories/x-app/web/react/markdown";
import { open_context_menu } from "@x-tech-laboratories/x-app/web/react/menus";
import { RichText } from "@x-tech-laboratories/x-app/web/react/rich_text";
import { Empty, Loaded } from "@x-tech-laboratories/x-app/web/react/states";
import { toast } from "@x-tech-laboratories/x-app/web/react/toasts";
import { Tree } from "@x-tech-laboratories/x-app/web/react/tree";
import { BackArrowButton, use_escape_back } from "@x-tech-laboratories/x-app/web/react/view_controls";
import { ExternalLink, Plus } from "lucide-react";

import { global_context_id, type ContextDetail, type ContextItem, type ContextSummary, type ContextView as ViewName } from "../../shared/contexts/model.ts";
import { item_type, longest_entry_body, note_type, type EntryDetail } from "../../shared/entries/model.ts";
import type { Tag, TagAssignment, TagGroup } from "../../shared/tags/model.ts";
import { attempt, calls, succeeds, use_data } from "../api.ts";
import { GraphPanel } from "../graph/GraphPanel.tsx";
import { type_text } from "../graph/look.ts";
import { open_item_history } from "../history/HistoryView.tsx";
import { open_node_research_dialog } from "../interests/InterestSettings.tsx";
import { ContextJobs } from "../jobs/JobsPage.tsx";
import { open_tag_picker_dialog } from "../tags/TagDialogs.tsx";
import { return_list_hash } from "../unified/model.ts";
import { context_href, context_menu, move_filed_item_raw, move_tree_node } from "./actions.tsx";
import { add_item_dialog } from "./AddItemDialog.tsx";
import { ItemCards, KindCards, group_by_kind } from "./ContextCards.tsx";
import { ItemRow } from "./ContextItems.tsx";
import { follow_dialog, report_text } from "./FeedDialogs.tsx";
import { look_of } from "./kinds.tsx";
import { node_type_parts } from "./node_types.tsx";
import { tree_rows, TypeDot, type TreeRow } from "./NodeTree.tsx";
import { MissingItemsSection, TreeShapeSection, UnfiledTraySection } from "./TreeHealth.tsx";

// ── Where it sits ────────────────────────────────────────────────────────────

// The names from Global down to the node's home parent, each linking to its page; its breadcrumb follows its home.
function path_of(node: ContextDetail, all: ContextSummary[]): [string, string][] {
  const path: [string, string][] = [];
  const seen = new Set<string>();
  let parent = all.find((each) => each.id === node.parent_id);
  while (parent && !seen.has(parent.id)) {
    seen.add(parent.id);
    path.unshift([parent.name, context_href(parent.id)]);
    const parent_id = parent.parent_id;
    parent = all.find((each) => each.id === parent_id);
  }
  return path;
}

// What was added to the group this node was made from since, offered as notes beneath it.
function GroupNews({ node }: { node: ContextDetail }) {
  const seed = node.seeded_from!;
  const news = use_data((api) => api.list_feed_group_news(node.id), [node.id, node.feeds.length]);
  const [busy, set_busy] = useState(false);
  const fresh = news.data ?? [];
  if (fresh.length === 0) return null;
  const add = async () => {
    set_busy(true);
    const ids = await attempt(() => calls().add_contexts_from_feeds(seed.collector, fresh.map((feed) => ({ id: feed.id, label: feed.label })), node.id));
    set_busy(false);
    if (ids) {
      toast(`Made ${ids.length} ${ids.length === 1 ? "note" : "notes"} beneath ${node.name}.`, { tone: "good" });
      void news.reload(true);
    }
  };
  return (
    <div className="context-feeds">
      <span className="muted">New in {seed.label}</span>
      <Chips inline>
        {fresh.map((feed) => (
          <Chip key={feed.id}>{feed.label}</Chip>
        ))}
      </Chips>
      <button type="button" disabled={busy} onClick={() => void add()}>
        {busy ? "Adding…" : fresh.length === 1 ? "Add as a note" : "Add as notes"}
      </button>
      <button type="button" onClick={() => void succeeds(() => calls().stop_feed_group_news(node.id), `Stopped suggesting what is new in ${seed.label}.`)}>
        Stop suggesting
      </button>
    </div>
  );
}

async function refresh(node_id: string): Promise<void> {
  const report = await attempt(() => calls().refresh_items(node_id));
  if (!report) return;
  const followed = report.joined || report.left ? ` From followed: ${report_text({ ...report, problems: [] })}` : "";
  const said = `Checked ${report.checked}; ${report.updated} changed, ${report.missing} newly missing.${followed}`;
  toast(report.problems.length ? `${said} ${report.problems.join(" ")}` : said, { tone: report.problems.length ? "bad" : "good" });
}

// ── Adding beneath ───────────────────────────────────────────────────────────

// Asks for a type and a title and makes the node beneath the one given, then opens it.
export function add_beneath(parent: { id: string; name: string }): void {
  open_dialog((close) => <AddBeneathDialog parent={parent} on_close={close} />);
}

function AddBeneathDialog({ parent, on_close }: { parent: { id: string; name: string }; on_close: () => void }) {
  const types = use_data((api) => api.list_entry_types());
  const [type, set_type] = useState<string>(note_type);
  const [title, set_title] = useState("");
  const add = async () => {
    // A note's title need not be unique, as two subjects of one name may sit in different places.
    const id = await attempt(() => (type === note_type ? calls().add_context(title, parent.id) : calls().add_entry(type, title, "", {}, null, parent.id)));
    if (!id) return;
    on_close();
    window.location.hash = context_href(id).slice(1);
  };
  return (
    <Dialog
      title="Add beneath"
      subtitle={parent.name}
      on_close={on_close}
      form={{
        submit_label: "Add",
        submit_disabled: !title.trim(),
        on_submit: (event) => {
          event.preventDefault();
          void add();
        },
      }}
      buttons={
        <button type="button" onClick={on_close}>
          Cancel
        </button>
      }
    >
      <Select<string> label="Type" options={(types.data ?? [{ name: note_type }]).map((each) => [each.name, each.name])} value={type} on_change={set_type} />
      <FormRow label="Title" id="beneath-title">
        <input id="beneath-title" value={title} autoFocus onChange={(event) => set_title(event.target.value)} />
      </FormRow>
    </Dialog>
  );
}

// ── Body ─────────────────────────────────────────────────────────────────────

// What the node says, in a card of its own with room to read it and to change it in place.
function Body({ node }: { node: ContextDetail }) {
  const [draft, set_draft] = useState<string | null>(null);
  const editing = draft !== null;
  const save = async () => {
    if (await succeeds(() => calls().change_entry(node.id, { body: draft ?? "" }))) set_draft(null);
  };
  return (
    <Section
      title="Body"
      class_name="node-body"
      tools={
        <>
          <span className="muted small">
            {(draft ?? node.body).length.toLocaleString("en")} of {longest_entry_body.toLocaleString("en")}
          </span>
          {editing ? (
            <>
              <button type="button" onClick={() => set_draft(null)}>
                Cancel
              </button>
              <button type="button" className="accent solid" onClick={() => void save()}>
                Save
              </button>
            </>
          ) : (
            <button type="button" onClick={() => set_draft(node.body)}>
              Edit
            </button>
          )}
        </>
      }
    >
      {editing ? (
        <RichText label="Body" value={draft} autofocus placeholder="What this is, what is filed beneath it and where things are; never a copy of what the items say." on_change={set_draft} />
      ) : node.body ? (
        <Markdown text={node.body} />
      ) : (
        <p className="muted">Nothing written yet. Say what this is for and where things are.</p>
      )}
    </Section>
  );
}

// ── Beneath ──────────────────────────────────────────────────────────────────

// A row of what is beneath: a narrower node, at any depth, or an item filed under one that is unfolded.
interface BeneathRow {
  id: string;
  parent_id: string | null;
  position: number;
  row?: TreeRow;
  item?: ContextItem;
}

// Every node beneath the one given, through its home children and those cloned under it; a clone shows once, as a row
// opening its page.
function rows_beneath(node_id: string, all: ContextSummary[]): BeneathRow[] {
  const by_parent = new Map<string, TreeRow[]>();
  for (const row of tree_rows(all)) if (row.parent_id) by_parent.set(row.parent_id, [...(by_parent.get(row.parent_id) ?? []), row]);
  const found: BeneathRow[] = [];
  const seen = new Set([node_id]);
  const queue = [node_id];
  while (queue.length > 0) {
    const parent = queue.shift()!;
    for (const row of by_parent.get(parent) ?? []) {
      found.push({ id: row.id, parent_id: parent === node_id ? null : parent, position: row.position, row });
      if (row.clone_under === null && !seen.has(row.id)) {
        seen.add(row.id);
        queue.push(row.id);
      }
    }
  }
  return found;
}

function Beneath({ node, all }: { node: ContextDetail; all: ContextSummary[] }) {
  const rows = rows_beneath(node.id, all);
  const node_ids = rows.filter((each) => each.row && each.row.clone_under === null).map((each) => each.id);
  const [open, set_open] = useState<Set<string>>(new Set());
  const [items, set_items] = useState<Map<string, ContextItem[]>>(new Map());
  // Each node unfolded shows the items filed under it, read once when it opens.
  useEffect(() => {
    for (const id of open) {
      if (items.has(id)) continue;
      void attempt(() => calls().get_context(id)).then((detail) => detail && set_items((before) => new Map(before).set(id, detail.items)));
    }
  }, [open]);
  if (rows.length === 0) return null;
  const item_rows: BeneathRow[] = [...open].flatMap((id) => (items.get(id) ?? []).map((item, at) => ({ id: `item:${id}:${item.id}`, parent_id: id, position: 1_000_000 + at, item })));
  const has_children = new Set([...rows.map((each) => each.parent_id), ...rows.filter((each) => (each.row?.node.item_count ?? 0) > 0 && each.row?.clone_under === null).map((each) => each.id)]);
  const direct = rows.filter((each) => each.parent_id === null).length;
  return (
    <Section title={`Beneath · ${direct}`} class_name="node-beneath">
      <Tree<BeneathRow>
        items={[...rows, ...item_rows]}
        label={`Beneath ${node.name}`}
        render_item={(each) =>
          each.row ? (
            <span className={each.row.clone_under ? "tree-row is-clone" : "tree-row"}>
              <TypeDot type={each.row.node.type} />
              <a href={context_href(each.row.node.id)}>{each.row.node.name}</a>
              {each.row.node.status === "proposed" && <Badge tone="info">Waiting</Badge>}
              {each.row.node.is_archived && <Badge>Archived</Badge>}
            </span>
          ) : (
            <span className="tree-row">
              <Icon icon={look_of(each.item!.kind).icon} />
              {each.item!.uri ? (
                <a href={each.item!.uri} target="_blank" rel="noreferrer">
                  {each.item!.title}
                </a>
              ) : (
                <span>{each.item!.title}</span>
              )}
            </span>
          )
        }
        render_extra={(each) =>
          each.row ? (
            <span className="muted small">
              {each.row.node.type !== note_type ? `${each.row.node.type}${each.row.node.item_count > 0 ? " · " : ""}` : ""}
              {each.row.node.item_count > 0 ? `${each.row.node.item_count} ${each.row.node.item_count === 1 ? "item" : "items"}` : ""}
            </span>
          ) : (
            <span className="muted small">{each.item!.collector}</span>
          )
        }
        name_of={(each) => each.row?.node.name ?? each.item!.title}
        has_children={(each) => has_children.has(each.id)}
        collapsed={new Set(node_ids.filter((id) => !open.has(id)))}
        on_collapsed_change={(collapsed) => set_open(new Set(node_ids.filter((id) => !collapsed.has(id))))}
        on_activate={(each) => {
          if (each.row) window.location.hash = context_href(each.row.node.id).slice(1);
        }}
        allow_inside
        can_drop={(dragged, target, placement) => {
          if (dragged.row && dragged.row.clone_under !== null) return false;
          if (placement === "inside" && (!target.row || target.row.clone_under !== null)) return false;
          return true;
        }}
        on_move={(moved, move) => {
          const destination = move.parent_id ?? node.id;
          if (moved.row) {
            void move_tree_node(moved.row.node, destination === global_context_id ? null : destination, move.position);
            return;
          }
          if (moved.item) {
            const from_parent = moved.parent_id ?? node.id;
            void succeeds(() => move_filed_item_raw(moved.item!, from_parent, destination)).then((ok) => {
              if (ok) {
                set_items((before) => {
                  const next = new Map(before);
                  next.delete(from_parent);
                  next.delete(destination);
                  return next;
                });
              }
            });
          }
        }}
      />
    </Section>
  );
}

// ── Items ────────────────────────────────────────────────────────────────────

function Items({ node }: { node: ContextDetail }) {
  const count = node.items.length;
  // The graph draws the node with what is beneath and linked to it, never its items, so it is titled for itself.
  if (node.view === "graph") {
    return (
      <Section title="Graph" class_name="node-items">
        <GraphPanel key={node.id} context_id={node.id} label={`Graph of ${node.name}`} />
      </Section>
    );
  }
  return (
    <Section title={`Items filed here · ${count}`} class_name="node-items" tools={<span className="muted small">kept in their apps</span>}>
      {count === 0 && <Empty title="Nothing filed here yet" hint="File tasks, notes, files, emails and links from the apps that keep them, or start a conversation in the Assistant pane." />}
      {node.view === "cards" && count > 0 && <ItemCards context={node} />}
      {node.view === "grouped" && count > 0 && <KindCards context={node} />}
      {node.view === "list" && count > 0 && (
        <ul className="item-list">
          {group_by_kind(node.items).flatMap(([, items]) => items.map((item) => <ItemRow key={item.id} context_id={node.id} item={item} />))}
        </ul>
      )}
    </Section>
  );
}

// ── Links ────────────────────────────────────────────────────────────────────

function Links({ detail }: { detail: EntryDetail }) {
  const links = detail.links.filter((link) => link.status !== "rejected" && link.valid_until === "");
  return (
    <Section title={`Links · ${links.length}`} class_name="node-links">
      {links.length === 0 ? (
        <p className="muted">No links to other nodes.</p>
      ) : (
        <ul className="item-list">
          {links.map((link) => (
            <li key={link.id} className="item-row">
              <span className="muted">{link.direction === "in" ? `${type_text(link.type)} it:` : type_text(link.type)}</span>
              <div className="item-text">
                <div className="item-title">
                  <TypeDot type={link.other.type} />
                  <a href={context_href(link.other.id)}>{link.other.title}</a>
                  {link.status === "proposed" && <Badge tone="info">Waiting</Badge>}
                </div>
                {link.label && <span className="muted small">{link.label}</span>}
              </div>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

// ── Page ─────────────────────────────────────────────────────────────────────

function Page({
  node,
  all,
  detail,
  tag_groups,
  tags,
  assignments,
  go_home,
}: {
  node: ContextDetail;
  all: ContextSummary[];
  detail: EntryDetail;
  tag_groups: TagGroup[];
  tags: Tag[];
  assignments: TagAssignment[];
  go_home: () => void;
}) {
  const summary = all.find((each) => each.id === node.id) ?? { ...node };
  const Widget = node_type_parts(node.type).widget;
  const clones = node.parents.filter((parent) => !parent.is_home);
  const external = node.external;
  const is_external_item = node.type === item_type;
  const kind_look = external ? look_of(external.kind) : null;
  const detail_entries = external ? Object.entries(external.detail).filter(([, value]) => value.trim().length > 0) : [];
  const current_tag_ids = assignments.map((row) => row.tag_id);
  const current_tags = current_tag_ids.map((tag_id) => tags.find((tag) => tag.id === tag_id)).filter((tag): tag is Tag => tag !== undefined);
  const remove_tag = (tag_id: string) => {
    void succeeds(() => calls().untag_target(node.id, tag_id));
  };

  return (
    <>
      <PageHeading
        title={node.name}
        icon={<BackArrowButton on_back={go_home} />}
        actions={
          <>
            {external?.uri && (
              <a href={external.uri} target="_blank" rel="noreferrer" className="button">
                <ExternalLink size={14} /> Open
              </a>
            )}
            {!is_external_item && (
              <>
                <Segmented<ViewName>
                  label="Show items as"
                  choices={[
                    { value: "list", label: "List" },
                    { value: "cards", label: "Cards" },
                    { value: "grouped", label: "Grouped" },
                    { value: "graph", label: "Graph" },
                  ]}
                  value={node.view}
                  on_change={(view) => void succeeds(() => calls().set_context_view(node.id, view))}
                />
                <button type="button" className="accent solid" onClick={() => add_beneath(node)}>
                  <Icon icon={AddIcon} /> Add beneath
                </button>
                <button type="button" onClick={() => add_item_dialog(node.id, node.name)} title="File a task, note, file, email or link here">
                  File an item
                </button>
                <button type="button" className="icon" aria-label="Refresh" onClick={() => void refresh(node.id)} title="Ask each app what became of these items">
                  <Icon icon={RefreshIcon} />
                </button>
              </>
            )}
            <button type="button" className="icon" aria-label="History" title="History" onClick={() => open_item_history("entry", node.id, node.name)}>
              <Icon icon={HistoryIcon} />
            </button>
            <button type="button" className="icon" aria-label="More" onClick={(event) => open_context_menu(event, [{ label: "Follow a tag or project…", run: () => follow_dialog(node.id, node.name, node.feeds) }, ...context_menu(summary, go_home)])}>
              <Icon icon={MoreIcon} />
            </button>
          </>
        }
      >
        {node.parent_id && <Crumbs items={[...path_of(node, all), [node.name, null]]} />}
        <div className="node-facts">
          {external && kind_look ? (
            <span className="item-detail-badges">
              <Icon icon={kind_look.icon} />
              <Badge>{kind_look.singular}</Badge>
              {external.collector && <Badge>{external.collector}</Badge>}
              {external.status && <Badge>{external.status}</Badge>}
            </span>
          ) : (
            <span className="node-type">
              <TypeDot type={node.type} /> {node.type}
            </span>
          )}
          {node.status === "proposed" && <Badge tone="info">Waiting for you</Badge>}
          {node.is_archived && <Badge>Archived</Badge>}
          {!is_external_item && node.id !== global_context_id && (
            <Switch
              label="Research"
              show_label
              checked={node.research?.enabled === true}
              on_change={(enabled) => {
                if (enabled) open_node_research_dialog(node);
                else void succeeds(() => calls().set_node_research(node.id, false), "Research paused.");
              }}
            />
          )}
          {node.research?.enabled && (
            <Chip title="Click to edit the web search query" on_click={() => open_node_research_dialog(node)}>
              Query: {node.research.query || node.name}
            </Chip>
          )}
          {clones.length > 0 && (
            <Chips inline>
              {clones.map((parent) => (
                <Chip key={parent.id} title="It is one node in both places" on_click={() => (window.location.hash = context_href(parent.id).slice(1))}>
                  Also under {parent.name}
                </Chip>
              ))}
            </Chips>
          )}
          <div className="detail-tags-bar">
            <Chips inline>
              {current_tags.map((tag) => (
                <Chip
                  key={tag.id}
                  on_remove={() => remove_tag(tag.id)}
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
              className="detail-add-tag"
              onClick={() =>
                open_tag_picker_dialog({
                  target_id: node.id,
                  title: node.name,
                  groups: tag_groups,
                  tags,
                  current_tag_ids,
                })
              }
            >
              <Plus size={12} /> Tag
            </button>
          </div>
        </div>
        {node.feeds.length > 0 && (
          <div className="context-feeds">
            <span className="muted">Follows</span>
            <Chips inline>
              {node.feeds.map((feed) => (
                <Chip
                  key={`${feed.collector}:${feed.feed_id}`}
                  title={`From ${feed.collector}`}
                  on_remove={() => void succeeds(() => calls().unfollow_feed(node.id, feed.collector, feed.feed_id), `Stopped following ${feed.label}.`)}
                  remove_label={`Stop following ${feed.label}`}
                >
                  {feed.label}
                </Chip>
              ))}
            </Chips>
          </div>
        )}
        {node.seeded_from && <GroupNews key={node.id} node={node} />}
      </PageHeading>
      {external?.snippet && (
        <Section title="Preview">
          <p>{external.snippet}</p>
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
      <Body key={node.id} node={node} />
      {Widget && <Widget entry={detail.entry} />}
      {node.id === global_context_id && <UnfiledTraySection all={all} />}
      {node.id === global_context_id && <MissingItemsSection />}
      {node.id === global_context_id && <TreeShapeSection />}
      <Beneath key={`beneath-${node.id}`} node={node} all={all} />
      {(!is_external_item || node.items.length > 0) && <Items node={node} />}
      {!is_external_item && <ContextJobs context_id={node.id} />}
      <Links detail={detail} />
    </>
  );
}

export function NodePage({ id }: { id: string }) {
  const go_home = useCallback(() => {
    window.location.hash = return_list_hash().slice(1);
  }, []);
  use_escape_back(go_home);
  const detail = use_data(
    async (api) => {
      const [node, all, entry, tag_groups, tags, assignments] = await Promise.all([
        api.get_context(id),
        api.list_contexts(true),
        api.get_entry(id),
        api.list_tag_groups(),
        api.list_tags(),
        api.list_tag_assignments(id),
      ]);
      return { node, all, entry, tag_groups, tags, assignments };
    },
    [id],
  );
  return (
    <Loaded resource={detail}>
      {({ node, all, entry, tag_groups, tags, assignments }) => (
        <Page node={node} all={all} detail={entry} tag_groups={tag_groups} tags={tags} assignments={assignments} go_home={go_home} />
      )}
    </Loaded>
  );
}

// One context's page: where it sits, its notes, and its items, as a list grouped by kind or as cards arranged in a
// grid, each opening in its own app.

// ── Imports ──────────────────────────────────────────────────────────────────

import { useEffect, useRef, useState } from "react";
import { Chip, Chips } from "@x-tech-laboratories/x-app/web/react/badges";
import { AddIcon, HistoryIcon, Icon, MoreIcon, RefreshIcon } from "@x-tech-laboratories/x-app/web/react/icons";
import { Segmented } from "@x-tech-laboratories/x-app/web/react/controls";
import { Crumbs, PageHeading, Section } from "@x-tech-laboratories/x-app/web/react/layout";
import { open_context_menu } from "@x-tech-laboratories/x-app/web/react/menus";
import { RichText } from "@x-tech-laboratories/x-app/web/react/rich_text";
import { Empty, Loaded } from "@x-tech-laboratories/x-app/web/react/states";
import { toast } from "@x-tech-laboratories/x-app/web/react/toasts";

import { global_context_id, type ContextDetail, type ContextSummary, type ContextView as ViewName } from "../../shared/contexts/model.ts";
import { guidance_route, notes_target } from "../../shared/guidance/model.ts";
import { open_conversation } from "../assistant/selection.ts";
import { attempt, calls, succeeds, use_data } from "../api.ts";
import { GraphPanel } from "../graph/GraphPanel.tsx";
import { ContextJobs } from "../jobs/JobsPage.tsx";
import { open_item_history } from "../history/HistoryView.tsx";
import { context_href, context_menu } from "./actions.tsx";
import { add_item_dialog } from "./AddItemDialog.tsx";
import { follow_dialog, report_text } from "./FeedDialogs.tsx";
import { look_of } from "./kinds.tsx";
import { ItemRow, LinkCounts } from "./ContextItems.tsx";
import { ItemCards, KindCards, group_by_kind } from "./ContextCards.tsx";

// ── Notes ────────────────────────────────────────────────────────────────────

const save_delay_ms = 800;

// The context's notes, saved a moment after typing stops and when the field is left; Global's reach every conversation.
function Notes({ context }: { context: ContextDetail }) {
  const typed = useRef(context.notes);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const save = () => {
    clearTimeout(timer.current);
    if (typed.current !== context.notes) void succeeds(() => calls().set_context_notes(context.id, typed.current));
  };
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <RichText
      label="Notes"
      placeholder={
        context.id === global_context_id
          ? "Standing guidance for the assistant, given in every conversation wherever it starts, such as how you like answers written."
          : "What this context is about, what is next, anything worth keeping beside its items."
      }
      value={context.notes}
      on_change={(markdown) => {
        typed.current = markdown;
        clearTimeout(timer.current);
        timer.current = setTimeout(save, save_delay_ms);
      }}
      on_blur={save}
    />
  );
}

// ── Page ─────────────────────────────────────────────────────────────────────

// The names from the top context down to this one's parent, each linking to its context.
function path_of(context: ContextDetail, all: ContextSummary[]): [string, string][] {
  const path: [string, string][] = [];
  let parent = all.find((each) => each.id === context.parent_id);
  while (parent) {
    path.unshift([parent.name, context_href(parent.id)]);
    const parent_id = parent.parent_id;
    parent = all.find((each) => each.id === parent_id);
  }
  return path;
}

// What was added to the group this context was made from since, offered as new contexts inside it.
function GroupNews({ context }: { context: ContextDetail }) {
  const seed = context.seeded_from!;
  const news = use_data((api) => api.list_feed_group_news(context.id), [context.id, context.feeds.length]);
  const [busy, set_busy] = useState(false);
  const fresh = news.data ?? [];
  if (fresh.length === 0) return null;
  const add = async () => {
    set_busy(true);
    const ids = await attempt(() => calls().add_contexts_from_feeds(seed.collector, fresh.map((feed) => ({ id: feed.id, label: feed.label })), context.id));
    set_busy(false);
    if (ids) {
      toast(`Made ${ids.length} ${ids.length === 1 ? "context" : "contexts"} inside ${context.name}.`, { tone: "good" });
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
        {busy ? "Adding…" : fresh.length === 1 ? "Add as a context" : "Add as contexts"}
      </button>
      <button type="button" onClick={() => void succeeds(() => calls().stop_feed_group_news(context.id), `Stopped suggesting what is new in ${seed.label}.`)}>
        Stop suggesting
      </button>
    </div>
  );
}

// Starts a conversation asking the assistant to propose links, and opens the pane on it.
async function suggest_links(context_id: string): Promise<void> {
  const started = await attempt(() => calls().suggest_links(context_id));
  if (started) open_conversation(started.conversation_id, [context_id], context_id);
}

async function refresh(context_id: string): Promise<void> {
  const report = await attempt(() => calls().refresh_items(context_id));
  if (!report) return;
  const followed = report.joined || report.left ? ` From followed: ${report_text({ ...report, problems: [] })}` : "";
  const said = `Checked ${report.checked}; ${report.updated} changed, ${report.missing} newly missing.${followed}`;
  toast(report.problems.length ? `${said} ${report.problems.join(" ")}` : said, { tone: report.problems.length ? "bad" : "good" });
}

function Page({ context, all }: { context: ContextDetail; all: ContextSummary[] }) {
  const counts = use_data((api) => api.list_link_counts(context.id), [context.id]);
  const summary = all.find((each) => each.id === context.id) ?? { ...context };
  const go_home = () => (window.location.hash = "/overview");
  return (
    <>
      <PageHeading
        title={context.name}
        subtitle={context.is_archived ? "Archived" : `${context.items.length} ${context.items.length === 1 ? "item" : "items"}`}
        actions={
          <>
            <Segmented<ViewName>
              label="Show items as"
              choices={[
                { value: "list", label: "List" },
                { value: "cards", label: "Cards" },
                { value: "grouped", label: "Grouped" },
                { value: "graph", label: "Graph" },
              ]}
              value={context.view}
              on_change={(view) => void succeeds(() => calls().set_context_view(context.id, view))}
            />
            <button type="button" className="accent solid" onClick={() => add_item_dialog(context.id, context.name)}>
              <Icon icon={AddIcon} /> Add
            </button>
            <button type="button" onClick={() => follow_dialog(context.id, context.name, context.feeds)} title="Gather what a tag or project in another app holds">
              Follow…
            </button>
            <button type="button" onClick={() => void suggest_links(context.id)} title="Ask the assistant to read these items and propose people, topics and links">
              Suggest links
            </button>
            <button type="button" onClick={() => void refresh(context.id)} title="Ask each app what became of these items">
              <Icon icon={RefreshIcon} /> Refresh
            </button>
            <button type="button" className="icon" aria-label="History" title="History" onClick={() => open_item_history("context", context.id, context.name)}>
              <Icon icon={HistoryIcon} />
            </button>
            <button type="button" className="icon" aria-label="More" onClick={(event) => open_context_menu(event, context_menu(summary, go_home))}>
              <Icon icon={MoreIcon} />
            </button>
          </>
        }
      >
        {context.parent_id && <Crumbs items={[...path_of(context, all), [context.name, null]]} />}
        {context.feeds.length > 0 && (
          <div className="context-feeds">
            <span className="muted">Follows</span>
            <Chips inline>
              {context.feeds.map((feed) => (
                <Chip
                  key={`${feed.collector}:${feed.feed_id}`}
                  title={`From ${feed.collector}`}
                  on_remove={() => void succeeds(() => calls().unfollow_feed(context.id, feed.collector, feed.feed_id), `Stopped following ${feed.label}.`)}
                  remove_label={`Stop following ${feed.label}`}
                >
                  {feed.label}
                </Chip>
              ))}
            </Chips>
          </div>
        )}
        {context.seeded_from && <GroupNews key={context.id} context={context} />}
      </PageHeading>
      <Section title="Notes" class_name="context-notes" tools={<a href={guidance_route(notes_target(context.id))}>Open in Guidance</a>}>
        <Notes key={context.id} context={context} />
      </Section>
      <ContextJobs context_id={context.id} />
      <LinkCounts.Provider value={counts.data ?? {}}>
      {context.view === "graph" && <GraphPanel key={context.id} context_id={context.id} label={`Graph of ${context.name}`} />}
      {context.view !== "graph" && context.items.length === 0 && <Empty title="Nothing here yet" hint="Add tasks, notes, files, emails and links from the apps that keep them, or start a conversation in the Assistant pane." />}
      {context.view === "cards" && context.items.length > 0 && <ItemCards context={context} />}
      {context.view === "grouped" && context.items.length > 0 && <KindCards context={context} />}
      {context.view === "list" && group_by_kind(context.items).map(([kind, items]) => (
        <Section key={kind} title={`${look_of(kind).plural} · ${items.length}`}>
          <ul className="item-list">
            {items.map((item) => (
              <ItemRow key={item.id} context_id={context.id} item={item} />
            ))}
          </ul>
        </Section>
      ))}
      </LinkCounts.Provider>
    </>
  );
}

export function ContextView({ id }: { id: string }) {
  const detail = use_data(async (api) => ({ context: await api.get_context(id), all: await api.list_contexts(true) }), [id]);
  return <Loaded resource={detail}>{({ context, all }) => <Page context={context} all={all} />}</Loaded>;
}

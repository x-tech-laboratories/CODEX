// What CODEX's pages show, the counts beside their rows, and what stands around every page: Tag Groups and Rule Tags in
// the sidebar and the Assistant beside the page.

// ── Imports ──────────────────────────────────────────────────────────────────

import { useEffect, useRef, type ReactNode } from "react";
import type { AppChrome } from "@x-tech-laboratories/x-app/app/web/settings_page";
import { SearchBox } from "@x-tech-laboratories/x-app/web/react/controls";
import { use_side_pane } from "@x-tech-laboratories/x-app/web/react/shell";
import { use_watch } from "@x-tech-laboratories/x-app/web/react/watch";
import { RobotIcon } from "@x-tech-laboratories/x-app/web/react/icons";

import { global_context_id } from "../shared/contexts/model.ts";
import { attempt, calls, use_data } from "./api.ts";
import { AssistantPane } from "./assistant/AssistantPane.tsx";
import { WorkingMemoryPage } from "./assistant/WorkingMemoryPage.tsx";
import { open_conversation, wanted_watch } from "./assistant/selection.ts";
import { BlueprintsPage } from "./blueprints/BlueprintsPage.tsx";
import { BlueprintView } from "./blueprints/BlueprintView.tsx";
import { NodePage } from "./contexts/NodePage.tsx";
import { NodesTablePage } from "./contexts/NodesTablePage.tsx";
import "./blueprints/node_widget.tsx";
import "./containers/node_widget.tsx";
import "./graph/node_widget.tsx";
import "./guidance/node_widget.tsx";
import "./jobs/node_widget.tsx";
import "./fields/node_widget.tsx";
import { RoutingPage } from "./containers/RoutingPage.tsx";
import { BindingsPage, use_failed_bindings } from "./bindings/BindingsPage.tsx";
import { SearchPage } from "./search/SearchPage.tsx";
import { GraphPage } from "./graph/GraphPage.tsx";
import { GuidancePage } from "./guidance/GuidancePage.tsx";
import { HistoryView } from "./history/HistoryView.tsx";
import { InboxPage } from "./inbox/InboxPage.tsx";
import { JobsPage } from "./jobs/JobsPage.tsx";
import { NotesPage } from "./notes/NotesPage.tsx";
import { TagSidebar } from "./tags/TagSidebar.tsx";
import { get_unified_query, parse_tag_route, set_unified_query, unified_query_watch } from "./unified/model.ts";
import { UnifiedPage } from "./unified/UnifiedPage.tsx";

// ── Views ────────────────────────────────────────────────────────────────────

const focus_of = (parts: readonly string[]): string | null => (parts[0] ? decodeURIComponent(parts[0]) : null);

// How many things wait in the Inbox, beside its row.
function use_waiting(): number | null {
  return use_data((api) => api.get_inbox_count()).data || null;
}

// How many routing moves wait for approval, beside Routing.
function use_pending_moves(): number | null {
  return use_data((api) => api.list_pending_moves("pending")).data?.length || null;
}

const all_page = () => <UnifiedPage selected_tag_ids={[]} />;

type View = (tools: unknown, parts: readonly string[]) => ReactNode;

// A context or item page with no id shows Global or every node.
export const views = {
  all: all_page,
  inbox: () => <InboxPage />,
  routing: () => <RoutingPage />,
  bindings: (_, parts) => <BindingsPage state={focus_of(parts)} />,
  changes: () => <HistoryView />,
  tag: (_, parts) => <UnifiedPage selected_tag_ids={parse_tag_route(parts)} />,
  node: (_, parts) => <NodePage id={focus_of(parts) ?? global_context_id} />,
  item: (_, parts) => (parts[0] ? <NodePage id={decodeURIComponent(parts[0])} /> : all_page()),
  search: () => <SearchPage />,
  nodes: (_, parts) => <NodesTablePage focus={focus_of(parts)} />,
  notes: (_, parts) => <NotesPage focus={focus_of(parts)} />,
  graph: (_, parts) => <GraphPage focus={focus_of(parts)} />,
  blueprints: () => <BlueprintsPage />,
  guidance: (_, parts) => <GuidancePage focus={focus_of(parts)} />,
  jobs: (_, parts) => <JobsPage focus={focus_of(parts)} />,
  working_memory: (_, parts) => <WorkingMemoryPage conversation_id={focus_of(parts)} />,
  blueprint: (_, parts) => (parts[0] ? <BlueprintView id={decodeURIComponent(parts[0])} /> : <BlueprintsPage />),
} satisfies Record<string, View>;

export const page_parts = {
  inbox: { use_badge: use_waiting },
  routing: { use_badge: use_pending_moves },
  bindings: { use_badge: use_failed_bindings },
};

// ── Around the pages ─────────────────────────────────────────────────────────

// Hierarchical Tag Groups & Rule Tags in the sidebar, and the Assistant beside the page on the open node or Global.
export function use_chrome(parts: readonly string[]): AppChrome {
  const [section = "all", id] = parts;
  const context_id = section === "context" ? (id ?? null) : null;
  const selected_tag_ids = section === "tag" ? parse_tag_route(parts.slice(1)) : [];
  const [assistant_open, set_assistant_open] = use_side_pane("codex-assistant-open", true);
  const asked = use_watch(wanted_watch);
  use_watch(unified_query_watch);
  const query = get_unified_query();
  // The node last open, so a conversation it holds opens there.
  const last_context = useRef<string | null>(null);
  if (context_id) last_context.current = context_id;

  // A conversation asked for opens the pane.
  useEffect(() => {
    if (asked > 0) set_assistant_open(true);
  }, [asked]);

  // A codex://conversation/<id> link, from another program or a message, shows that conversation in the pane.
  useEffect(() => {
    if (section !== "conversation" || !id) return;
    const conversation_id = decodeURIComponent(id);
    void attempt(() => calls().get_conversation(conversation_id)).then((found) => {
      if (found) open_conversation(conversation_id, found.contexts.map((each) => each.id), last_context.current);
      else window.location.replace(`#/context/${last_context.current ?? global_context_id}`);
    });
  }, [section, id]);

  return {
    sidebar: <TagSidebar selected_tag_ids={selected_tag_ids} />,
    tools: (
      <div className="header-tools">
        <SearchBox
          label="Search"
          value={query}
          on_input={set_unified_query}
          on_submit={(next) => {
            set_unified_query(next);
            if (section !== "all" && section !== "tag") window.location.hash = "/all";
          }}
        />
        <button
          type="button"
          className="icon header-ai-button"
          aria-pressed={assistant_open}
          aria-label="Assistant"
          title="Assistant"
          onClick={() => set_assistant_open(!assistant_open)}
        >
          <RobotIcon size={18} />
        </button>
      </div>
    ),
    side_pane: {
      title: "Assistant",
      open: assistant_open,
      on_open_change: set_assistant_open,
      width: { default_width: 380, min: 300, max: 720, storage_key: "codex-assistant-width" },
      content: <AssistantPane context_id={context_id ?? global_context_id} />,
    },
  };
}

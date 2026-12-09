// CODEX's pages in X-App's base app: All, Inbox and History at the top of the sidebar, hierarchical Tag Groups and
// Rule Tags beneath them, main-panel detail switching for nodes and items with Back navigation, and the Assistant
// beside the page.

// ── Imports ──────────────────────────────────────────────────────────────────

import { useEffect, useRef } from "react";
import type { AppChrome, AppPage } from "@x-tech-laboratories/x-app/app/web/settings_page";
import { SearchBox } from "@x-tech-laboratories/x-app/web/react/controls";
import { HistoryIcon } from "@x-tech-laboratories/x-app/web/react/icons";
import { use_side_pane } from "@x-tech-laboratories/x-app/web/react/shell";
import { use_watch } from "@x-tech-laboratories/x-app/web/react/watch";
import { Bot, Brain, CalendarClock, Compass, FolderSync, Inbox, Layers, Link2, ScrollText, Search, StickyNote, Table2, Waypoints } from "lucide-react";

import { app } from "../app.ts";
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
import { general_settings, settings_categories } from "./settings/settings.tsx";
import { TagSidebar } from "./tags/TagSidebar.tsx";
import { get_unified_query, parse_tag_route, set_unified_query, unified_query_watch } from "./unified/model.ts";
import { UnifiedPage } from "./unified/UnifiedPage.tsx";

// ── Pages ────────────────────────────────────────────────────────────────────

const focus_of = (parts: string[]): string | null => (parts[0] ? decodeURIComponent(parts[0]) : null);

// How many things wait in the Inbox, beside its row.
function use_waiting(): number | null {
  return use_data((api) => api.get_inbox_count()).data || null;
}

// How many routing moves wait for approval, beside Routing.
function use_pending_moves(): number | null {
  return use_data((api) => api.list_pending_moves("pending")).data?.length || null;
}

const all_page = () => <UnifiedPage selected_tag_ids={[]} />;
const global_page = () => <NodePage id={global_context_id} />;

export const pages: readonly AppPage[] = [
  // Primary sidebar views: clean, unified X-Tasks-style top navigation.
  { id: "all", label: "All", icon: Layers, view: all_page },
  { id: "inbox", label: "Inbox", icon: Inbox, use_badge: use_waiting, view: () => <InboxPage /> },
  { id: "routing", label: "Routing", icon: FolderSync, use_badge: use_pending_moves, view: () => <RoutingPage /> },
  { id: "bindings", label: "Bindings", icon: Link2, use_badge: use_failed_bindings, view: (parts) => <BindingsPage state={focus_of(parts)} /> },
  { id: "history", label: "History", icon: HistoryIcon, view: () => <HistoryView /> },
  // Tag and rule-tag filtered unified views.
  { id: "tag", label: "Tag", in_sidebar: false, view: (parts) => <UnifiedPage selected_tag_ids={parse_tag_route(parts)} /> },
  // Main-panel detail views (switched to when clicking a node or external item; Back returns to the list).
  { id: "context", label: "Node", in_sidebar: false, view: (parts) => (parts[0] ? <NodePage id={decodeURIComponent(parts[0])} /> : global_page()) },
  { id: "item", label: "Item", in_sidebar: false, view: (parts) => (parts[0] ? <NodePage id={decodeURIComponent(parts[0])} /> : all_page()) },
  // Secondary and AI pages: reachable via URL, deep links and the collapsible "Tools & AI" section.
  { id: "search", label: "Search", icon: Search, in_sidebar: false, view: () => <SearchPage /> },
  { id: "nodes", label: "Nodes", icon: Table2, in_sidebar: false, view: (parts) => <NodesTablePage focus={focus_of(parts)} /> },
  { id: "notes", label: "Notes", icon: StickyNote, in_sidebar: false, view: (parts) => <NotesPage focus={focus_of(parts)} /> },
  { id: "graph", label: "Graph", icon: Waypoints, in_sidebar: false, view: (parts) => <GraphPage focus={focus_of(parts)} /> },
  { id: "blueprints", label: "Blueprints", icon: ScrollText, in_sidebar: false, view: () => <BlueprintsPage /> },
  { id: "guidance", label: "Guidance", icon: Compass, in_sidebar: false, view: (parts) => <GuidancePage focus={focus_of(parts)} /> },
  { id: "jobs", label: "Jobs", icon: CalendarClock, in_sidebar: false, view: (parts) => <JobsPage focus={focus_of(parts)} /> },
  { id: "working-memory", label: "Working memory", icon: Brain, in_sidebar: false, view: (parts) => <WorkingMemoryPage conversation_id={focus_of(parts)} /> },
  { id: "blueprint", label: "Blueprint", in_sidebar: false, active_as: "blueprints", view: (parts) => (parts[0] ? <BlueprintView id={decodeURIComponent(parts[0])} /> : <BlueprintsPage />) },
  { id: "conversation", label: "Conversation", in_sidebar: false, view: all_page },
  { id: "overview", label: "All", in_sidebar: false, view: all_page },
  { id: "memory", label: "Notes", in_sidebar: false, active_as: "notes", view: (parts) => <NotesPage focus={focus_of(parts)} /> },
];

// ── Around the pages ─────────────────────────────────────────────────────────

// Hierarchical Tag Groups & Rule Tags in the sidebar, and the Assistant beside the page on the open node or Global.
function use_chrome(parts: readonly string[]): AppChrome {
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
          <Bot size={18} />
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

// Everything the base app's page is given, as render_app takes it.
export const app_pages = { app, pages, default_page: "all", use_chrome, general_settings, settings_categories };

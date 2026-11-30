// CODEX's pages in X-App's base app: Contexts, the Inbox, Notes, Graph, Blueprints, Guidance, Jobs and History in the sidebar, a
// context's and a blueprint's own pages, the tree of contexts under the sidebar's rows and the Assistant beside the page.

// ── Imports ──────────────────────────────────────────────────────────────────

import { useEffect, useRef } from "react";
import type { AppChrome, AppPage } from "@x-tech-laboratories/x-app/app/web/settings_page";
import { HistoryIcon, HomeIcon } from "@x-tech-laboratories/x-app/web/react/icons";
import { use_side_pane } from "@x-tech-laboratories/x-app/web/react/shell";
import { use_watch } from "@x-tech-laboratories/x-app/web/react/watch";
import { Bot, CalendarClock, Compass, Inbox, ScrollText, StickyNote, Waypoints } from "lucide-react";

import { app } from "../app.ts";
import { global_context_id } from "../shared/contexts/model.ts";
import { attempt, calls, use_data } from "./api.ts";
import { AssistantPane } from "./assistant/AssistantPane.tsx";
import { open_conversation, wanted_watch } from "./assistant/selection.ts";
import { BlueprintsPage } from "./blueprints/BlueprintsPage.tsx";
import { BlueprintView } from "./blueprints/BlueprintView.tsx";
import { ContextTree } from "./contexts/ContextTree.tsx";
import { ContextView } from "./contexts/ContextView.tsx";
import { HomeView } from "./contexts/HomeView.tsx";
import { GraphPage } from "./graph/GraphPage.tsx";
import { GuidancePage } from "./guidance/GuidancePage.tsx";
import { HistoryView } from "./history/HistoryView.tsx";
import { InboxPage } from "./inbox/InboxPage.tsx";
import { JobsPage } from "./jobs/JobsPage.tsx";
import { NotesPage } from "./notes/NotesPage.tsx";
import { general_settings, settings_categories } from "./settings/settings.tsx";

// ── Pages ────────────────────────────────────────────────────────────────────

const focus_of = (parts: string[]): string | null => (parts[0] ? decodeURIComponent(parts[0]) : null);

// How many things wait in the Inbox, beside its row.
function use_waiting(): number | null {
  return use_data((api) => api.get_inbox_count()).data || null;
}

export const pages: readonly AppPage[] = [
  { id: "overview", label: "Contexts", icon: HomeIcon, view: () => <HomeView /> },
  { id: "inbox", label: "Inbox", icon: Inbox, use_badge: use_waiting, view: () => <InboxPage /> },
  { id: "notes", label: "Notes", icon: StickyNote, view: (parts) => <NotesPage focus={focus_of(parts)} /> },
  { id: "graph", label: "Graph", icon: Waypoints, view: (parts) => <GraphPage focus={focus_of(parts)} /> },
  { id: "blueprints", label: "Blueprints", icon: ScrollText, view: () => <BlueprintsPage /> },
  { id: "guidance", label: "Guidance", icon: Compass, view: (parts) => <GuidancePage focus={focus_of(parts)} /> },
  { id: "jobs", label: "Jobs", icon: CalendarClock, view: (parts) => <JobsPage focus={focus_of(parts)} /> },
  { id: "history", label: "History", icon: HistoryIcon, view: () => <HistoryView /> },
  // Reached by their routes, such as from the tree, a link or a notification.
  { id: "context", label: "Context", in_sidebar: false, view: (parts) => (parts[0] ? <ContextView id={parts[0]} /> : <HomeView />) },
  { id: "blueprint", label: "Blueprint", in_sidebar: false, active_as: "blueprints", view: (parts) => (parts[0] ? <BlueprintView id={decodeURIComponent(parts[0])} /> : <BlueprintsPage />) },
  { id: "conversation", label: "Conversation", in_sidebar: false, view: () => <HomeView /> },
  // The Notes page's route before it was renamed, as a link or bookmark kept from then names it.
  { id: "memory", label: "Notes", in_sidebar: false, active_as: "notes", view: (parts) => <NotesPage focus={focus_of(parts)} /> },
];

// ── Around the pages ─────────────────────────────────────────────────────────

// The tree of contexts under the sidebar's rows, and the Assistant beside the page, on the context open or Global.
function use_chrome(parts: readonly string[]): AppChrome {
  const [section, id] = parts;
  const context_id = section === "context" ? (id ?? null) : null;
  const [assistant_open, set_assistant_open] = use_side_pane("codex-assistant-open", true);
  const asked = use_watch(wanted_watch);
  // The context last open, so a conversation it holds opens there.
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
      else window.location.replace(last_context.current ? `#/context/${last_context.current}` : "#/overview");
    });
  }, [section, id]);

  return {
    sidebar: <ContextTree active_id={context_id ?? global_context_id} />,
    tools: (
      <button type="button" className="icon" aria-pressed={assistant_open} aria-label="Assistant" title="Assistant" onClick={() => set_assistant_open(!assistant_open)}>
        <Bot size={18} />
      </button>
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
export const app_pages = { app, pages, default_page: "overview", use_chrome, general_settings, settings_categories };

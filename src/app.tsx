// CODEX as one object, which X-App builds and runs as the server, the desktop daemon and window, and the page.

// ── Imports ──────────────────────────────────────────────────────────────────

import { define_app } from "@x-tech-laboratories/x-app";
import { fit_window_size } from "@x-tech-laboratories/x-app/app/window_size";
import { BrainIcon, CalendarClockIcon, CompassIcon, GraphIcon, HistoryIcon, InboxIcon, LayersIcon, LinkIcon, MoveToFolderIcon, NotesIcon, ScrollIcon, SearchIcon, TableIcon } from "@x-tech-laboratories/x-app/web/react/icons";

import { seed_samples } from "./dev/seed.ts";
import { tray_rows } from "./main/tray_menu.ts";
import { codex_services } from "./server/services.ts";
import { default_keep_days } from "./shared/history/model.ts";
import { link_scheme, route_of_link } from "./shared/links.ts";
import { page_only_refusal } from "./shared/page_api.ts";
import { prompts } from "./shared/prompts/prompts.ts";
import { common_settings, desktop_settings, settings_descriptions } from "./shared/settings.ts";
import { entities } from "./entities.ts";
import { features } from "./shared/store.ts";
import { general_settings, settings_categories } from "./web/settings/settings.tsx";
import { page_parts, use_chrome, views } from "./web/views.tsx";

// ── App ──────────────────────────────────────────────────────────────────────

export default define_app({
  id: "codex",
  name: "CODEX",
  description: "Contexts that gather items from other apps",
  summary: "Serves CODEX as a web app and syncs its devices.",
  // What an AI client reads first about CODEX, wherever the MCP endpoint runs.
  instructions: prompts.mcp.instructions.join(" "),
  data_name: "contexts",
  ports: { server: 7770, sync: 27771, mcp: 3922 },
  server_example: "https://codex.example.org",
  token_prefix: "cx",
  link_scheme,
  // A device on a CODEX from before sync compared layouts would send entries' type and flat attributes this layout drops, so it is refused until updated.
  require_peer_schema: true,
  history_days: default_keep_days,
  page_only_refusal,
  settings: common_settings,
  settings_descriptions,
  setting_key_example: "refresh_minutes",
  desktop_settings,
  features,
  entities,
  pages: {
    all: { label: "All", icon: LayersIcon, shows: "all" },
    inbox: { label: "Inbox", icon: InboxIcon, shows: "inbox" },
    routing: { label: "Routing", icon: MoveToFolderIcon, shows: "routing" },
    bindings: { label: "Bindings", icon: LinkIcon, shows: "bindings" },
    history: { label: "History", icon: HistoryIcon, shows: "changes" },
    // Reached from the sidebar's tags, a node, an item or a link.
    tag: { label: "Tag", in_sidebar: false, shows: "tag" },
    context: { label: "Node", in_sidebar: false, shows: "node" },
    item: { label: "Item", in_sidebar: false, shows: "item" },
    search: { label: "Search", icon: SearchIcon, in_sidebar: false, shows: "search" },
    nodes: { label: "Nodes", icon: TableIcon, in_sidebar: false, shows: "nodes" },
    notes: { label: "Notes", icon: NotesIcon, in_sidebar: false, shows: "notes" },
    graph: { label: "Graph", icon: GraphIcon, in_sidebar: false, shows: "graph" },
    blueprints: { label: "Blueprints", icon: ScrollIcon, in_sidebar: false, shows: "blueprints" },
    guidance: { label: "Guidance", icon: CompassIcon, in_sidebar: false, shows: "guidance" },
    jobs: { label: "Jobs", icon: CalendarClockIcon, in_sidebar: false, shows: "jobs" },
    "working-memory": { label: "Working memory", icon: BrainIcon, in_sidebar: false, shows: "working_memory" },
    blueprint: { label: "Blueprint", in_sidebar: false, active_as: "blueprints", shows: "blueprint" },
    conversation: { label: "Conversation", in_sidebar: false, shows: "all" },
    overview: { label: "All", in_sidebar: false, shows: "all" },
    memory: { label: "Notes", in_sidebar: false, active_as: "notes", shows: "notes" },
  },
  web: { views, page_parts, default_page: "all", use_chrome, general_settings, settings_categories },
  daemon: { services: { codex: codex_services } },
  desktop: { default_size: fit_window_size, route_of_link, tray: tray_rows },
  // An item's picture is loaded from wherever its app keeps it.
  security: { images_from: ["https:"] },
  package: {
    categories: ["Office"],
    launcher_actions: [],
    nix: {
      description: "Contexts that gather tasks, notes, files, emails and links from the apps that keep them",
      module_description: "a web app of contexts gathering items from other apps, that its devices sync with",
      git_dependencies: { "node_modules/@x-tech-laboratories/robobuddy": "https://github.com/BeatLink/RoboBuddy.git" },
    },
  },
  dev: { seed: seed_samples },
});

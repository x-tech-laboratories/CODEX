// Background script for the CODEX Firefox WebExtension: streams live bookmark events to CODEX, executes CODEX
// bookmark move commands via SSE + alarm fallback, and provides the "File page into CODEX Container" context menu.

import { codex_call, normalize_server_url, stream_codex_events } from "./lib/client.js";
import {
  bookmark_node_to_item,
  create_echo_guard,
  execute_bookmark_command,
  flatten_bookmark_tree,
  resolve_folder_chain,
} from "./lib/bookmarks_sync.js";

const sync_alarm_name = "codex-bookmark-sync";
const poll_alarm_name = "codex-command-poll";
const menu_root_id = "codex-file-container-root";
const menu_prefix = "codex-file-container:";

const echo_guard = create_echo_guard(5_000);
let sse_controller = null;
let cached_containers = [];

async function load_config() {
  const stored = await browser.storage.local.get({
    server_url: "http://127.0.0.1:4173",
    token: "",
    auto_sync: true,
  });
  return {
    server_url: normalize_server_url(stored.server_url),
    token: String(stored.token ?? "").trim(),
    auto_sync: stored.auto_sync !== false,
  };
}

function is_configured(config) {
  return Boolean(config.server_url && config.token);
}

// Rebuilds the right-click context menu with the user's current CODEX container nodes.
async function refresh_context_menus(config) {
  await browser.contextMenus.removeAll();
  if (!is_configured(config)) return;
  try {
    cached_containers = await codex_call(config, "list_containers", []);
  } catch {
    return;
  }
  if (!Array.isArray(cached_containers) || cached_containers.length === 0) return;

  browser.contextMenus.create({
    id: menu_root_id,
    title: "File page into CODEX Container",
    contexts: ["page", "link"],
  });
  for (const container of cached_containers) {
    browser.contextMenus.create({
      id: `${menu_prefix}${container.id}`,
      parentId: menu_root_id,
      title: container.name,
      contexts: ["page", "link"],
    });
  }
}

// Pushes the full Firefox bookmark folder tree and bookmark index to CODEX.
async function sync_full_tree(config) {
  if (!is_configured(config)) return { ok: false, error: "Not configured." };
  const tree = await browser.bookmarks.getTree();
  const snapshot = flatten_bookmark_tree(tree);
  const result = await codex_call(config, "bookmark_bridge_sync", [snapshot]);
  await refresh_context_menus(config);
  return result;
}

// Executes one move command and reports the result back to CODEX.
async function handle_command(config, command) {
  const outcome = await execute_bookmark_command(browser.bookmarks, command, echo_guard);
  await codex_call(config, "bookmark_bridge_complete", [command.id, outcome]);
  if (outcome.ok) await sync_full_tree(config).catch(() => undefined);
}

// Polls any pending commands queued while SSE was reconnecting.
async function poll_commands(config) {
  if (!is_configured(config)) return;
  const commands = await codex_call(config, "bookmark_bridge_poll", []);
  if (!Array.isArray(commands)) return;
  for (const command of commands) {
    await handle_command(config, command);
  }
}

// Maintains an authenticated SSE connection to CODEX /api/events for immediate write-back command delivery.
async function start_sse_loop() {
  if (sse_controller) sse_controller.abort();
  const controller = new AbortController();
  sse_controller = controller;

  while (!controller.signal.aborted) {
    const config = await load_config();
    if (!is_configured(config) || !config.auto_sync) return;
    try {
      await poll_commands(config);
      await stream_codex_events(
        config,
        ({ event, data }) => {
          if (event === "codex:bookmark_command" && data && typeof data === "object") {
            void handle_command(config, data);
          }
        },
        controller.signal,
      );
    } catch {
      // Back off before reconnecting if the server is temporarily unreachable.
    }
    if (controller.signal.aborted) return;
    await new Promise((resolve) => setTimeout(resolve, 10_000));
  }
}

// Files a URL + title into a CODEX container node, and also bookmarks it in the container's bound Firefox folder if any.
async function file_page_into_container(config, container_id, title, url) {
  const containers = cached_containers.length > 0 ? cached_containers : await codex_call(config, "list_containers", []);
  const target = containers.find((each) => each.id === container_id);
  const bookmark_binding = target?.bindings?.find(
    (binding) => binding.collector === "bookmarks" && (binding.direction === "push" || binding.direction === "both"),
  );

  if (bookmark_binding) {
    const folder_guid = bookmark_binding.container_id.startsWith("folder:")
      ? bookmark_binding.container_id.slice("folder:".length)
      : bookmark_binding.container_id;
    const existing = await browser.bookmarks.search({ url });
    let node;
    if (existing[0]) {
      echo_guard.mark(existing[0].id);
      node = await browser.bookmarks.move(existing[0].id, { parentId: folder_guid });
    } else {
      node = await browser.bookmarks.create({ parentId: folder_guid, title: title || url, url });
      echo_guard.mark(node.id);
    }
    const { folder_path, ancestor_ids } = await resolve_folder_chain(browser.bookmarks, node.parentId);
    const found = bookmark_node_to_item(node, folder_path, ancestor_ids);
    await codex_call(config, "add_item", [[container_id], "bookmarks", found]);
    return { ok: true, bookmarked: true };
  }

  await codex_call(config, "add_item", [
    [container_id],
    "links",
    { source_id: url, kind: "link", title: title || url, uri: url },
  ]);
  return { ok: true, bookmarked: false };
}

// ── Firefox bookmark listeners ───────────────────────────────────────────────

async function push_bookmark_change(kind, id, fallback_node = null) {
  if (echo_guard.is_suppressed(id)) return;
  const config = await load_config();
  if (!is_configured(config) || !config.auto_sync) return;

  if (kind === "removed") {
    await codex_call(config, "bookmark_bridge_event", [{ kind: "removed", source_id: id }]).catch(() => undefined);
    return;
  }

  const [node] = fallback_node ? [fallback_node] : await browser.bookmarks.get(id).catch(() => []);
  if (!node) return;
  if (!node.url) {
    // Folder created, renamed, or moved: push the updated folder tree.
    await sync_full_tree(config).catch(() => undefined);
    return;
  }
  const { folder_path, ancestor_ids } = await resolve_folder_chain(browser.bookmarks, node.parentId);
  const bookmark = bookmark_node_to_item(node, folder_path, ancestor_ids);
  await codex_call(config, "bookmark_bridge_event", [
    { kind, source_id: node.id, parent_id: node.parentId ?? "", bookmark },
  ]).catch(() => undefined);
}

browser.bookmarks.onCreated.addListener((id, node) => {
  void push_bookmark_change("created", id, node);
});

browser.bookmarks.onChanged.addListener((id) => {
  void push_bookmark_change("changed", id);
});

browser.bookmarks.onMoved.addListener((id) => {
  void push_bookmark_change("moved", id);
});

browser.bookmarks.onRemoved.addListener((id, remove_info) => {
  if (remove_info?.node && !remove_info.node.url) {
    void load_config().then((config) => sync_full_tree(config).catch(() => undefined));
    return;
  }
  void push_bookmark_change("removed", id);
});

browser.contextMenus.onClicked.addListener((info, tab) => {
  if (typeof info.menuItemId !== "string" || !info.menuItemId.startsWith(menu_prefix)) return;
  const container_id = info.menuItemId.slice(menu_prefix.length);
  const url = info.linkUrl || info.pageUrl || tab?.url || "";
  const title = info.linkText || tab?.title || url;
  if (!url) return;
  void load_config().then((config) => file_page_into_container(config, container_id, title, url));
});

// ── Alarms & lifecycle ───────────────────────────────────────────────────────

async function bootstrap() {
  browser.alarms.create(sync_alarm_name, { periodInMinutes: 5 });
  browser.alarms.create(poll_alarm_name, { periodInMinutes: 1 });
  const config = await load_config();
  if (is_configured(config) && config.auto_sync) {
    await sync_full_tree(config).catch(() => undefined);
    void start_sse_loop();
  }
}

browser.alarms.onAlarm.addListener((alarm) => {
  void load_config().then(async (config) => {
    if (!is_configured(config) || !config.auto_sync) return;
    if (alarm.name === sync_alarm_name) await sync_full_tree(config).catch(() => undefined);
    if (alarm.name === poll_alarm_name) await poll_commands(config).catch(() => undefined);
  });
});

browser.runtime.onInstalled.addListener(() => {
  void bootstrap();
});

browser.runtime.onStartup.addListener(() => {
  void bootstrap();
});

// ── Popup / options messaging ────────────────────────────────────────────────

browser.runtime.onMessage.addListener((message) => {
  if (!message || typeof message !== "object") return undefined;
  if (message.type === "sync_now") {
    return load_config().then((config) => sync_full_tree(config));
  }
  if (message.type === "config_updated") {
    return bootstrap().then(() => ({ ok: true }));
  }
  if (message.type === "file_tab") {
    return load_config().then((config) => file_page_into_container(config, message.container_id, message.title, message.url));
  }
  if (message.type === "get_popup_state") {
    return load_config().then(async (config) => {
      if (!is_configured(config)) return { configured: false, containers: [], status: null };
      try {
        const [status, containers] = await Promise.all([
          codex_call(config, "bookmark_bridge_status", []),
          codex_call(config, "list_containers", []),
        ]);
        cached_containers = Array.isArray(containers) ? containers : [];
        return { configured: true, status, containers: cached_containers };
      } catch (error) {
        return {
          configured: true,
          status: null,
          containers: [],
          error: error instanceof Error ? error.message : String(error),
        };
      }
    });
  }
  return undefined;
});

void bootstrap();

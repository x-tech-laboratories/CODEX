// Pure bookmark tree flattening, echo-loop suppression, and command execution helpers for the Firefox extension.

// Firefox's hidden root node id; its direct children (Bookmarks Menu, Bookmarks Toolbar, Other Bookmarks, etc.) are
// real top-level folders that users can bind to CODEX container nodes.
const hidden_root_id = "root________";

// Converts Firefox's browser.bookmarks.getTree() output into CODEX ExternalContainer[] folders and FoundItem[] bookmarks.
export function flatten_bookmark_tree(roots) {
  const folders = [];
  const bookmarks = [];

  const walk = (node, path_parts, ancestor_ids) => {
    const is_root = node.id === hidden_root_id;
    const is_folder = node.type === "folder" || (!node.url && Array.isArray(node.children));

    if (is_folder) {
      const label_part = (node.title || "").trim();
      const next_path = !is_root && label_part ? [...path_parts, label_part] : path_parts;
      const next_ancestors = is_root ? ancestor_ids : [...ancestor_ids, node.id];
      if (!is_root && next_path.length > 0) {
        folders.push({
          id: `folder:${node.id}`,
          label: next_path.join(" / "),
          kind: "Folder",
        });
      }
      for (const child of node.children ?? []) {
        walk(child, next_path, next_ancestors);
      }
      return;
    }

    if (node.url) {
      const folder_label = path_parts.join(" / ");
      bookmarks.push({
        source_id: node.id,
        kind: "link",
        title: (node.title || "").trim() || node.url || "Untitled bookmark",
        snippet: folder_label,
        uri: node.url,
        detail: {
          folder: folder_label,
          parent_id: node.parentId ?? "",
          ancestor_ids: ancestor_ids.join(","),
        },
      });
    }
  };

  for (const root of roots ?? []) walk(root, [], []);
  return { folders, bookmarks };
}

// Builds a single CODEX FoundItem from a Firefox BookmarkTreeNode plus its resolved ancestor path.
export function bookmark_node_to_item(node, folder_path = "", ancestor_ids = []) {
  return {
    source_id: node.id,
    kind: "link",
    title: (node.title || "").trim() || node.url || "Untitled bookmark",
    snippet: folder_path,
    uri: node.url ?? "",
    detail: {
      folder: folder_path,
      parent_id: node.parentId ?? "",
      ancestor_ids: ancestor_ids.join(","),
    },
  };
}

// Tracks bookmark IDs recently moved by CODEX itself so Firefox's resulting onMoved event does not echo back.
export function create_echo_guard(ttl_ms = 5_000, now_fn = () => Date.now()) {
  const recent = new Map();
  return {
    mark(bookmark_id) {
      recent.set(bookmark_id, now_fn() + ttl_ms);
    },
    is_suppressed(bookmark_id) {
      const until = recent.get(bookmark_id);
      if (until === undefined) return false;
      if (now_fn() > until) {
        recent.delete(bookmark_id);
        return false;
      }
      return true;
    },
  };
}

// Resolves a folder's slash-separated display path and ancestor IDs using browser.bookmarks.get.
export async function resolve_folder_chain(bookmarks_api, folder_id) {
  const parts = [];
  const ancestor_ids = [];
  let current = folder_id;
  while (current && current !== hidden_root_id) {
    const [node] = await bookmarks_api.get(current);
    if (!node) break;
    ancestor_ids.unshift(node.id);
    if (node.title) parts.unshift(node.title.trim());
    current = node.parentId;
  }
  return { folder_path: parts.join(" / "), ancestor_ids };
}

// Executes one CODEX write-back command against Firefox's browser.bookmarks API.
export async function execute_bookmark_command(bookmarks_api, command, echo_guard) {
  if (command.kind !== "move") {
    return { ok: false, error: `Unsupported command kind: ${command.kind}` };
  }
  try {
    echo_guard.mark(command.bookmark_id);
    const moved = await bookmarks_api.move(command.bookmark_id, { parentId: command.parent_id });
    const { folder_path, ancestor_ids } = await resolve_folder_chain(bookmarks_api, moved.parentId);
    return {
      ok: true,
      bookmark: bookmark_node_to_item(moved, folder_path, ancestor_ids),
    };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

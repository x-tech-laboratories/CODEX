export interface FirefoxBookmarkNode {
  id: string;
  parentId?: string;
  title?: string;
  url?: string;
  type?: string;
  children?: FirefoxBookmarkNode[];
}

export interface FlattenedFolder {
  id: string;
  label: string;
  kind: string;
}

export interface FlattenedBookmark {
  source_id: string;
  kind: string;
  title: string;
  snippet: string;
  uri: string;
  detail: Record<string, string>;
}

export interface EchoGuard {
  mark(bookmark_id: string): void;
  is_suppressed(bookmark_id: string): boolean;
}

export interface BookmarksApiLike {
  get(id: string): Promise<FirefoxBookmarkNode[]>;
  move(id: string, destination: { parentId: string }): Promise<FirefoxBookmarkNode>;
}

export function flatten_bookmark_tree(roots: FirefoxBookmarkNode[]): {
  folders: FlattenedFolder[];
  bookmarks: FlattenedBookmark[];
};
export function bookmark_node_to_item(
  node: FirefoxBookmarkNode,
  folder_path?: string,
  ancestor_ids?: string[],
): FlattenedBookmark;
export function create_echo_guard(ttl_ms?: number, now_fn?: () => number): EchoGuard;
export function resolve_folder_chain(
  bookmarks_api: Pick<BookmarksApiLike, "get">,
  folder_id: string | undefined,
): Promise<{ folder_path: string; ancestor_ids: string[] }>;
export function execute_bookmark_command(
  bookmarks_api: BookmarksApiLike,
  command: { kind: string; bookmark_id: string; parent_id: string },
  echo_guard: EchoGuard,
): Promise<{ ok: boolean; error?: string; bookmark?: FlattenedBookmark }>;

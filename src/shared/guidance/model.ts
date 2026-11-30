// The shapes the guidance feature hands the page and other programs: what the user wrote about how the assistant should
// work, in one place: Global's notes, each context's notes, how information is linked together and used, each tool
// plugin's or source app's guidance by the source the run counts it as, and the blueprints. The page imports only these.

// ── Names ────────────────────────────────────────────────────────────────────

// The synced setting holding the user's guidance, by source: a collector's id, such as x-tasks, or a tool plugin's
// source, such as tool:codex.web/web.
export const guidance_setting = "plugin_guidance";

// The synced setting holding the user's guidance on how information is linked together and used, as Markdown.
export const linking_setting = "linking_guidance";

// The longest guidance the user may keep for one source, and for linking.
export const longest_guidance = 4000;

// The user's guidance for one source in a stored setting, empty for none.
export function guidance_in(saved: unknown, source: string): string {
  if (!saved || typeof saved !== "object" || Array.isArray(saved)) return "";
  const text = (saved as Record<string, unknown>)[source];
  return typeof text === "string" ? text : "";
}

// Every source's guidance in a stored setting, leaving out those with none.
export function guidance_by_source(saved: unknown): Record<string, string> {
  if (!saved || typeof saved !== "object" || Array.isArray(saved)) return {};
  return Object.fromEntries(Object.keys(saved).map((source) => [source, guidance_in(saved, source)]).filter(([, said]) => said !== ""));
}

// The linking guidance in its stored setting, empty for none.
export function linking_in(saved: unknown): string {
  return typeof saved === "string" ? saved.trim() : "";
}

// ── Targets ──────────────────────────────────────────────────────────────────

// Where one piece of guidance is kept: Global's notes, a context's notes, the linking guidance, or a source's guidance.
export type GuidanceKind = "global" | "context" | "linking" | "plugin";

export interface GuidanceTarget {
  kind: GuidanceKind;
  // The context's id or the source; empty for Global and linking.
  id: string;
}

// The context Global's notes are kept on.
const global_id = "global";

// A target as written: global, linking, context:<id> or plugin:<source>; context:global is Global. Null when it names none.
export function parse_target(target: unknown): GuidanceTarget | null {
  if (typeof target !== "string") return null;
  const written = target.trim();
  if (written === "global") return { kind: "global", id: "" };
  if (written === "linking") return { kind: "linking", id: "" };
  const at = written.indexOf(":");
  if (at <= 0 || at === written.length - 1) return null;
  const kind = written.slice(0, at);
  const id = written.slice(at + 1).trim();
  if (!id) return null;
  if (kind === "context") return id === global_id ? { kind: "global", id: "" } : { kind: "context", id };
  if (kind === "plugin") return { kind: "plugin", id };
  return null;
}

// The target a context's notes are kept under: global for Global's.
export function notes_target(context_id: string): string {
  return context_id === global_id ? "global" : `context:${context_id}`;
}

// The target a source's guidance is kept under, such as plugin:x-tasks.
export function plugin_target(source: string): string {
  return `plugin:${source}`;
}

export function target_text(target: GuidanceTarget): string {
  return target.kind === "global" || target.kind === "linking" ? target.kind : `${target.kind}:${target.id}`;
}

// The Guidance page opened on one entry.
export function guidance_route(target: string): string {
  return `#/guidance/${encodeURIComponent(target)}`;
}

// The element an entry on the Guidance page is drawn in, which its route scrolls to.
export function guidance_anchor(target: string): string {
  return `guidance-${target}`;
}

// ── Listing ──────────────────────────────────────────────────────────────────

// One piece of guidance as the Guidance page and get_guidance give it.
export interface GuidanceEntry {
  // As set_guidance takes it, such as context:<id>.
  target: string;
  kind: GuidanceKind;
  label: string;
  // The text in Markdown; empty for none yet.
  text: string;
  // For a context: its parent and how deep it sits under Global; for a source: whether it is a tool plugin.
  parent_id?: string | null;
  depth?: number;
  is_archived?: boolean;
  is_tool_plugin?: boolean;
}

// A blueprint as the Guidance page lists it: a workflow, step by step.
export interface WorkflowEntry {
  id: string;
  title: string;
  applies_when: string;
  status: string;
}

export interface GuidanceOverview {
  global: GuidanceEntry;
  // In tree order, Global's left out.
  contexts: GuidanceEntry[];
  linking: GuidanceEntry;
  // Every source app and tool plugin, those with no guidance yet included, then any source no longer running that has some.
  plugins: GuidanceEntry[];
  workflows: WorkflowEntry[];
}

// What set_guidance did, with the text before and after.
export interface GuidanceChange {
  target: string;
  label: string;
  before: string;
  after: string;
  message: string;
}

// A change to guidance waiting for the user: the guidance as it reads now and as it would, and why.
export interface GuidanceProposal {
  target: string;
  label: string;
  before: string;
  after: string;
  reason: string;
}

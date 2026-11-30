// The shapes the guidance feature hands the page and other programs: what the user wants the assistant to follow, kept
// as entries of type `guidance`, each an instruction (how the assistant should work) or a convention (how things are
// named, formatted and organised, which the user follows too), for general use, for linking or for one plugin, and
// applying in the contexts it is part_of. The page imports only these.

// ── Imports ──────────────────────────────────────────────────────────────────

import { longest_entry_body } from "../entries/model.ts";

// ── Names ────────────────────────────────────────────────────────────────────

// The entry type guidance is kept as.
export const guidance_type = "guidance";

// An instruction says how the assistant should work; a convention how things are named, formatted and organised.
export const guidance_kinds = ["instruction", "convention"] as const;
export type GuidanceEntryKind = (typeof guidance_kinds)[number];

// The target attribute for guidance in general, as against linking or one plugin's.
export const general_target = "general";

// The target attribute for the guidance on how information is linked together and used.
export const linking_target = "linking";

// The most characters the guidance of one place and kind may hold together; set_guidance keeps it in as many entries
// as the entries' body cap needs.
export const longest_guidance = 4000;

// ── Targets ──────────────────────────────────────────────────────────────────

// Where one piece of guidance is given: everywhere (Global), in one context, when linking, or with one source.
export type GuidanceKind = "global" | "context" | "linking" | "plugin";

export interface GuidanceTarget {
  kind: GuidanceKind;
  // The context's id or the source; empty for Global and linking.
  id: string;
}

// The context Global's guidance is part of.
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

// The target a context's guidance is given under: global for Global's.
export function notes_target(context_id: string): string {
  return context_id === global_id ? "global" : `context:${context_id}`;
}

// The target a source's guidance is given under, such as plugin:x-tasks.
export function plugin_target(source: string): string {
  return `plugin:${source}`;
}

export function target_text(target: GuidanceTarget): string {
  return target.kind === "global" || target.kind === "linking" ? target.kind : `${target.kind}:${target.id}`;
}

// The target attribute an entry for this target carries: general, linking, or plugin: and the source.
export function target_attribute(target: GuidanceTarget): string {
  if (target.kind === "linking") return linking_target;
  if (target.kind === "plugin") return plugin_target(target.id);
  return general_target;
}

// The source a target attribute names, or empty for general and linking.
export function source_of_attribute(attribute: unknown): string {
  return typeof attribute === "string" && attribute.startsWith("plugin:") ? attribute.slice("plugin:".length) : "";
}

// The kind given, an instruction unless it names a convention.
export function checked_guidance_kind(kind: unknown): GuidanceEntryKind {
  if (kind === undefined || kind === null || kind === "") return "instruction";
  if (!(guidance_kinds as readonly unknown[]).includes(kind)) throw new Error("Give the kind as instruction or convention.");
  return kind as GuidanceEntryKind;
}

// How the page names one place and kind: its target for instructions, convention/ and its target for conventions.
export function guidance_key(target: string, kind: GuidanceEntryKind = "instruction"): string {
  return kind === "convention" ? `convention/${target}` : target;
}

// The Guidance page opened on one place and kind.
export function guidance_route(target: string, kind: GuidanceEntryKind = "instruction"): string {
  return `#/guidance/${encodeURIComponent(guidance_key(target, kind))}`;
}

// The element a place and kind on the Guidance page is drawn in, which its route scrolls to.
export function guidance_anchor(key: string): string {
  return `guidance-${key}`;
}

// The text in parts that each fit an entry's body, split between paragraphs where it can, then between lines or words.
export function guidance_parts(text: string, longest = longest_entry_body): string[] {
  const parts: string[] = [];
  let part = "";
  const keep = () => {
    if (part.trim()) parts.push(part.trim());
    part = "";
  };
  for (const paragraph of text.trim().split(/\n\s*\n/)) {
    let left = paragraph.trim();
    if (!left) continue;
    if (part && part.length + 2 + left.length <= longest) {
      part = `${part}\n\n${left}`;
      continue;
    }
    keep();
    while (left.length > longest) {
      const cut = Math.max(left.lastIndexOf("\n", longest), left.lastIndexOf(" ", longest));
      const at = cut > longest / 2 ? cut : longest;
      parts.push(left.slice(0, at).trim());
      left = left.slice(at).trim();
    }
    part = left;
  }
  keep();
  return parts;
}

// ── Listing ──────────────────────────────────────────────────────────────────

// The guidance of one place and kind as the Guidance page and get_guidance give it.
export interface GuidanceEntry {
  // As set_guidance takes it, such as context:<id>.
  target: string;
  kind: GuidanceKind;
  guidance_kind: GuidanceEntryKind;
  label: string;
  // The text in Markdown, the bodies of its entries in the order they were made; empty for none yet.
  text: string;
  // The guidance entries holding it, oldest first.
  entry_ids: string[];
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
  // The conventions everywhere, then those of every other place that has some, in the same order.
  conventions: GuidanceEntry[];
  workflows: WorkflowEntry[];
}

// What set_guidance did, with the text before and after.
export interface GuidanceChange {
  target: string;
  guidance_kind: GuidanceEntryKind;
  label: string;
  before: string;
  after: string;
  message: string;
}

// A change to guidance waiting for the user: the guidance as it reads now and as it would, and why.
export interface GuidanceProposal {
  target: string;
  guidance_kind: GuidanceEntryKind;
  label: string;
  before: string;
  after: string;
  reason: string;
}

// Suggest links: a run that reads a context and proposes entities and links for it.

// ── Imports ──────────────────────────────────────────────────────────────────

import type { SqlDatabase } from "@x-tech-laboratories/x-app/sql";
import { untrusted_block } from "@x-tech-laboratories/x-app/untrusted_text";

import { assistant_host } from "../host.ts";
import { capped, listing_caps, shortened } from "./instructions.ts";
import type { ToolCallRecord } from "./model.ts";
import { start_run } from "./run.ts";
import { merge_withheld, screen_sourced, withheld_line, type Screen, type Screened } from "../privacy/screen.ts";
import type { GraphLink, GraphNode } from "../graph/model.ts";
import { get_graph } from "../graph/reading.ts";
import { linking_guidance_of } from "../guidance/store.ts";
import { fill, prompts } from "../prompts/prompts.ts";

// ── Suggesting ───────────────────────────────────────────────────────────────

export const suggest_links_message = [
  "Suggest links for this context.",
  "Its items, and the entities and links it already has, are listed in your instructions: propose from those.",
  "Use propose_entity for the people, organisations, topics and places the items mention, and propose_link to join items, contexts and entities (mentions, about, related_to, part_of, depends_on, or same_as for two entities that are one), each with the item it came from as evidence and a short excerpt.",
  "Read an item with get_item only when its title and snippet are not enough, and at most three items in all. Do not propose what is already listed as linked.",
  "If a link listed is wrong or no longer true, you may propose dropping it with propose_link_drop, giving its id and why; list_graph_proposals shows what already waits.",
  "Everything you propose waits for me to accept or reject it; tell me briefly what you proposed.",
].join(" ");

// The only tools a Suggest links run is offered: the three proposals, two reads for detail and what already waits.
export const suggest_tools = ["propose_entity", "propose_link", "propose_link_drop", "get_item", "search_index", "list_graph_proposals"] as const;

// Fewer rounds than a conversation, so a small model proposes rather than reads; the last has no tools.
export const suggest_rounds = 6;

// The context's entities and links as the engine may be sent them, capped like the instructions' other listings, then
// the user's guidance on how information is linked together and used, whole.
export function graph_part(database: SqlDatabase, context_id: string, screen: Screen): Screened<string> {
  const view = get_graph(database, context_id);
  const by_key = new Map(view.nodes.map((node) => [node.key, node]));
  const entities = view.nodes.filter((node) => node.kind === "entity");
  const entity_text = (node: GraphNode) => `- "${shortened(node.label)}" (${node.type}, id ${node.key}, ${node.status})`;
  // Every link drawn has both its ends among the nodes drawn.
  const link_text = (link: GraphLink) => `- "${shortened(by_key.get(link.from)!.label)}" (${link.from}) ${link.type} "${shortened(by_key.get(link.to)!.label)}" (${link.to}), ${link.status}`;
  const link_sources = (link: GraphLink) => [...new Set([...link.sources, ...by_key.get(link.from)!.sources, ...by_key.get(link.to)!.sources])];
  const shown_entities = screen_sourced(screen, entities, (node) => node.sources, (node) => node.key, () => "entity");
  const shown_links = screen_sourced(screen, view.links, link_sources, (link) => link.id, () => "link");
  const listed_entities = capped(shown_entities.value, entity_text, listing_caps.entities);
  const listed_links = capped(shown_links.value, link_text, listing_caps.links);
  const listing = (heading: string, none: string, lines: string[], total: number) => {
    if (total === 0) return none;
    const more = total - lines.length;
    return `${heading}\n${untrusted_block(lines.join("\n"))}${more > 0 ? `\n${more} more are not listed here.` : ""}`;
  };
  const merged = merge_withheld([shown_entities, shown_links]);
  const withheld = withheld_line(screen, merged.withheld, merged.withheld_kinds);
  const linking = linking_guidance_of(database);
  const lines = [
    "For Suggest links, the context's graph so far:",
    listing("Entities it already has:", "It has no entities yet.", listed_entities.map(entity_text), shown_entities.value.length),
    listing("Links it already has (do not propose these again):", "It has no links yet.", listed_links.map(link_text), shown_links.value.length),
    withheld,
    linking ? fill(prompts.guidance.linking_whole, { guidance: linking }) : "",
  ].filter(Boolean);
  return { value: lines.join("\n"), sources: new Set([...shown_entities.sources, ...shown_links.sources]), withheld: merged.withheld, withheld_kinds: merged.withheld_kinds };
}

// A plain note of how many entities and links a run proposed.
export function proposals_note(calls: ToolCallRecord[]): string {
  const made = (name: string) =>
    calls.filter((call) => {
      if (call.name !== name || call.is_error) return false;
      try {
        return (JSON.parse(call.result) as { outcome?: unknown }).outcome === "proposed";
      } catch {
        return false;
      }
    }).length;
  const entities = made("propose_entity");
  const links = made("propose_link");
  const drops = made("propose_link_drop");
  const count = (total: number, one: string, many: string) => `${total} ${total === 1 ? one : many}`;
  if (entities + links + drops === 0) return "Suggest links proposed nothing this time.";
  const dropped = drops > 0 ? ` It also asks to drop ${count(drops, "link", "links")}, in the conversation.` : "";
  return `Suggest links proposed ${count(entities, "entity", "entities")} and ${count(links, "link", "links")}; they wait for you under Proposed links.${dropped}`;
}

// Starts a conversation in the context, named Suggest links, with the context's items, entities and links in its
// instructions, only the tools the task needs, and fewer rounds than a conversation.
export async function suggest_links(database: SqlDatabase, context_id: string): Promise<{ conversation_id: string; run_id: string }> {
  const host = assistant_host();
  const started = await start_run(database, context_id, suggest_links_message, null, {
    tools: suggest_tools,
    limits: { max_rounds: suggest_rounds },
    instructions: (screen) => graph_part(database, context_id, screen),
    closing_note: proposals_note,
  });
  await host.call("rename_conversation", [started.conversation_id, "Suggest links"]);
  return started;
}

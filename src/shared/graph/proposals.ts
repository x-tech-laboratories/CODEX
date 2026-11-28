// What an engine or a program proposes to the graph, with the evidence it read, and the user's decisions on it.

// ── Imports ──────────────────────────────────────────────────────────────────

import { eq } from "@x-tech-laboratories/x-app/drizzle";
import type { SqlDatabase } from "@x-tech-laboratories/x-app/sql";

import { current_caller } from "../caller.ts";
import { drizzle_of, new_id } from "../feature.ts";
import { may_send, open_screen } from "../privacy/screen.ts";
import { add_proposal, list_proposals_of } from "../policy/proposals.ts";
import { parse_sources } from "../privacy/sources.ts";
import type { Proposal } from "../policy/model.ts";
import { node_key, parse_node_key, type DecisionCount, type DecisionReport, type EntityKind, type EvidenceInput, type LinkType, type MadeBy } from "./model.ts";
import { entity_row, from_key, is_open, link_row, links_touching, now, read_nodes, to_key, type LinkRow } from "./records.ts";
import { graph_decisions, graph_entities, graph_links } from "./schema.ts";
import { checked_type, clip_excerpt, insert_link, record_decision, resolve_evidence, same_links, set_entity_status, set_link_status } from "./writing.ts";
import { entities_named } from "./store.ts";
import { accept_end_entities, checked_ends, checked_kind, checked_name, checked_names } from "./checks.ts";

// ── Decisions ────────────────────────────────────────────────────────────────

export function decide(database: SqlDatabase, ids: string[], decision: "accepted" | "rejected"): DecisionReport {
  const report: DecisionReport = { accepted: 0, rejected: 0, skipped: [] };
  const list = Array.isArray(ids) ? ids.map(String) : [];
  if (list.length === 0) throw new Error("Pick at least one proposal.");
  for (const id of list) {
    const link = drizzle_of(database).select().from(graph_links).where(eq(graph_links.id, id)).get();
    const entity = link ? undefined : drizzle_of(database).select().from(graph_entities).where(eq(graph_entities.id, id)).get();
    if (link?.status === "proposed") {
      set_link_status(database, id, decision);
      record_decision(database, "link", link, decision);
      if (decision === "accepted") accept_end_entities(database, [from_key(link), to_key(link)]);
    } else if (entity?.status === "proposed") {
      set_entity_status(database, id, decision);
      record_decision(database, "entity", entity, decision);
      // A rejected entity takes the links proposed to it along.
      if (decision === "rejected") {
        for (const row of links_touching(database, [node_key("entity", id)]).filter((each) => each.status === "proposed")) {
          set_link_status(database, row.id, "rejected");
          record_decision(database, "link", row, "rejected");
          report.rejected += 1;
        }
      }
    } else {
      report.skipped.push(id);
      continue;
    }
    report[decision] += 1;
  }
  return report;
}

export function list_graph_decision_counts(database: SqlDatabase): DecisionCount[] {
  const counts = new Map<string, DecisionCount>();
  for (const row of drizzle_of(database).select().from(graph_decisions).all()) {
    const key = JSON.stringify([row.made_by, row.rule, row.engine, row.model]);
    const count = counts.get(key) ?? { made_by: row.made_by as MadeBy, rule: row.rule, engine: row.engine, model: row.model, accepted: 0, rejected: 0 };
    if (row.decision === "accepted") count.accepted += 1;
    else if (row.decision === "rejected") count.rejected += 1;
    counts.set(key, count);
  }
  return [...counts.values()].sort((first, second) => first.made_by.localeCompare(second.made_by) || first.engine.localeCompare(second.engine) || first.model.localeCompare(second.model) || first.rule.localeCompare(second.rule));
}

// ── Proposals by an engine ───────────────────────────────────────────────────

// Who proposes: the engine and model answering, and the sources its run had read, which the proposal carries.
export interface ProposalMaker {
  engine: string;
  model: string;
  sources: string[];
}

export interface ProposalOutcome {
  // "proposed", "exists" for one already there, or "refused" for one the user rejected before.
  outcome: "proposed" | "exists" | "refused";
  id: string;
  message: string;
}

// The evidence's reference and sources, with its excerpt only when every source it carries may reach a hosted engine,
// the mark under which the user lets that source's words leave this computer.
async function weighed_evidence(database: SqlDatabase, evidence: EvidenceInput | null | undefined): Promise<{ ref: string; excerpt: string; sources: string[] }> {
  const { ref, sources } = resolve_evidence(database, evidence);
  const excerpt = clip_excerpt(evidence?.excerpt);
  if (!ref || !excerpt) return { ref, excerpt: ref ? excerpt : "", sources };
  const screen = await open_screen(database, true);
  return { ref, excerpt: sources.every((source) => may_send(screen, source)) ? excerpt : "", sources };
}

function maker_of(maker: ProposalMaker | undefined): ProposalMaker {
  return { engine: String(maker?.engine ?? ""), model: String(maker?.model ?? ""), sources: Array.isArray(maker?.sources) ? maker.sources.map(String) : [] };
}

// An engine proposes with a maker; a program through a token or MCP proposes as a program.
function made_by_of(maker: ProposalMaker | undefined): MadeBy {
  return maker === undefined && current_caller() === "program" ? "program" : "engine";
}

export async function propose_entity(database: SqlDatabase, kind: EntityKind, name: string, alt_names: string[] = [], evidence: EvidenceInput | null = null, maker?: ProposalMaker): Promise<ProposalOutcome> {
  // Read before the first wait, while the call's caller is still known.
  const made_by = made_by_of(maker);
  const checked = checked_kind(kind);
  const trimmed = checked_name(name);
  const names = checked_names(alt_names, trimmed);
  const known = entities_named(database, checked, [trimmed, ...names]);
  const kept = known.find((row) => row.status === "accepted") ?? known.find((row) => row.status === "proposed");
  if (kept) return { outcome: "exists", id: kept.id, message: `The ${checked} ${kept.name} is already known (${kept.status}); use its id ${kept.id}.` };
  const rejected = known.find((row) => row.status === "rejected");
  if (rejected) return { outcome: "refused", id: rejected.id, message: `The user rejected the ${checked} ${rejected.name} before, so it is not proposed again.` };
  const weighed = await weighed_evidence(database, evidence);
  const by = maker_of(maker);
  const id = new_id();
  drizzle_of(database)
    .insert(graph_entities)
    .values({
      id,
      kind: checked,
      name: trimmed,
      alt_names: JSON.stringify(names),
      status: "proposed",
      made_by,
      engine: by.engine,
      model: by.model,
      evidence_ref: weighed.ref,
      evidence_excerpt: weighed.excerpt,
      sources: JSON.stringify([...new Set([...by.sources, ...weighed.sources])].sort()),
      created_at: now(),
    })
    .run();
  return { outcome: "proposed", id, message: `Proposed the ${checked} ${trimmed} as entity ${id}; it waits for the user.` };
}

export async function propose_link(database: SqlDatabase, from: string, to: string, type: LinkType, label = "", evidence: EvidenceInput | null = null, maker?: ProposalMaker): Promise<ProposalOutcome> {
  const made_by = made_by_of(maker);
  const checked = checked_type(type);
  const ends = checked_ends(database, from, to, checked);
  for (const key of [ends.from, ends.to]) {
    const parsed = parse_node_key(key)!;
    if (parsed.kind === "entity" && entity_row(database, parsed.id).status === "rejected") return { outcome: "refused", id: "", message: "The user rejected that entity, so nothing is linked to it." };
  }
  const earlier = same_links(database, ends.from, ends.to, checked);
  const rejected = earlier.find((row) => row.status === "rejected");
  if (rejected) return { outcome: "refused", id: rejected.id, message: "The user rejected this link before, so it is not proposed again." };
  const open = earlier.find((row) => is_open(row));
  if (open) return { outcome: "exists", id: open.id, message: `That link is already there (${open.status}).` };
  const weighed = await weighed_evidence(database, evidence);
  const by = maker_of(maker);
  const id = insert_link(database, {
    ...ends,
    type: checked,
    label,
    status: "proposed",
    made_by,
    engine: by.engine,
    model: by.model,
    evidence_ref: weighed.ref,
    evidence_excerpt: weighed.excerpt,
    sources: [...by.sources, ...weighed.sources],
  });
  return { outcome: "proposed", id, message: `Proposed the link as ${id}; it waits for the user.` };
}

// Who proposes a drop: an engine's maker, with the conversation the proposal is kept in and the run it came from.
export interface DropMaker extends ProposalMaker {
  conversation_id: string;
  run_id?: string;
}

// The waiting proposal to drop this link, or one the user rejected, whoever asked: closing it or rejecting it.
function drop_asked(database: SqlDatabase, id: string): Proposal | undefined {
  const of_link = list_proposals_of(database, null).filter(
    (proposal) => (proposal.method === "close_graph_link" && proposal.arguments.id === id) || (proposal.method === "reject_graph_proposals" && Array.isArray(proposal.arguments.ids) && proposal.arguments.ids.length === 1 && proposal.arguments.ids[0] === id),
  );
  return of_link.find((proposal) => proposal.status === "waiting") ?? of_link.find((proposal) => proposal.status === "rejected");
}

function link_words_of(database: SqlDatabase, row: LinkRow): { words: string; sources: string[] } {
  const ends = read_nodes(database, [from_key(row), to_key(row)]);
  const [from, to] = [ends.get(from_key(row)), ends.get(to_key(row))];
  const words = `${from?.label ?? from_key(row)} ${row.type.replace("_", " ")}${row.label ? ` (${row.label})` : ""} ${to?.label ?? to_key(row)}`;
  return { words, sources: [...(from?.sources ?? []), ...(to?.sources ?? [])] };
}

// An engine asks for a link to go, with why: an accepted link is proposed to be closed, kept as what was once so; one
// still proposed is proposed to be rejected, so it is never proposed again. Either waits for the user, whatever the
// level, in the run's conversation.
export async function propose_link_drop(database: SqlDatabase, id: string, reason: string, evidence: EvidenceInput | null = null, maker?: DropMaker): Promise<ProposalOutcome> {
  const conversation_id = String(maker?.conversation_id ?? "");
  if (!conversation_id) throw new Error("A drop is proposed from a conversation with the assistant; a program closes or removes the link itself with close_graph_link or remove_graph_link.");
  const why = clip_excerpt(reason);
  if (!why) throw new Error("Say why the link should go.");
  const row = link_row(database, String(id ?? ""));
  if (row.status === "rejected") throw new Error("That link was already rejected, so there is nothing to drop.");
  if (!is_open(row)) throw new Error("That link is already closed.");
  const asked = drop_asked(database, row.id);
  if (asked?.status === "waiting") return { outcome: "exists", id: asked.id, message: `A proposal to drop that link already waits for the user: ${asked.id}.` };
  if (asked) return { outcome: "refused", id: asked.id, message: "The user said no to dropping that link before, so it is not proposed again." };
  const weighed = await weighed_evidence(database, evidence);
  const by = maker_of(maker);
  const { words, sources } = link_words_of(database, row);
  const quoted = weighed.excerpt ? ` From: “${weighed.excerpt}”` : "";
  const accepted = row.status === "accepted";
  const summary = accepted ? `Close the link “${words}”, keeping it as what was once so: ${why}${quoted}` : `Reject the proposed link “${words}”, so it is never proposed again: ${why}${quoted}`;
  const proposal = add_proposal(database, {
    conversation_id,
    method: accepted ? "close_graph_link" : "reject_graph_proposals",
    arguments: accepted ? { id: row.id } : { ids: [row.id] },
    summary,
    reason: "drop",
    sources: [...new Set([...by.sources, ...weighed.sources, ...sources, ...parse_sources(row.sources)])].sort(),
    evidence: { asked_by: "", run_id: String(maker?.run_id ?? ""), reads: [], seen: [...new Set(by.sources)].sort(), proposed_by: { engine: by.engine, model: by.model } },
  });
  return { outcome: "proposed", id: proposal.id, message: `Proposed dropping the link as proposal ${proposal.id}; it waits for the user.` };
}

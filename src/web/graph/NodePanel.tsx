// What a selected entry is and what it is linked to, in the workspace: its type, title and body, its links with who
// made each and its evidence, accept or reject those proposed, close or remove them, link it to another entry picked
// through search, the items it references, each opening in its app with what the reference and restatement checks
// found, for an entity rename it, remove it, join it with another or undo a join, and for a memory change, retire or
// remove it and add or remove its references.

// ── Imports ──────────────────────────────────────────────────────────────────

import { useEffect, useState } from "react";
import { Badge } from "@x-tech-laboratories/x-app/web/react/badges";
import { Dialog, confirm_dialog, open_dialog } from "@x-tech-laboratories/x-app/web/react/dialog";
import { SearchBox, Select } from "@x-tech-laboratories/x-app/web/react/controls";
import { FormRow, Section } from "@x-tech-laboratories/x-app/web/react/layout";
import { Markdown } from "@x-tech-laboratories/x-app/web/react/markdown";
import { Loaded } from "@x-tech-laboratories/x-app/web/react/states";

import { blueprint_collector, blueprint_route } from "../../shared/blueprints/model.ts";
import { conversation_collector, conversation_route } from "../../shared/conversations/model.ts";
import { entry_link_types, longest_entry_body, memory_type, type EntryLinkType } from "../../shared/entries/model.ts";
import { entity_type, type GraphLink, type GraphNode, type NodeLink, type NodeReference } from "../../shared/graph/model.ts";
import type { SearchHit } from "../../shared/search/model.ts";
import { attempt, calls, succeeds, use_data } from "../api.ts";
import { maker_text, type_name, type_text } from "./look.ts";

// ── Opening ──────────────────────────────────────────────────────────────────

// Where a node opens: a context its page; any other entry is shown beside the drawing.
export function opens_page(node: Pick<GraphNode, "type">): boolean {
  return node.type === "context";
}

export function open_node(node: Pick<GraphNode, "id" | "type">): void {
  if (node.type === "context") window.location.hash = `/context/${node.id}`;
}

// An item an entry references, opening where the item opens anywhere else: a conversation in the pane, a blueprint
// on its page, any other item in its own app; one CODEX keeps no pointer to is named by its id.
function ReferenceLink({ reference }: { reference: NodeReference }) {
  const title = reference.title || reference.item_id;
  if (reference.collector === conversation_collector) return <a href={conversation_route(reference.source_id)}>{title}</a>;
  if (reference.collector === blueprint_collector) return <a href={blueprint_route(reference.source_id)}>{title}</a>;
  return reference.uri ? (
    <a href={reference.uri} target="_blank" rel="noreferrer">
      {title}
    </a>
  ) : (
    <span>{title}</span>
  );
}

// What the reference and restatement checks last found of a reference: its item gone, never checked since CODEX keeps no
// pointer to it, or repeated in the entry's body.
function ReferenceFlags({ reference }: { reference: NodeReference }) {
  return (
    <>
      {reference.found === false && <Badge tone="bad">Missing</Badge>}
      {reference.found === null && <Badge>Not checked</Badge>}
      {reference.restates && <Badge tone="warn">Restates</Badge>}
    </>
  );
}

function References({ entry_id, references, editable }: { entry_id: string; references: NodeReference[]; editable: boolean }) {
  return (
    <Section title={`Items it references · ${references.length}`}>
      {references.length === 0 ? (
        <p className="muted">It references no item.</p>
      ) : (
        <ul className="item-list" aria-label="Items it references">
          {references.map((reference) => (
            <li key={reference.id} className="item-row">
              <div className="item-text">
                <div className="item-title">
                  <ReferenceLink reference={reference} />
                  <ReferenceFlags reference={reference} />
                </div>
                {reference.note && <span className="muted small">{reference.note}</span>}
                {reference.restates && <span className="muted small">The body repeats {reference.restates}; trim it, since the item's app holds that.</span>}
              </div>
              {editable && (
                <span className="row-actions">
                  <button type="button" className="small" onClick={() => void succeeds(() => calls().remove_entry_reference(reference.id), "Reference removed.")}>
                    Remove
                  </button>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {editable && <AddReference entry_id={entry_id} />}
    </Section>
  );
}

// References an item by its id, typed or found through the search index, with a few words on what it is to the entry.
function AddReference({ entry_id }: { entry_id: string }) {
  const [item_id, set_item_id] = useState("");
  const [note, set_note] = useState("");
  const [query, set_query] = useState("");
  const [hits, set_hits] = useState<SearchHit[]>([]);
  useEffect(() => {
    if (!query.trim()) return set_hits([]);
    const timer = setTimeout(() => void attempt(() => calls().search_index(query, null, 20)).then((found) => set_hits((found ?? []).filter((hit) => hit.kind === "item").slice(0, 8))), search_pause_ms);
    return () => clearTimeout(timer);
  }, [query]);
  return (
    <form
      className="graph-picker"
      aria-label="Reference an item"
      onSubmit={(event) => {
        event.preventDefault();
        void succeeds(() => calls().add_entry_reference(entry_id, item_id.trim(), note), "Referenced.").then((done) => {
          if (!done) return;
          set_item_id("");
          set_note("");
          set_query("");
        });
      }}
    >
      <SearchBox label="Find an item to reference" value={query} on_input={set_query} />
      {hits.length > 0 && (
        <ul className="found-list">
          {hits.map((hit) => (
            <li key={hit.id} className="found-row">
              <button type="button" className="link" onClick={() => (set_item_id(hit.id), set_query(""))}>
                {hit.title}
              </button>
              <span className="muted small">{hit.id}</span>
            </li>
          ))}
        </ul>
      )}
      <FormRow label="Item id, such as x-tasks:<id>" id="reference-item">
        <input id="reference-item" value={item_id} onChange={(event) => set_item_id(event.target.value)} />
      </FormRow>
      <FormRow label="What it is to this entry (optional)" id="reference-note">
        <input id="reference-note" value={note} onChange={(event) => set_note(event.target.value)} />
      </FormRow>
      <div className="toolbar">
        <button type="submit" disabled={!item_id.trim()}>
          Add reference
        </button>
      </div>
    </form>
  );
}

// ── Memories ─────────────────────────────────────────────────────────────────

// Opens the dialog that adds a memory, or changes one's title and body.
export function edit_memory(entry: { id: string; title: string; body: string } | null, on_added?: (id: string) => void): void {
  open_dialog((close) => <MemoryDialog entry={entry} on_close={close} on_added={on_added} />);
}

function MemoryDialog({ entry, on_close, on_added }: { entry: { id: string; title: string; body: string } | null; on_close: () => void; on_added?: ((id: string) => void) | undefined }) {
  const [title, set_title] = useState(entry?.title ?? "");
  const [body, set_body] = useState(entry?.body ?? "");
  return (
    <Dialog
      title={entry ? "Change memory" : "Add memory"}
      subtitle={`What a group of items is for, where each is found and how they relate, in at most ${longest_entry_body.toLocaleString("en")} characters; never what an item says, whether a task is done or a date its app holds.`}
      on_close={on_close}
      form={{
        submit_label: entry ? "Save" : "Add",
        on_submit: (event) => {
          event.preventDefault();
          if (entry) void succeeds(() => calls().change_entry(entry.id, { title, body })).then((done) => done && on_close());
          else
            void attempt(() => calls().add_entry(memory_type, title, body)).then((id) => {
              if (!id) return;
              on_close();
              on_added?.(id);
            });
        },
      }}
      buttons={<button type="button" onClick={on_close}>Cancel</button>}
    >
      <FormRow label="Title" id="memory-title">
        <input id="memory-title" value={title} autoFocus onChange={(event) => set_title(event.target.value)} />
      </FormRow>
      <FormRow label="Body, in Markdown" id="memory-body">
        <textarea id="memory-body" rows={8} maxLength={longest_entry_body} value={body} onChange={(event) => set_body(event.target.value)} />
      </FormRow>
    </Dialog>
  );
}

// Change, retire or bring back, and remove a memory.
function MemoryActions({ node, on_removed }: { node: GraphNode; on_removed: () => void }) {
  const found = use_data((api) => api.get_entry(node.id), [node.id]);
  const retired = Boolean(found.data?.entry.retired_at);
  return (
    <div className="toolbar">
      <button type="button" onClick={() => edit_memory({ id: node.id, title: node.label, body: node.body })}>
        Change…
      </button>
      {retired ? (
        <button type="button" onClick={() => void succeeds(() => calls().restore_entry(node.id), "Back in use.")}>
          Bring back
        </button>
      ) : (
        <button type="button" title="Keep it, but no longer recall or list it" onClick={() => void succeeds(() => calls().retire_entry(node.id), "Retired.")}>
          Retire
        </button>
      )}
      <button
        type="button"
        className="danger"
        onClick={() =>
          confirm_dialog({
            title: `Remove ${node.label}?`,
            message: "It goes with every link and reference it has; History can bring it back with them.",
            confirm_label: "Remove",
            danger: true,
            run: async () => {
              if (await succeeds(() => calls().remove_entry(node.id), "Removed.")) on_removed();
            },
          })
        }
      >
        Remove
      </button>
      {retired && <Badge>Retired</Badge>}
    </div>
  );
}

// ── Picking an entry ─────────────────────────────────────────────────────────

const search_pause_ms = 250;

// An entry a hit names, a context among them, by its id; nothing for an item or a message.
function id_of_hit(hit: SearchHit): string | null {
  return hit.kind === "entry" || hit.kind === "context" ? hit.id : null;
}

function hit_type(hit: SearchHit): string {
  return hit.kind === "context" ? "Context" : type_name({ type: hit.item_kind, kind: "" });
}

// Finds an entry through the search index: any entry, or entities alone.
export function NodePicker({ label, only_entities = false, exclude = [], on_pick }: { label: string; only_entities?: boolean; exclude?: string[]; on_pick: (id: string, title: string) => void }) {
  const [query, set_query] = useState("");
  const [hits, set_hits] = useState<SearchHit[]>([]);
  useEffect(() => {
    if (!query.trim()) return set_hits([]);
    const timer = setTimeout(() => void attempt(() => calls().search_index(query, null, 20)).then((found) => set_hits(found ?? [])), search_pause_ms);
    return () => clearTimeout(timer);
  }, [query]);
  const shown = hits.filter((hit) => id_of_hit(hit) !== null && (!only_entities || (hit.kind === "entry" && hit.item_kind === entity_type)) && !exclude.includes(id_of_hit(hit)!)).slice(0, 8);
  return (
    <div className="graph-picker">
      <SearchBox label={label} value={query} on_input={set_query} />
      {shown.length > 0 && (
        <ul className="found-list">
          {shown.map((hit) => (
            <li key={id_of_hit(hit)} className="found-row">
              <button type="button" className="link" onClick={() => on_pick(id_of_hit(hit)!, hit.title)}>
                {hit.title}
              </button>
              <span className="muted small">{hit_type(hit)}</span>
            </li>
          ))}
        </ul>
      )}
      {query.trim() !== "" && shown.length === 0 && <p className="muted small">Nothing found yet.</p>}
    </div>
  );
}

// ── Links ────────────────────────────────────────────────────────────────────

export function status_badge(link: Pick<GraphLink, "status" | "valid_until">) {
  if (link.status === "proposed") return <Badge tone="warn">Proposed</Badge>;
  if (link.status === "rejected") return <Badge tone="bad">Rejected</Badge>;
  return link.valid_until && link.valid_until <= new Date().toISOString() ? <Badge>Closed</Badge> : null;
}

// Accept or reject proposed entries and links, from wherever they show.
export function decide(ids: string[], decision: "accept" | "reject"): Promise<boolean> {
  return succeeds(() => (decision === "accept" ? calls().accept_entry_proposals(ids) : calls().reject_entry_proposals(ids)), decision === "accept" ? "Accepted." : "Rejected; it will not be proposed again.");
}

// What a link can be made to do: accept or reject it while proposed, close it while open, remove it.
export function LinkButtons({ link }: { link: GraphLink }) {
  const is_open = !link.valid_until || link.valid_until > new Date().toISOString();
  return (
    <span className="row-actions">
      {link.status === "proposed" && (
        <>
          <button type="button" className="small" onClick={() => void decide([link.id], "accept")}>Accept</button>
          <button type="button" className="small" onClick={() => void decide([link.id], "reject")}>Reject</button>
        </>
      )}
      {link.status === "accepted" && is_open && (
        <button type="button" className="small" title="It stopped being true; keep it as what was" onClick={() => void succeeds(() => calls().unlink_entries(link.id), "Closed.")}>
          Close
        </button>
      )}
      {link.status !== "rejected" && (
        <button
          type="button"
          className="small"
          onClick={() =>
            confirm_dialog({
              title: "Remove this link?",
              message: link.made_by === "user" ? "It goes; you can bring it back from History." : "It is kept as rejected, so it is never made or proposed again.",
              confirm_label: "Remove",
              danger: true,
              run: async () => void (await succeeds(() => calls().remove_entry_link(link.id), "Removed.")),
            })
          }
        >
          Remove
        </button>
      )}
    </span>
  );
}

// What evidence is called: its item's title or who wrote its message when the read named it, else what it is.
function evidence_name(evidence: { ref: string; label?: string }): string {
  if (evidence.label) return evidence.label;
  if (evidence.label === "") return "something no longer kept";
  return evidence.ref.startsWith("message:") ? "a message" : "an item";
}

// Who made an entry or link and where it came from.
export function LinkFacts({ link }: { link: Pick<GraphLink, "made_by" | "rule" | "engine" | "model"> & { evidence: { ref: string; excerpt: string; label?: string } } }) {
  return (
    <span className="muted small">
      By {maker_text(link)}
      {link.evidence.ref && <>; from {evidence_name(link.evidence)}</>}
      {link.evidence.excerpt && <>: “{link.evidence.excerpt}”</>}
    </span>
  );
}

function LinkRow({ link, on_pick }: { link: NodeLink; on_pick: (id: string) => void }) {
  const arrow = link.direction === "out" ? "→" : link.direction === "in" ? "←" : "↔";
  return (
    <li className="item-row">
      <div className="item-text">
        <div className="item-title">
          <span className="muted">
            {arrow} {link.label || type_text(link.type)}
          </span>
          <button type="button" className="link" onClick={() => on_pick(link.other.id)}>
            {link.other.label}
          </button>
          {status_badge(link)}
        </div>
        <LinkFacts link={link} />
      </div>
      <LinkButtons link={link} />
    </li>
  );
}

// ── Adding a link ────────────────────────────────────────────────────────────

function AddLink({ node }: { node: GraphNode }) {
  const [type, set_type] = useState<EntryLinkType>("related_to");
  const [label, set_label] = useState("");
  return (
    <Section title="Link to another entry">
      <div className="toolbar">
        <Select<EntryLinkType> label="Type" options={entry_link_types.filter((each) => each !== "same_as").map((each) => [each, type_text(each)])} value={type} on_change={set_type} />
        <FormRow label="Label (optional)" id="graph-link-label">
          <input id="graph-link-label" value={label} onChange={(event) => set_label(event.target.value)} />
        </FormRow>
      </div>
      <NodePicker label="Find what to link to" exclude={[node.id]} on_pick={(id, title) => void succeeds(() => calls().link_entries(node.id, id, type, label), `Linked to ${title}.`).then((done) => done && set_label(""))} />
    </Section>
  );
}

// ── Entities ─────────────────────────────────────────────────────────────────

function rename_entity(node: GraphNode): void {
  open_dialog((close) => <RenameDialog node={node} on_close={close} />);
}

function RenameDialog({ node, on_close }: { node: GraphNode; on_close: () => void }) {
  const [name, set_name] = useState(node.label);
  const [alt, set_alt] = useState(node.own_other_names.join(", "));
  return (
    <Dialog
      title="Rename"
      subtitle={type_name(node)}
      on_close={on_close}
      form={{
        submit_label: "Save",
        on_submit: (event) => {
          event.preventDefault();
          const other_names = alt.split(",").map((each) => each.trim()).filter(Boolean);
          void succeeds(() => calls().change_entry(node.id, { title: name, attributes: { other_names } })).then((done) => done && on_close());
        },
      }}
      buttons={<button type="button" onClick={on_close}>Cancel</button>}
    >
      <FormRow label="Name" id="entity-name">
        <input id="entity-name" value={name} autoFocus onChange={(event) => set_name(event.target.value)} />
      </FormRow>
      <FormRow label="Other names, with commas between" id="entity-alt">
        <input id="entity-alt" value={alt} onChange={(event) => set_alt(event.target.value)} />
      </FormRow>
    </Dialog>
  );
}

function EntityActions({ node, on_removed }: { node: GraphNode; on_removed: () => void }) {
  const [joining, set_joining] = useState(false);
  return (
    <>
      <div className="toolbar">
        <button type="button" onClick={() => rename_entity(node)}>Rename…</button>
        <button type="button" aria-pressed={joining} onClick={() => set_joining(!joining)}>Join with…</button>
        <button
          type="button"
          className="danger"
          onClick={() =>
            confirm_dialog({
              title: `Remove ${node.label}?`,
              message: "It goes with every link and reference it has; History can bring it back with them.",
              confirm_label: "Remove",
              danger: true,
              run: async () => {
                if (await succeeds(() => calls().remove_entry(node.id), "Removed.")) on_removed();
              },
            })
          }
        >
          Remove
        </button>
      </div>
      {joining && (
        <NodePicker
          label="Find the entity it is the same as"
          only_entities
          exclude={[node.id, ...node.joined.map((each) => each.id)]}
          on_pick={(id, title) => void succeeds(() => calls().join_entities(node.id, id), `Joined with ${title}.`).then((done) => done && set_joining(false))}
        />
      )}
      {node.joined.length > 0 && (
        <Section title="Joined as one">
          <ul className="item-list">
            {node.joined.map((each) => (
              <li key={each.id} className="item-row">
                <span className="item-text">{each.name}</span>
                <span className="row-actions">
                  <button type="button" className="small" onClick={() => void succeeds(() => calls().remove_entry_link(each.link_id), `${each.name} is on its own again.`)}>
                    Undo join
                  </button>
                </span>
              </li>
            ))}
          </ul>
        </Section>
      )}
    </>
  );
}

// ── Panel ────────────────────────────────────────────────────────────────────

export function NodePanel({ node_id, on_pick, on_close }: { node_id: string; on_pick: (id: string) => void; on_close: () => void }) {
  const found = use_data((api) => api.get_node_links(node_id), [node_id]);
  return (
    <Loaded resource={found}>
      {({ node, links, references }) => (
        <section className="graph-detail" aria-label={`About ${node.label}`}>
          <div className="item-title">
            <h3>{node.label}</h3>
            {node.status === "proposed" && <Badge tone="warn">Proposed</Badge>}
            {node.status === "rejected" && <Badge tone="bad">Rejected</Badge>}
          </div>
          <p className="muted small">
            {type_name(node)}
            {node.other_names.length > 0 && <>, also {node.other_names.join(", ")}</>}
          </p>
          {node.body && <Markdown text={node.body} />}
          <div className="toolbar">
            {opens_page(node) && <button type="button" onClick={() => open_node(node)}>Open the context</button>}
            {node.status === "proposed" && (
              <>
                <button type="button" onClick={() => void decide([node.id], "accept")}>Accept</button>
                <button type="button" onClick={() => void decide([node.id], "reject")}>Reject</button>
              </>
            )}
            <button type="button" onClick={on_close}>Close</button>
          </div>
          {node.type === entity_type && <EntityActions node={node} on_removed={on_close} />}
          {node.type === memory_type && <MemoryActions node={node} on_removed={on_close} />}
          <Section title={`Links · ${links.length}`}>
            {links.length === 0 ? (
              <p className="muted">Not linked to anything yet.</p>
            ) : (
              <ul className="item-list">
                {links.map((link) => (
                  <LinkRow key={link.id} link={link} on_pick={on_pick} />
                ))}
              </ul>
            )}
          </Section>
          <References entry_id={node.id} references={references} editable={node.type === memory_type} />
          <AddLink node={node} />
        </section>
      )}
    </Loaded>
  );
}

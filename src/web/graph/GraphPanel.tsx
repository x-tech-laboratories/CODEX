// The graph in the workspace: a context's, or every entry, drawn with its filters, what the selected entry or link is
// beside it, and the proposed entries and links waiting, accepted or rejected one by one or a selection at once.

// ── Imports ──────────────────────────────────────────────────────────────────

import { useMemo, useRef, useState, type ReactNode } from "react";
import { Dialog, confirm_dialog, open_dialog } from "@x-tech-laboratories/x-app/web/react/dialog";
import { Segmented, Select, Switch } from "@x-tech-laboratories/x-app/web/react/controls";
import { GraphView as GraphDrawing } from "@x-tech-laboratories/x-app/web/react/graph";
import { FormRow, Section, SelectionBar } from "@x-tech-laboratories/x-app/web/react/layout";
import { Loaded } from "@x-tech-laboratories/x-app/web/react/states";

import { global_context_id } from "../../shared/contexts/model.ts";
import { entry_link_types, type EntryLinkType, type EntryProposals, type EntryStatus } from "../../shared/entries/model.ts";
import { entity_kinds, entity_type, type EntityKind, type GraphFilter, type GraphLink, type GraphNode, type GraphView as GraphViewData } from "../../shared/graph/model.ts";
import { calls, succeeds, use_data } from "../api.ts";
import { drawn, type_name, type_text } from "./look.ts";
import { decide, LinkButtons, LinkFacts, NodePanel, open_node, opens_page, status_badge } from "./NodePanel.tsx";

// ── Filters ──────────────────────────────────────────────────────────────────

type StatusChoice = "both" | "accepted" | "proposed";

function statuses_of(choice: StatusChoice): EntryStatus[] {
  return choice === "both" ? ["accepted", "proposed"] : [choice];
}

// ── A new entity ─────────────────────────────────────────────────────────────

function NewEntityDialog({ on_close, on_made }: { on_close: () => void; on_made: (id: string) => void }) {
  const [kind, set_kind] = useState<EntityKind>("person");
  const [name, set_name] = useState("");
  return (
    <Dialog
      title="New entity"
      subtitle="A person, organisation, topic or place that entries can link to"
      on_close={on_close}
      form={{
        submit_label: "Add",
        on_submit: (event) => {
          event.preventDefault();
          let made = "";
          void succeeds(async () => (made = await calls().add_entry(entity_type, name, "", { kind })), `Added ${name.trim()}.`).then((done) => {
            if (!done) return;
            on_close();
            on_made(made);
          });
        },
      }}
      buttons={<button type="button" onClick={on_close}>Cancel</button>}
    >
      <Select<EntityKind> label="Kind" options={entity_kinds.map((each) => [each, type_name({ type: entity_type, kind: each })])} value={kind} on_change={set_kind} />
      <FormRow label="Name" id="new-entity-name">
        <input id="new-entity-name" value={name} autoFocus onChange={(event) => set_name(event.target.value)} />
      </FormRow>
    </Dialog>
  );
}

// ── A selected link ──────────────────────────────────────────────────────────

function LinkPanel({ link, nodes, on_pick, on_close }: { link: GraphLink; nodes: Map<string, GraphNode>; on_pick: (key: string) => void; on_close: () => void }) {
  const end = (key: string) => (
    <button type="button" className="link" onClick={() => on_pick(key)}>
      {nodes.get(key)?.label ?? key}
    </button>
  );
  return (
    <section className="graph-detail" aria-label="The link chosen">
      <div className="item-title">
        <h3>
          {end(link.from)} <span className="muted">{link.label || type_text(link.type)}</span> {end(link.to)}
        </h3>
        {status_badge(link)}
      </div>
      <LinkFacts link={link} />
      <div className="toolbar">
        <LinkButtons link={link} />
        <button type="button" onClick={on_close}>Close</button>
      </div>
    </section>
  );
}

// ── Proposals ────────────────────────────────────────────────────────────────

// Every proposal waiting, with who proposed it and its evidence; ticked ones are accepted or rejected together.
export function ProposedList({ proposals, on_pick }: { proposals: EntryProposals; on_pick?: (id: string) => void }) {
  const [ticked, set_ticked] = useState<Set<string>>(() => new Set());
  const all = [...proposals.entries.map((entry) => entry.id), ...proposals.links.map((link) => link.id)];
  const chosen = all.filter((id) => ticked.has(id));
  const tick = (id: string, on: boolean) => {
    const next = new Set(ticked);
    if (on) next.add(id);
    else next.delete(id);
    set_ticked(next);
  };
  const all_of = (decision: "accept" | "reject") =>
    confirm_dialog({
      title: `${decision === "accept" ? "Accept" : "Reject"} ${chosen.length} ${chosen.length === 1 ? "proposal" : "proposals"}?`,
      message: decision === "accept" ? "They are kept as if you had made them." : "They are remembered, so none of them is proposed again.",
      confirm_label: decision === "accept" ? "Accept" : "Reject",
      danger: decision === "reject",
      run: async () => {
        if (await decide(chosen, decision)) set_ticked(new Set());
      },
    });
  if (all.length === 0) return <p className="muted">Nothing is waiting for you.</p>;
  const name = (id: string, label: string) => (on_pick ? <button type="button" className="link" onClick={() => on_pick(id)}>{label}</button> : <span>{label}</span>);
  return (
    <>
      {chosen.length > 0 && (
        <SelectionBar count={chosen.length} total={all.length} on_clear={() => set_ticked(new Set())} on_select_all={() => set_ticked(new Set(all))}>
          <button type="button" onClick={() => all_of("accept")}>Accept all</button>
          <button type="button" onClick={() => all_of("reject")}>Reject all</button>
        </SelectionBar>
      )}
      <ul className="item-list" aria-label="Proposals">
        {proposals.entries.map((entry) => (
          <li key={entry.id} className="item-row">
            <input type="checkbox" aria-label={`Choose ${entry.title}`} checked={ticked.has(entry.id)} onChange={(event) => tick(entry.id, event.target.checked)} />
            <div className="item-text">
              <div className="item-title">
                {name(entry.id, entry.title)}
                <span className="muted">a new {type_name({ type: entry.type, kind: String(entry.attributes.kind ?? "") }).toLowerCase()}</span>
              </div>
              <LinkFacts link={entry} />
            </div>
            <span className="row-actions">
              <button type="button" className="small" onClick={() => void decide([entry.id], "accept")}>Accept</button>
              <button type="button" className="small" onClick={() => void decide([entry.id], "reject")}>Reject</button>
            </span>
          </li>
        ))}
        {proposals.links.map((link) => (
          <li key={link.id} className="item-row">
            <input type="checkbox" aria-label={`Choose ${link.from_entry.title} ${type_text(link.type)} ${link.to_entry.title}`} checked={ticked.has(link.id)} onChange={(event) => tick(link.id, event.target.checked)} />
            <div className="item-text">
              <div className="item-title">
                {name(link.from, link.from_entry.title)}
                <span className="muted">{link.label || type_text(link.type)}</span>
                {name(link.to, link.to_entry.title)}
              </div>
              <LinkFacts link={link} />
            </div>
            <span className="row-actions">
              <button type="button" className="small" onClick={() => void decide([link.id], "accept")}>Accept</button>
              <button type="button" className="small" onClick={() => void decide([link.id], "reject")}>Reject</button>
            </span>
          </li>
        ))}
      </ul>
    </>
  );
}

// ── Panel ────────────────────────────────────────────────────────────────────

export interface GraphPanelProps {
  // The context drawn, or null for the whole graph.
  context_id: string | null;
  // The entry selected and centred at first, such as one a link to it opened.
  focus?: string | null;
  // Finds an entry by name and centres on it.
  with_search?: boolean;
  label: string;
}

export function GraphPanel({ context_id, focus = null, with_search = false, label }: GraphPanelProps) {
  const [everything, set_everything] = useState(false);
  const [entry_type_choice, set_entry_type_choice] = useState<string>("all");
  const [link_type, set_link_type] = useState<EntryLinkType | "all">("all");
  const [status, set_status] = useState<StatusChoice>("both");
  const [selected, set_selected] = useState<string | null>(focus);
  const [selected_link, set_selected_link] = useState<string | null>(null);
  const [focus_id, set_focus_id] = useState<string | null>(focus);
  const [query, set_query] = useState("");
  const scope = everything ? null : context_id;
  const filter: GraphFilter = { entry_types: entry_type_choice === "all" ? [] : [entry_type_choice], link_types: link_type === "all" ? [] : [link_type], statuses: statuses_of(status), limit: scope ? 500 : 2000 };
  const graph = use_data((api) => api.get_graph(scope, filter), [scope, JSON.stringify(filter)]);
  const proposals = use_data((api) => api.list_entry_proposals(), []);
  const types = use_data((api) => api.list_entry_types(), []);
  // The last graph loaded stays drawn while a new filter loads, so the drawing keeps its places and the filters stay.
  const shown = useRef(graph.data);
  if (graph.data) shown.current = graph.data;

  const pick = (key: string) => {
    set_selected(key);
    set_selected_link(null);
    set_focus_id(key);
  };
  const tools = (
    <>
      {context_id !== null && context_id !== global_context_id && <Switch label="Show everything" show_label checked={everything} on_change={set_everything} />}
      <Select<string>
        label="Entries"
        options={[["all", "Every type"], ...(types.data ?? []).map((each): [string, string] => [each.name, type_name({ type: each.name, kind: "" })])]}
        value={entry_type_choice}
        on_change={set_entry_type_choice}
      />
      <Select<EntryLinkType | "all"> label="Links" options={[["all", "Every type"], ...entry_link_types.map((each): [EntryLinkType, string] => [each, type_text(each)])]} value={link_type} on_change={set_link_type} />
      <button type="button" onClick={() => open_dialog((close) => <NewEntityDialog on_close={close} on_made={pick} />)}>
        New entity…
      </button>
      <Segmented<StatusChoice>
        label="Which links"
        choices={[
          { value: "both", label: "All" },
          { value: "accepted", label: "Accepted" },
          { value: "proposed", label: "Proposed" },
        ]}
        value={status}
        on_change={set_status}
      />
    </>
  );

  const body = (view: GraphViewData) => (
        <GraphBody
          view={view}
          label={label}
          tools={tools}
          selected={selected}
          selected_link={selected_link}
          focus_id={focus_id}
          query={with_search ? query : null}
          on_query={set_query}
          on_pick={pick}
          on_select={(key) => {
            set_selected(key);
            set_selected_link(null);
          }}
          on_link={(id) => {
            set_selected_link(id);
            set_selected(null);
          }}
          proposals={proposals.data ?? null}
        />
  );
  return shown.current ? body(shown.current) : <Loaded resource={graph}>{body}</Loaded>;
}

interface BodyProps {
  view: GraphViewData;
  label: string;
  tools: ReactNode;
  selected: string | null;
  selected_link: string | null;
  focus_id: string | null;
  query: string | null;
  on_query: (query: string) => void;
  on_pick: (key: string) => void;
  on_select: (key: string | null) => void;
  on_link: (id: string | null) => void;
  proposals: EntryProposals | null;
}

function GraphBody({ view, label, tools, selected, selected_link, focus_id, query, on_query, on_pick, on_select, on_link, proposals }: BodyProps) {
  const drawing = useMemo(() => drawn(view), [view]);
  const nodes = useMemo(() => new Map(view.nodes.map((node) => [node.id, node])), [view]);
  const link = selected_link ? view.links.find((each) => each.id === selected_link) : undefined;
  const matches = query?.trim() ? view.nodes.filter((node) => [node.label, ...node.other_names].some((name) => name.toLowerCase().includes(query.trim().toLowerCase()))).slice(0, 8) : [];
  return (
    <>
      {query !== null && (
        <div className="graph-search">
          <input
            type="search"
            aria-label="Find an entry"
            placeholder="Find an entry by name"
            value={query}
            onChange={(event) => on_query(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && matches[0]) on_pick(matches[0].id);
            }}
          />
          {matches.length > 0 && (
            <ul className="found-list" aria-label="Nodes found">
              {matches.map((node) => (
                <li key={node.id} className="found-row">
                  <button type="button" className="link" onClick={() => on_pick(node.id)}>
                    {node.label}
                  </button>
                  <span className="muted small">{type_name(node)}</span>
                </li>
              ))}
            </ul>
          )}
          {query.trim() !== "" && matches.length === 0 && <p className="muted small">No entry by that name is shown.</p>}
        </div>
      )}
      <div className="graph-layout">
        <div className="graph-main">
          <GraphDrawing
            label={label}
            nodes={drawing.nodes}
            links={drawing.links}
            kinds={drawing.kinds}
            link_legend={[
              { style: "solid", label: "Accepted" },
              { style: "dashed", label: "Proposed" },
            ]}
            selected_id={selected}
            focus_id={focus_id}
            on_select={on_select}
            on_link_select={(id) => (id.startsWith("structure:") ? undefined : on_link(id))}
            on_activate={(key) => {
              const node = nodes.get(key);
              // A context opens its page; any other entry is shown beside the drawing.
              if (node && opens_page(node)) open_node(node);
              else if (node) on_pick(key);
            }}
            tools={tools}
            empty_title="Nothing in the graph here yet."
            empty_hint="What CODEX remembers shows here: memories, entities and the rest, as you or the assistant add and link them."
            height={460}
          />
          {(view.hidden_nodes > 0 || view.hidden_links > 0) && (
            <p className="muted small">
              {view.hidden_nodes} more entries and {view.hidden_links} more links are not shown; narrow the filters to see them.
            </p>
          )}
        </div>
        <div className="graph-side">
          {link ? (
            <LinkPanel link={link} nodes={nodes} on_pick={on_pick} on_close={() => on_link(null)} />
          ) : selected ? (
            <NodePanel node_id={selected} on_pick={on_pick} on_close={() => on_select(null)} />
          ) : (
            <p className="muted">Choose an entry or a link to see what it is and what it is linked to.</p>
          )}
        </div>
      </div>
      <Section title={`Proposals${proposals ? ` · ${proposals.entries.length + proposals.links.length}` : ""}`}>
        {proposals ? <ProposedList proposals={proposals} on_pick={on_pick} /> : null}
      </Section>
    </>
  );
}

// Full-width graph view for a context or the active filtered slice: clicking a node opens its full NodePage (with Back
// returning to the graph), clicking a link opens a compact link dialog, and proposed links are optionally overlaid
// while proposals themselves are reviewed in Inbox.

// ── Imports ──────────────────────────────────────────────────────────────────

import { useMemo, useRef, useState, type ReactNode } from "react";
import { Select, Switch } from "@x-tech-laboratories/x-app/web/react/controls";
import { Dialog, open_dialog } from "@x-tech-laboratories/x-app/web/react/dialog";
import { GraphView as GraphDrawing } from "@x-tech-laboratories/x-app/web/react/graph";
import { FormRow } from "@x-tech-laboratories/x-app/web/react/layout";
import { Loaded } from "@x-tech-laboratories/x-app/web/react/states";

import { global_context_id } from "../../shared/contexts/model.ts";
import { entry_link_types, type EntryLinkType, type EntryStatus } from "../../shared/entries/model.ts";
import { entity_kinds, entity_type, type EntityKind, type GraphFilter, type GraphLink, type GraphNode, type GraphView as GraphViewData } from "../../shared/graph/model.ts";
import { calls, succeeds, use_data } from "../api.ts";
import { context_href } from "../contexts/actions.tsx";
import { remember_list_hash } from "../unified/model.ts";
import { drawn, type_name, type_text } from "./look.ts";
import { LinkButtons, LinkFacts, status_badge } from "./NodePanel.tsx";

// ── Navigation ───────────────────────────────────────────────────────────────

function open_graph_node(node_id: string): void {
  remember_list_hash(window.location.hash || "#/all");
  window.location.hash = context_href(node_id).slice(1);
}

// ── Dialogs ──────────────────────────────────────────────────────────────────

function NewEntityDialog({ on_close, on_made }: { on_close: () => void; on_made?: (id: string) => void }) {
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
            on_made?.(made);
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

// Opens the shared dialog to create a person, organisation, topic, or place entity from any view.
export function open_new_entity_dialog(on_made?: (id: string) => void): void {
  open_dialog((close) => <NewEntityDialog on_close={close} on_made={on_made} />);
}

function LinkDialog({ link, nodes, on_close }: { link: GraphLink; nodes: Map<string, GraphNode>; on_close: () => void }) {
  const jump = (key: string) => {
    on_close();
    open_graph_node(key);
  };
  const end = (key: string) => (
    <button type="button" className="link" onClick={() => jump(key)}>
      {nodes.get(key)?.label ?? key}
    </button>
  );
  return (
    <Dialog
      title="Link"
      on_close={on_close}
      buttons={
        <>
          <LinkButtons link={link} />
          <button type="button" onClick={on_close}>Close</button>
        </>
      }
    >
      <div className="item-title">
        <span>
          {end(link.from)} <span className="muted">{link.label || type_text(link.type)}</span> {end(link.to)}
        </span>
        {status_badge(link)}
      </div>
      <LinkFacts link={link} />
    </Dialog>
  );
}

// ── Panel ────────────────────────────────────────────────────────────────────

export interface GraphPanelProps {
  // The context drawn, or null for the whole graph.
  context_id: string | null;
  // The entry centred at first, such as one a link to it opened.
  focus?: string | null;
  // Finds an entry by name and centres on it.
  with_search?: boolean;
  // Optional set of node/item ids to scope the drawn graph to the current filtered slice.
  filter_ids?: ReadonlySet<string> | null;
  label: string;
}

export function GraphPanel({ context_id, focus = null, with_search = false, filter_ids = null, label }: GraphPanelProps) {
  const [everything, set_everything] = useState(false);
  const [entry_type_choice, set_entry_type_choice] = useState<string>("all");
  const [link_type, set_link_type] = useState<EntryLinkType | "all">("all");
  const [show_proposed, set_show_proposed] = useState(false);
  const [focus_id, set_focus_id] = useState<string | null>(focus);
  const [query, set_query] = useState("");
  const scope = everything ? null : context_id;
  const statuses: EntryStatus[] = show_proposed ? ["accepted", "proposed"] : ["accepted"];
  const filter: GraphFilter = {
    entry_types: entry_type_choice === "all" ? [] : [entry_type_choice],
    link_types: link_type === "all" ? [] : [link_type],
    statuses,
    limit: scope ? 500 : 2000,
  };
  const graph = use_data((api) => api.get_graph(scope, filter), [scope, JSON.stringify(filter)]);
  const types = use_data((api) => api.list_entry_types(), []);
  // The last graph loaded stays drawn while a new filter loads, so the drawing keeps its places and the filters stay.
  const shown = useRef(graph.data);
  if (graph.data) shown.current = graph.data;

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
      <Switch label="Show proposed" show_label checked={show_proposed} on_change={set_show_proposed} />
    </>
  );

  const body = (view: GraphViewData) => {
    const scoped_view: GraphViewData = filter_ids
      ? (() => {
          const kept_nodes = view.nodes.filter((node) => filter_ids.has(node.id));
          const kept_ids = new Set(kept_nodes.map((node) => node.id));
          return { ...view, nodes: kept_nodes, links: view.links.filter((link) => kept_ids.has(link.from) && kept_ids.has(link.to)) };
        })()
      : view;
    return (
      <GraphBody
        view={scoped_view}
        label={label}
        tools={tools}
        show_proposed={show_proposed}
        focus_id={focus_id}
        query={with_search ? query : null}
        on_query={set_query}
        on_focus={set_focus_id}
      />
    );
  };
  return shown.current ? body(shown.current) : <Loaded resource={graph}>{body}</Loaded>;
}

interface BodyProps {
  view: GraphViewData;
  label: string;
  tools: ReactNode;
  show_proposed: boolean;
  focus_id: string | null;
  query: string | null;
  on_query: (query: string) => void;
  on_focus: (key: string) => void;
}

function GraphBody({ view, label, tools, show_proposed, focus_id, query, on_query, on_focus }: BodyProps) {
  const drawing = useMemo(() => drawn(view), [view]);
  const nodes = useMemo(() => new Map(view.nodes.map((node) => [node.id, node])), [view]);
  const matches = query?.trim()
    ? view.nodes.filter((node) => [node.label, ...node.other_names].some((name) => name.toLowerCase().includes(query.trim().toLowerCase()))).slice(0, 8)
    : [];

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
              if (event.key === "Enter" && matches[0]) on_focus(matches[0].id);
            }}
          />
          {matches.length > 0 && (
            <ul className="found-list" aria-label="Nodes found">
              {matches.map((node) => (
                <li key={node.id} className="found-row">
                  <button type="button" className="link" onClick={() => open_graph_node(node.id)}>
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
      <div className="graph-full">
        <GraphDrawing
          label={label}
          nodes={drawing.nodes}
          links={drawing.links}
          kinds={drawing.kinds}
          link_legend={
            show_proposed
              ? [
                  { style: "solid", label: "Accepted" },
                  { style: "dashed", label: "Proposed" },
                ]
              : [{ style: "solid", label: "Accepted" }]
          }
          selected_id={focus_id}
          focus_id={focus_id}
          on_select={(key) => {
            if (key && nodes.get(key)) open_graph_node(key);
          }}
          on_link_select={(id) => {
            if (id.startsWith("structure:")) return;
            const found = view.links.find((each) => each.id === id);
            if (found) open_dialog((close) => <LinkDialog link={found} nodes={nodes} on_close={close} />);
          }}
          on_activate={(key) => {
            if (nodes.get(key)) open_graph_node(key);
          }}
          tools={tools}
          empty_title="Nothing in the graph here yet."
          empty_hint="What CODEX remembers shows here: notes, entities and the rest, as you or the assistant add and link them."
          height={560}
        />
        {(view.hidden_nodes > 0 || view.hidden_links > 0) && (
          <p className="muted small">
            {view.hidden_nodes} more entries and {view.hidden_links} more links are not shown; narrow the filters to see them.
          </p>
        )}
      </div>
    </>
  );
}

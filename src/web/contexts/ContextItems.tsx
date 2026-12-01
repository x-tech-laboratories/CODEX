// The items filed under a node as rows and cards: each item's title, text, badges, what the checks found, links and
// actions, and the dialog for what it is to the node.

// ── Imports ──────────────────────────────────────────────────────────────────

import { useState } from "react";
import { Badge, Chip, Chips } from "@x-tech-laboratories/x-app/web/react/badges";
import { Dialog, open_dialog } from "@x-tech-laboratories/x-app/web/react/dialog";
import { ExternalLinkIcon, Icon, MoreIcon } from "@x-tech-laboratories/x-app/web/react/icons";
import { FormRow } from "@x-tech-laboratories/x-app/web/react/layout";
import { open_context_menu } from "@x-tech-laboratories/x-app/web/react/menus";
import { toast } from "@x-tech-laboratories/x-app/web/react/toasts";
import { Age } from "@x-tech-laboratories/x-app/web/react/time";
import type { MenuItem } from "@x-tech-laboratories/x-app/web/menus";

import type { ContextItem } from "../../shared/contexts/model.ts";
import { blueprint_collector, blueprint_route } from "../../shared/blueprints/model.ts";
import { conversation_collector, conversation_route } from "../../shared/conversations/model.ts";
import { open_conversation } from "../assistant/selection.ts";
import { calls, succeeds } from "../api.ts";
import { context_href } from "./actions.tsx";
import { add_to_contexts, move_to_context, remove_from_context, rename_conversation } from "./item_actions.tsx";
import { look_of, row_icon } from "./kinds.tsx";

// ── Items ────────────────────────────────────────────────────────────────────

function edit_note(context_id: string, item: ContextItem): void {
  open_dialog((close) => <NoteDialog context_id={context_id} item={item} on_close={close} />);
}

function NoteDialog({ context_id, item, on_close }: { context_id: string; item: ContextItem; on_close: () => void }) {
  const [note, set_note] = useState(item.note);
  return (
    <Dialog
      title="Note"
      subtitle={item.title}
      on_close={on_close}
      form={{
        submit_label: "Save",
        on_submit: (event) => {
          event.preventDefault();
          void succeeds(() => calls().set_item_note(context_id, item.id, note)).then((done) => done && on_close());
        },
      }}
      buttons={<button type="button" onClick={on_close}>Cancel</button>}
    >
      <FormRow label="What it is to this node" id="item-note">
        <textarea id="item-note" rows={4} value={note} autoFocus onChange={(event) => set_note(event.target.value)} />
      </FormRow>
    </Dialog>
  );
}

function status_badge(status: string) {
  if (status === "missing") return <Badge tone="bad" title="Its app no longer has it">Missing</Badge>;
  if (status === "done") return <Badge tone="good">Done</Badge>;
  return status ? <Badge>{status}</Badge> : null;
}

// What the checks found of the item filed here, in the three words they give: gone from its app, not checkable since
// CODEX keeps no pointer to it, or repeated by the node's body.
function check_badges(item: ContextItem) {
  return (
    <>
      {item.found === false && item.status !== "missing" && (
        <Badge tone="bad" title="Its app no longer has it">
          Missing
        </Badge>
      )}
      {!item.is_kept && <Badge title="CODEX keeps no pointer to it, so it cannot be checked">Not checked</Badge>}
      {item.restates && (
        <Badge tone="warn" title={`The body repeats ${item.restates}`}>
          Restates
        </Badge>
      )}
    </>
  );
}

function holders_of(context_id: string, item: ContextItem): string[] {
  return [context_id, ...item.also_in.map((other) => other.id)];
}

function is_conversation(item: ContextItem): boolean {
  return item.collector === conversation_collector;
}

function is_blueprint(item: ContextItem): boolean {
  return item.collector === blueprint_collector && item.status !== "missing";
}

function open_item_conversation(context_id: string, item: ContextItem): void {
  open_conversation(item.source_id, holders_of(context_id, item), context_id);
}

function item_menu(context_id: string, item: ContextItem): MenuItem[] {
  const conversation = { id: item.source_id, title: item.title, is_named: item.detail.is_named === "true" };
  const is_last = item.also_in.length === 0;
  return [
    ...(is_conversation(item) && item.status !== "missing"
      ? [
          { label: "Open in the pane", run: () => open_item_conversation(context_id, item) },
          { label: "Rename…", run: () => rename_conversation(conversation) },
        ]
      : []),
    ...(is_blueprint(item) ? [{ label: "Open", run: () => (window.location.hash = blueprint_route(item.source_id).slice(1)) }] : []),
    { label: item.note ? "Edit note…" : "Add note…", run: () => edit_note(context_id, item) },
    { label: "Move to…", disabled: item.status === "missing" && is_conversation(item), run: () => move_to_context(item, context_id, holders_of(context_id, item)) },
    { label: "Also file under…", disabled: item.status === "missing" && is_conversation(item), run: () => add_to_contexts(item, holders_of(context_id, item)) },
    { label: "Copy address", disabled: !item.uri, run: () => void navigator.clipboard.writeText(item.uri).then(() => toast("Address copied.")) },
    {
      label: is_conversation(item) && is_last && item.status !== "missing" ? "Delete conversation…" : is_blueprint(item) && is_last ? "Delete blueprint…" : "Take out from here",
      danger: true,
      separator_before: true,
      run: () => (item.status === "missing" ? void succeeds(() => calls().remove_item(context_id, item.id), "Removed.") : remove_from_context(context_id, item, item.also_in.length)),
    },
  ];
}

// An item's title: a conversation opens in the pane, any other item in its own app.
function ItemTitle({ context_id, item }: { context_id: string; item: ContextItem }) {
  if (is_conversation(item) && item.status !== "missing") {
    return (
      <a
        href={conversation_route(item.source_id)}
        onClick={(event) => {
          event.preventDefault();
          open_item_conversation(context_id, item);
        }}
      >
        {item.title}
      </a>
    );
  }
  if (is_blueprint(item)) return <a href={blueprint_route(item.source_id)}>{item.title}</a>;
  return item.uri && !is_conversation(item) && item.collector !== blueprint_collector ? (
    <a href={item.uri} target="_blank" rel="noreferrer">
      {item.title}
    </a>
  ) : (
    <span>{item.title}</span>
  );
}

// What a row and a card both show of an item: its title opening it, its state, a line of it, the note and where else it is.
function ItemText({ context_id, item }: { context_id: string; item: ContextItem }) {
  return (
    <div className="item-text">
      <div className="item-title">
        <ItemTitle context_id={context_id} item={item} />
        {status_badge(item.status)}
        {check_badges(item)}
      </div>
      {item.snippet && <span className="muted item-snippet">{item.snippet}</span>}
      {is_conversation(item) && item.detail.last_used_at && (
        <span className="muted small">
          Last used <Age epoch={Date.parse(item.detail.last_used_at) / 1000} />
        </span>
      )}
      {item.note && <span className="item-note">{item.note}</span>}
      {item.via_label && <span className="muted small">From {item.via_label}; a note keeps it here</span>}
      {item.also_in.length > 0 && (
        <Chips inline>
          {item.also_in.map((other) => (
            <Chip key={other.id} title={`Also under ${other.name}`} on_click={() => (window.location.hash = context_href(other.id).slice(1))}>
              {other.name}
            </Chip>
          ))}
        </Chips>
      )}
    </div>
  );
}

function ItemActions({ context_id, item }: { context_id: string; item: ContextItem }) {
  return (
    <span className="row-actions">
      {is_conversation(item) && item.status !== "missing" && (
        <button type="button" aria-label={`Open ${item.title}`} title="Open in the Assistant pane" onClick={() => open_item_conversation(context_id, item)}>
          <Icon icon={ExternalLinkIcon} />
        </button>
      )}
      {is_blueprint(item) && (
        <a className="button" href={blueprint_route(item.source_id)} aria-label={`Open ${item.title}`} title="Open the blueprint">
          <Icon icon={ExternalLinkIcon} />
        </a>
      )}
      {item.uri && !is_conversation(item) && item.collector !== blueprint_collector && (
        <a className="button" href={item.uri} target="_blank" rel="noreferrer" aria-label={`Open ${item.title}`} title="Open in its app">
          <Icon icon={ExternalLinkIcon} />
        </a>
      )}
      <button type="button" aria-label={`More for ${item.title}`} onClick={(event) => open_context_menu(event, item_menu(context_id, item))}>
        <Icon icon={MoreIcon} />
      </button>
    </span>
  );
}

function RowIcon({ kind, status }: { kind: string; status: string }) {
  const { icon, label, class_name } = row_icon(kind, status);
  return <Icon icon={icon} {...(label ? { label } : {})} {...(class_name ? { className: class_name } : {})} />;
}

export function ItemRow({ context_id, item }: { context_id: string; item: ContextItem }) {
  return (
    <li className={item.status === "missing" ? "item-row is-missing" : "item-row"} onContextMenu={(event) => open_context_menu(event, item_menu(context_id, item))}>
      <RowIcon kind={item.kind} status={item.status} />
      <ItemText context_id={context_id} item={item} />
      <ItemActions context_id={context_id} item={item} />
    </li>
  );
}

export function ItemCard({ context_id, item }: { context_id: string; item: ContextItem }) {
  return (
    <div className={item.status === "missing" ? "item-card is-missing" : "item-card"} onContextMenu={(event) => open_context_menu(event, item_menu(context_id, item))}>
      <div className="item-card-kind muted small">
        <Icon icon={look_of(item.kind).icon} /> {look_of(item.kind).singular}
      </div>
      <ItemText context_id={context_id} item={item} />
      <ItemActions context_id={context_id} item={item} />
    </div>
  );
}

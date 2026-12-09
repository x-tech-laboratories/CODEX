// What can be done to a node of the tree from anywhere it shows: make one beneath it, rename it, put it under a second
// parent, archive it or delete it, each asking first where it needs to.

// ── Imports ──────────────────────────────────────────────────────────────────

import { useState } from "react";
import { ColorDot } from "@x-tech-laboratories/x-app/web/react/badges";
import { confirm_dialog, Dialog, open_dialog } from "@x-tech-laboratories/x-app/web/react/dialog";
import { pick_list_dialog } from "@x-tech-laboratories/x-app/web/react/list_picker";
import { FormRow } from "@x-tech-laboratories/x-app/web/react/layout";
import type { MenuItem } from "@x-tech-laboratories/x-app/web/menus";

import { blueprint_type } from "../../shared/blueprints/model.ts";
import { global_context_id, global_first } from "../../shared/contexts/model.ts";
import type { ContextSummary } from "../../shared/contexts/model.ts";
import { job_type } from "../../shared/jobs/model.ts";
import type { Tag, TagGroup } from "../../shared/tags/model.ts";
import { new_blueprint } from "../blueprints/BlueprintView.tsx";
import { job_dialog } from "../jobs/JobDialog.tsx";
import { seed_dialog } from "./FeedDialogs.tsx";
import { attempt, calls, succeeds } from "../api.ts";

// ── Routes ───────────────────────────────────────────────────────────────────

export function context_href(id: string): string {
  return `#/context/${id}`;
}

function go_to(id: string): void {
  window.location.hash = context_href(id).slice(1);
}

// ── Naming ───────────────────────────────────────────────────────────────────

interface NameDialogProps {
  title: string;
  // The field's label; "Name" unless given.
  label?: string;
  // Lets the name be left empty, such as a conversation's, which then goes by its first message.
  allow_empty?: boolean;
  initial: string;
  submit_label: string;
  on_close: () => void;
  // Gives false when it failed, so the dialog stays open with the name typed.
  on_name: (name: string) => Promise<boolean>;
}

export function NameDialog({ title, label = "Name", allow_empty = false, initial, submit_label, on_close, on_name }: NameDialogProps) {
  const [name, set_name] = useState(initial);
  return (
    <Dialog
      title={title}
      on_close={on_close}
      form={{
        submit_label,
        submit_disabled: !allow_empty && !name.trim(),
        on_submit: (event) => {
          event.preventDefault();
          void on_name(name).then((done) => done && on_close());
        },
      }}
      buttons={<button type="button" onClick={on_close}>Cancel</button>}
    >
      <FormRow label={label} id="context-name">
        <input id="context-name" value={name} autoFocus onChange={(event) => set_name(event.target.value)} />
      </FormRow>
    </Dialog>
  );
}

// Asks for a title and makes a note beneath the parent given, or Global, then opens it.
export function new_context(parent_id: string | null = null): void {
  open_dialog((close) => (
    <NameDialog
      title={parent_id && parent_id !== global_context_id ? "New note beneath" : "New note"}
      label="Title"
      initial=""
      submit_label="Add"
      on_close={close}
      on_name={async (name) => {
        const id = await attempt(() => calls().add_context(name, parent_id));
        if (id) go_to(id);
        return id !== undefined;
      }}
    />
  ));
}

export function rename_context(context: { id: string; name: string }): void {
  open_dialog((close) => <NameDialog title="Rename" label="Title" initial={context.name} submit_label="Rename" on_close={close} on_name={(name) => succeeds(() => calls().rename_context(context.id, name))} />);
}

// Puts a node under a second parent as well as its home, ticking the parents it is under already.
export function add_parent_dialog(node: { id: string; name: string }): void {
  pick_list_dialog({
    title: `Also put ${node.name} under`,
    load: async () => {
      const [all, detail] = await Promise.all([calls().list_contexts(false), calls().get_context(node.id)]);
      const holders = new Set(detail.parents.map((parent) => parent.id));
      return global_first(all)
        .filter((each) => each.id !== node.id)
        .map((each) => ({ id: each.id, name: each.name, holds: holders.has(each.id) }));
    },
    add: (parent_id) => calls().add_node_parent(node.id, parent_id),
    create: async (name) => {
      const id = await calls().add_context(name, null);
      await calls().add_node_parent(node.id, id);
      return { id, name, holds: true };
    },
    new_label: "New note",
    empty_text: "Nothing else in the tree yet.",
  });
}

// Moves any tree node (including blueprints and jobs, which have their own placement calls) under a parent.
export async function move_tree_node_raw(node: { id: string; type: string }, parent_id: string | null, position: number | null = null): Promise<void> {
  if (node.id === global_context_id) return;
  if (node.type === blueprint_type) {
    await calls().place_blueprint(node.id, parent_id);
    return;
  }
  if (node.type === job_type) {
    await calls().change_job(node.id, { context_id: parent_id });
    return;
  }
  await calls().move_context(node.id, parent_id, position);
}

export function move_tree_node(node: { id: string; type: string }, parent_id: string | null, position: number | null = null): Promise<boolean> {
  return succeeds(() => move_tree_node_raw(node, parent_id, position));
}

// Removes any tree node through the call its type owns.
export async function remove_tree_node_raw(node: { id: string; type?: string }): Promise<void> {
  if (node.id === global_context_id) return;
  if (node.type === blueprint_type) {
    await calls().remove_blueprint(node.id);
    return;
  }
  if (node.type === job_type) {
    await calls().remove_job(node.id);
    return;
  }
  await calls().remove_context(node.id);
}

// Moves or files an external item under a target node (or Global when null).
export async function move_filed_item_raw(item: { id: string; node_ids?: readonly string[] }, from_node_id: string | null, to_node_id: string | null): Promise<void> {
  const destination = to_node_id ?? global_context_id;
  if (from_node_id && from_node_id !== destination) {
    await calls().move_item(from_node_id, item.id, destination);
    return;
  }
  const single_home = item.node_ids?.length === 1 ? item.node_ids[0] : null;
  if (single_home && single_home !== destination) {
    await calls().move_item(single_home, item.id, destination);
    return;
  }
  await calls().add_item_to_contexts(item.id, [destination]);
}

function MoveDestinationDialog({
  title,
  contexts,
  excluded_ids,
  on_close,
  on_move,
}: {
  title: string;
  contexts: readonly ContextSummary[];
  excluded_ids: ReadonlySet<string>;
  on_close: () => void;
  on_move: (parent_id: string | null) => Promise<void>;
}) {
  const by_id = new Map(contexts.map((ctx) => [ctx.id, ctx]));
  const options = global_first([...contexts]).filter((ctx) => !excluded_ids.has(ctx.id));
  const [target, set_target] = useState<string>(global_context_id);
  const [busy, set_busy] = useState(false);

  const label_of = (ctx: ContextSummary): string => {
    if (ctx.id === global_context_id) return ctx.name;
    const parts: string[] = [ctx.name];
    const seen = new Set([ctx.id]);
    let parent_id = ctx.parent_id;
    while (parent_id && parent_id !== global_context_id && !seen.has(parent_id)) {
      seen.add(parent_id);
      const parent = by_id.get(parent_id);
      if (!parent) break;
      parts.unshift(parent.name);
      parent_id = parent.parent_id;
    }
    return parts.join(" / ");
  };

  return (
    <Dialog
      title={title}
      on_close={on_close}
      form={{
        submit_label: busy ? "Moving…" : "Move",
        submit_disabled: busy,
        on_submit: (event) => {
          event.preventDefault();
          set_busy(true);
          const parent_id = target === global_context_id ? null : target;
          void on_move(parent_id).finally(() => {
            set_busy(false);
            on_close();
          });
        },
      }}
      buttons={
        <button type="button" onClick={on_close}>
          Cancel
        </button>
      }
    >
      <FormRow label="Move under" id="bulk-move-destination">
        <select id="bulk-move-destination" value={target} onChange={(event) => set_target(event.target.value)} autoFocus>
          {options.map((ctx) => (
            <option key={ctx.id} value={ctx.id}>
              {label_of(ctx)}
            </option>
          ))}
        </select>
      </FormRow>
    </Dialog>
  );
}

export function move_destination_dialog({
  title,
  contexts,
  excluded_ids,
  on_move,
}: {
  title: string;
  contexts: readonly ContextSummary[];
  excluded_ids: ReadonlySet<string>;
  on_move: (parent_id: string | null) => Promise<void>;
}): void {
  open_dialog((close) => <MoveDestinationDialog title={title} contexts={contexts} excluded_ids={excluded_ids} on_close={close} on_move={on_move} />);
}

function BulkTagDialog({
  targets,
  groups,
  tags,
  on_close,
  on_done,
}: {
  targets: readonly { id: string; tag_ids: readonly string[] }[];
  groups: readonly TagGroup[];
  tags: readonly Tag[];
  on_close: () => void;
  on_done?: () => void;
}) {
  const manual_groups = groups.filter((group) => !group.is_rule);
  const [busy, set_busy] = useState(false);

  const count_with_tag = (tag_id: string) => targets.filter((target) => target.tag_ids.includes(tag_id)).length;

  const apply_tag = async (tag: Tag, add: boolean) => {
    set_busy(true);
    try {
      const changed = await succeeds(async () => {
        for (const target of targets) {
          const has = target.tag_ids.includes(tag.id);
          if (add && !has) await calls().tag_target(target.id, tag.id);
          if (!add && has) await calls().untag_target(target.id, tag.id);
        }
      }, add ? `Added “${tag.name}” to ${targets.length} selected.` : `Removed “${tag.name}” from ${targets.length} selected.`);
      if (changed) {
        on_done?.();
        on_close();
      }
    } finally {
      set_busy(false);
    }
  };

  return (
    <Dialog
      title={`Tags for ${targets.length} selected`}
      on_close={on_close}
      buttons={
        <button type="button" onClick={on_close}>
          Done
        </button>
      }
    >
      {manual_groups.length === 0 ? (
        <p className="muted">No manual tag groups yet. Create one from the sidebar first.</p>
      ) : (
        <div className="bulk-tag-groups">
          {manual_groups.map((group) => {
            const group_tags = tags.filter((tag) => tag.group_id === group.id);
            if (group_tags.length === 0) return null;
            return (
              <div key={group.id} className="bulk-tag-group">
                <div className="field-label">{group.name}</div>
                <ul className="bulk-tag-list">
                  {group_tags.map((tag) => {
                    const count = count_with_tag(tag.id);
                    const all_have = count === targets.length;
                    return (
                      <li key={tag.id} className="bulk-tag-row">
                        <span className="bulk-tag-name">
                          {tag.color && <ColorDot color={tag.color} />}
                          {tag.icon ? `${tag.icon} ` : ""}
                          {tag.name}
                          {count > 0 && (
                            <span className="muted small">
                              {" "}
                              ({count}/{targets.length})
                            </span>
                          )}
                        </span>
                        <span className="row-actions">
                          {!all_have && (
                            <button type="button" disabled={busy} onClick={() => void apply_tag(tag, true)}>
                              Add
                            </button>
                          )}
                          {count > 0 && (
                            <button type="button" disabled={busy} onClick={() => void apply_tag(tag, false)}>
                              Remove
                            </button>
                          )}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })}
        </div>
      )}
    </Dialog>
  );
}

export function bulk_tag_dialog({
  targets,
  groups,
  tags,
  on_done,
}: {
  targets: readonly { id: string; tag_ids: readonly string[] }[];
  groups: readonly TagGroup[];
  tags: readonly Tag[];
  on_done?: () => void;
}): void {
  open_dialog((close) => <BulkTagDialog targets={targets} groups={groups} tags={tags} on_close={close} on_done={on_done} />);
}

export function delete_context(context: { id: string; name: string; type?: string }, on_deleted?: () => void): void {
  confirm_dialog({
    title: `Delete ${context.name}?`,
    message: "It goes with everything whose home is beneath it, but for what also sits under a parent elsewhere, and with the conversations nothing else holds. The items stay in their own apps, and History can bring it back without those conversations.",
    confirm_label: "Delete",
    danger: true,
    run: async () => {
      if (await succeeds(() => remove_tree_node_raw(context))) on_deleted?.();
    },
  });
}

// The menu a node shows on a right-click or its More button; Global, the root, can only be renamed.
export function context_menu(context: ContextSummary, on_deleted?: () => void): MenuItem[] {
  const shared: MenuItem[] = [
    { label: "New note beneath", run: () => new_context(context.id) },
    { label: "Notes from another app…", run: () => seed_dialog(context.id === global_context_id ? null : context.id) },
    { label: "New blueprint…", run: () => new_blueprint(context) },
    { label: "New job…", run: () => job_dialog({ context_id: context.id }) },
    { label: "Rename…", run: () => rename_context(context) },
  ];
  if (context.id === global_context_id) return shared;
  return [
    ...shared,
    { label: "Also put under…", run: () => add_parent_dialog(context) },
    { label: context.is_archived ? "Bring back" : "Archive", run: () => void succeeds(() => calls().set_context_archived(context.id, !context.is_archived)) },
    { label: "Delete…", danger: true, separator_before: true, run: () => delete_context(context, on_deleted) },
  ];
}

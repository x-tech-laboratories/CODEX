// Dialogs for creating and editing tag groups, manual tags, rule tags (with a visual condition builder), and picking
// tags for a node or item.

// ── Imports ──────────────────────────────────────────────────────────────────

import { useState } from "react";
import { ColorPicker, Select } from "@x-tech-laboratories/x-app/web/react/controls";
import { Dialog, open_dialog } from "@x-tech-laboratories/x-app/web/react/dialog";
import { EmojiField } from "@x-tech-laboratories/x-app/web/react/emoji_picker";
import { FormRow } from "@x-tech-laboratories/x-app/web/react/layout";
import { Trash2 } from "lucide-react";

const tag_color_swatches = ["#ef4444", "#f97316", "#eab308", "#22c55e", "#14b8a6", "#3b82f6", "#6366f1", "#a855f7", "#ec4899", "#64748b"];

import type { ContextSummary } from "../../shared/contexts/model.ts";
import { empty_tag_rule, type Tag, type TagGroup, type TagRule, type TagRuleCondition, type TagTargetKind } from "../../shared/tags/model.ts";
import { calls, succeeds } from "../api.ts";

// ── Tag group dialog ─────────────────────────────────────────────────────────

export function open_tag_group_dialog(group?: TagGroup): void {
  open_dialog((close) => <TagGroupDialog group={group} on_close={close} />);
}

function TagGroupDialog({ group, on_close }: { group?: TagGroup; on_close: () => void }) {
  const [name, set_name] = useState(group?.name ?? "");
  const [is_rule, set_is_rule] = useState(group?.is_rule ?? false);
  const [is_single_choice, set_is_single_choice] = useState(group?.is_single_choice ?? false);

  const submit = async () => {
    const trimmed = name.trim();
    if (!trimmed) return;
    const ok = group
      ? await succeeds(() => calls().update_tag_group(group.id, trimmed, is_rule, is_single_choice), `Saved ${trimmed}.`)
      : await succeeds(() => calls().add_tag_group(trimmed, is_rule, is_single_choice), `Added ${trimmed}.`);
    if (ok) on_close();
  };

  return (
    <Dialog
      title={group ? "Edit tag group" : "New tag group"}
      on_close={on_close}
      form={{
        submit_label: group ? "Save" : "Add",
        submit_disabled: !name.trim(),
        on_submit: (event) => {
          event.preventDefault();
          void submit();
        },
      }}
      buttons={
        <button type="button" onClick={on_close}>
          Cancel
        </button>
      }
    >
      <FormRow label="Name" id="tag-group-name">
        <input id="tag-group-name" value={name} autoFocus onChange={(event) => set_name(event.target.value)} placeholder="Area, Status, Filters…" />
      </FormRow>
      <label className="check-row">
        <input type="checkbox" checked={is_rule} onChange={(event) => set_is_rule(event.target.checked)} />
        <span>Rule group (tags match automatically by filter rules)</span>
      </label>
      {!is_rule && (
        <label className="check-row">
          <input type="checkbox" checked={is_single_choice} onChange={(event) => set_is_single_choice(event.target.checked)} />
          <span>Single choice (at most one tag from this group per item)</span>
        </label>
      )}
    </Dialog>
  );
}

// ── Tag / rule-tag dialog ────────────────────────────────────────────────────

const condition_kinds: [TagRuleCondition["kind"], string][] = [
  ["kind", "Kind"],
  ["collector", "Source / collector"],
  ["target", "Node or item"],
  ["title", "Title contains"],
  ["uri", "URL contains"],
  ["status", "Status"],
  ["unfiled", "Unfiled"],
  ["tagged", "Has any tag"],
  ["tag", "Has tag"],
  ["group", "Has tag in group"],
  ["context", "In context"],
  ["detail", "Attribute contains"],
  ["has_children", "Has children"],
];

function default_condition(kind: TagRuleCondition["kind"], tags: Tag[], groups: TagGroup[], contexts: ContextSummary[]): TagRuleCondition {
  switch (kind) {
    case "target":
      return { kind: "target", target_kind: "item" };
    case "kind":
      return { kind: "kind", value: "email", matches: true };
    case "collector":
      return { kind: "collector", value: "x-tasks", matches: true };
    case "context":
      return { kind: "context", context_id: contexts[0]?.id ?? "", include_beneath: true, in_context: true };
    case "unfiled":
      return { kind: "unfiled", is_unfiled: true };
    case "status":
      return { kind: "status", value: "", matches: true };
    case "uri":
      return { kind: "uri", text: "", matches: true };
    case "detail":
      return { kind: "detail", key: "", text: "", matches: true };
    case "title":
      return { kind: "title", text: "", matches: true };
    case "has_children":
      return { kind: "has_children", has_children: true };
    case "tag":
      return { kind: "tag", tag_id: tags.find((tag) => tag.rule === null)?.id ?? "", has_tag: true };
    case "group":
      return { kind: "group", group_id: groups.find((group) => !group.is_rule)?.id ?? "", has_tag: true };
    case "tagged":
      return { kind: "tagged", is_tagged: false };
    case "nested":
      return { kind: "nested", match: "any", conditions: [] };
  }
}

export function open_tag_dialog(options: {
  tag?: Tag;
  group_id: string;
  parent_id: string | null;
  is_rule_group: boolean;
  tags: Tag[];
  groups: TagGroup[];
  contexts: ContextSummary[];
}): void {
  open_dialog((close) => <TagDialog {...options} on_close={close} />);
}

function TagDialog({
  tag,
  group_id,
  parent_id,
  is_rule_group,
  tags,
  groups,
  contexts,
  on_close,
}: {
  tag?: Tag;
  group_id: string;
  parent_id: string | null;
  is_rule_group: boolean;
  tags: Tag[];
  groups: TagGroup[];
  contexts: ContextSummary[];
  on_close: () => void;
}) {
  const is_rule = is_rule_group || (tag !== undefined && tag.rule !== null);
  const [name, set_name] = useState(tag?.name ?? "");
  const [icon, set_icon] = useState<string | null>(tag?.icon ?? null);
  const [color, set_color] = useState<string | null>(tag?.color ?? null);
  const [shows_on_rows, set_shows_on_rows] = useState(tag?.shows_on_rows ?? !is_rule);
  const [rule, set_rule] = useState<TagRule>(tag?.rule ?? empty_tag_rule);

  const update_condition = (index: number, next: TagRuleCondition) => {
    set_rule((current) => ({ ...current, conditions: current.conditions.map((item, at) => (at === index ? next : item)) }));
  };

  const remove_condition = (index: number) => {
    set_rule((current) => ({ ...current, conditions: current.conditions.filter((_, at) => at !== index) }));
  };

  const add_condition = () => {
    set_rule((current) => ({ ...current, conditions: [...current.conditions, default_condition("kind", tags, groups, contexts)] }));
  };

  const submit = async () => {
    const trimmed = name.trim();
    if (!trimmed) return;
    const next_rule = is_rule ? rule : null;
    const ok = tag
      ? await succeeds(() => calls().update_tag(tag.id, { name: trimmed, rule: next_rule, color: color || null, icon: icon || null, shows_on_rows }), `Saved ${trimmed}.`)
      : await succeeds(
          () => calls().add_tag({ name: trimmed, group_id, parent_id, rule: next_rule, color: color || null, icon: icon || null, shows_on_rows }),
          `Added ${trimmed}.`,
        );
    if (ok) on_close();
  };

  const plain_tags = tags.filter((each) => each.rule === null);
  const plain_groups = groups.filter((each) => !each.is_rule);

  return (
    <Dialog
      title={tag ? (is_rule ? "Edit rule tag" : "Edit tag") : is_rule ? "New rule tag" : "New tag"}
      on_close={on_close}
      form={{
        submit_label: tag ? "Save" : "Add",
        submit_disabled: !name.trim(),
        on_submit: (event) => {
          event.preventDefault();
          void submit();
        },
      }}
      buttons={
        <button type="button" onClick={on_close}>
          Cancel
        </button>
      }
    >
      <FormRow label="Name" id="tag-name">
        <input id="tag-name" value={name} autoFocus onChange={(event) => set_name(event.target.value)} placeholder="Work, Finance, GitHub Links…" />
      </FormRow>
      <div className="field">
        <span className="field-label">Colour</span>
        <ColorPicker label="Colour" value={color} swatches={tag_color_swatches} on_change={set_color} />
      </div>
      <div className="field">
        <span className="field-label">Icon</span>
        <EmojiField label="Icon" value={icon} on_change={set_icon} />
      </div>
      <label className="check-row">
        <input type="checkbox" checked={shows_on_rows} onChange={(event) => set_shows_on_rows(event.target.checked)} />
        <span>Show chip on rows</span>
      </label>

      {is_rule && (
        <div className="rule-editor">
          <div className="rule-editor-head">
            <Select<"all" | "any">
              label="Match"
              options={[
                ["all", "All conditions"],
                ["any", "Any condition"],
              ]}
              value={rule.match}
              on_change={(match) => set_rule((current) => ({ ...current, match }))}
            />
            <button type="button" onClick={add_condition}>
              Add condition
            </button>
          </div>
          {rule.conditions.length === 0 && <p className="muted small">No conditions — matches everything.</p>}
          {rule.conditions.map((condition, index) => (
            <div key={index} className="rule-condition-row">
              <select
                aria-label="Condition kind"
                value={condition.kind}
                onChange={(event) => update_condition(index, default_condition(event.target.value as TagRuleCondition["kind"], tags, groups, contexts))}
              >
                {condition_kinds.map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>

              {condition.kind === "target" && (
                <select value={condition.target_kind} onChange={(event) => update_condition(index, { ...condition, target_kind: event.target.value as TagTargetKind })}>
                  <option value="item">Filed item</option>
                  <option value="node">Context node</option>
                </select>
              )}

              {(condition.kind === "kind" || condition.kind === "collector" || condition.kind === "status") && (
                <>
                  <select value={condition.matches ? "is" : "not"} onChange={(event) => update_condition(index, { ...condition, matches: event.target.value === "is" })}>
                    <option value="is">is</option>
                    <option value="not">is not</option>
                  </select>
                  <input value={condition.value} onChange={(event) => update_condition(index, { ...condition, value: event.target.value })} placeholder="value" />
                </>
              )}

              {(condition.kind === "title" || condition.kind === "uri") && (
                <>
                  <select value={condition.matches ? "yes" : "no"} onChange={(event) => update_condition(index, { ...condition, matches: event.target.value === "yes" })}>
                    <option value="yes">contains</option>
                    <option value="no">does not contain</option>
                  </select>
                  <input value={condition.text} onChange={(event) => update_condition(index, { ...condition, text: event.target.value })} placeholder="text" />
                </>
              )}

              {condition.kind === "detail" && (
                <>
                  <input value={condition.key} onChange={(event) => update_condition(index, { ...condition, key: event.target.value })} placeholder="key (e.g. from)" />
                  <input value={condition.text} onChange={(event) => update_condition(index, { ...condition, text: event.target.value })} placeholder="contains" />
                </>
              )}

              {condition.kind === "unfiled" && (
                <select value={condition.is_unfiled ? "yes" : "no"} onChange={(event) => update_condition(index, { ...condition, is_unfiled: event.target.value === "yes" })}>
                  <option value="yes">is unfiled</option>
                  <option value="no">is filed</option>
                </select>
              )}

              {condition.kind === "tagged" && (
                <select value={condition.is_tagged ? "yes" : "no"} onChange={(event) => update_condition(index, { ...condition, is_tagged: event.target.value === "yes" })}>
                  <option value="yes">has any tag</option>
                  <option value="no">has no tags</option>
                </select>
              )}

              {condition.kind === "has_children" && (
                <select value={condition.has_children ? "yes" : "no"} onChange={(event) => update_condition(index, { ...condition, has_children: event.target.value === "yes" })}>
                  <option value="yes">has children</option>
                  <option value="no">has no children</option>
                </select>
              )}

              {condition.kind === "tag" && (
                <>
                  <select value={condition.has_tag ? "yes" : "no"} onChange={(event) => update_condition(index, { ...condition, has_tag: event.target.value === "yes" })}>
                    <option value="yes">has</option>
                    <option value="no">lacks</option>
                  </select>
                  <select value={condition.tag_id} onChange={(event) => update_condition(index, { ...condition, tag_id: event.target.value })}>
                    {plain_tags.map((each) => (
                      <option key={each.id} value={each.id}>
                        {each.name}
                      </option>
                    ))}
                  </select>
                </>
              )}

              {condition.kind === "group" && (
                <>
                  <select value={condition.has_tag ? "yes" : "no"} onChange={(event) => update_condition(index, { ...condition, has_tag: event.target.value === "yes" })}>
                    <option value="yes">has</option>
                    <option value="no">lacks</option>
                  </select>
                  <select value={condition.group_id} onChange={(event) => update_condition(index, { ...condition, group_id: event.target.value })}>
                    {plain_groups.map((each) => (
                      <option key={each.id} value={each.id}>
                        {each.name}
                      </option>
                    ))}
                  </select>
                </>
              )}

              {condition.kind === "context" && (
                <>
                  <select value={condition.in_context ? "yes" : "no"} onChange={(event) => update_condition(index, { ...condition, in_context: event.target.value === "yes" })}>
                    <option value="yes">is in</option>
                    <option value="no">is not in</option>
                  </select>
                  <select value={condition.context_id} onChange={(event) => update_condition(index, { ...condition, context_id: event.target.value })}>
                    {contexts.map((each) => (
                      <option key={each.id} value={each.id}>
                        {each.name}
                      </option>
                    ))}
                  </select>
                </>
              )}

              <button type="button" className="icon" aria-label="Remove condition" onClick={() => remove_condition(index)}>
                <Trash2 size={14} />
              </button>
            </div>
          ))}
        </div>
      )}
    </Dialog>
  );
}

// ── Tag picker dialog (for tagging any node or item) ─────────────────────────

export function open_tag_picker_dialog(options: {
  target_kind: TagTargetKind;
  target_id: string;
  title: string;
  groups: TagGroup[];
  tags: Tag[];
  current_tag_ids: string[];
}): void {
  open_dialog((close) => <TagPickerDialog {...options} on_close={close} />);
}

function TagPickerDialog({
  target_kind,
  target_id,
  title,
  groups,
  tags,
  current_tag_ids,
  on_close,
}: {
  target_kind: TagTargetKind;
  target_id: string;
  title: string;
  groups: TagGroup[];
  tags: Tag[];
  current_tag_ids: string[];
  on_close: () => void;
}) {
  const [selected, set_selected] = useState<Set<string>>(() => new Set(current_tag_ids));
  const plain_groups = groups.filter((group) => !group.is_rule);

  const toggle = async (tag: Tag, group: TagGroup) => {
    const has = selected.has(tag.id);
    if (has) {
      const ok = await succeeds(() => calls().untag_target(target_kind, target_id, tag.id));
      if (ok) {
        set_selected((prev) => {
          const next = new Set(prev);
          next.delete(tag.id);
          return next;
        });
      }
      return;
    }
    const ok = await succeeds(() => calls().tag_target(target_kind, target_id, tag.id));
    if (ok) {
      set_selected((prev) => {
        const next = new Set(prev);
        if (group.is_single_choice) {
          for (const sibling of tags) if (sibling.group_id === group.id) next.delete(sibling.id);
        }
        next.add(tag.id);
        return next;
      });
    }
  };

  return (
    <Dialog
      title="Tags"
      subtitle={title}
      on_close={on_close}
      buttons={
        <button type="button" onClick={on_close}>
          Done
        </button>
      }
    >
      {plain_groups.length === 0 ? (
        <p className="muted">No manual tag groups yet. Create a tag group in the sidebar first.</p>
      ) : (
        <div className="tag-picker-groups">
          {plain_groups.map((group) => {
            const group_tags = tags.filter((tag) => tag.group_id === group.id && tag.rule === null);
            return (
              <div key={group.id} className="tag-picker-group">
                <div className="field-label">
                  {group.name}
                  {group.is_single_choice ? " · one" : ""}
                </div>
                {group_tags.length === 0 ? (
                  <p className="muted small">No tags in this group.</p>
                ) : (
                  <div className="tag-picker-list">
                    {group_tags.map((tag) => (
                      <label key={tag.id} className="check-row">
                        <input type="checkbox" checked={selected.has(tag.id)} onChange={() => void toggle(tag, group)} />
                        <span>
                          {tag.icon ? `${tag.icon} ` : ""}
                          {tag.name}
                        </span>
                      </label>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </Dialog>
  );
}

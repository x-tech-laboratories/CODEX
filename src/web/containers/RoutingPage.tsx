// Central ordered routing rules, dry-run preview, pending move approvals, and container node creation.

// ── Imports ──────────────────────────────────────────────────────────────────

import { useState } from "react";
import { Dialog, open_dialog } from "@x-tech-laboratories/x-app/web/react/dialog";
import { FormRow, PageHeading } from "@x-tech-laboratories/x-app/web/react/layout";
import { ArrowDown, ArrowUp, Check, Eye, FolderPlus, Pencil, Play, Plus, Trash2, X } from "lucide-react";

import {
  container_roles,
  type ContainerRole,
  type ContainerSummary,
  type RoutingActionPreview,
  type RoutingConflictPolicy,
  type RoutingRule,
  type RoutingRuleMode,
} from "../../shared/containers/model.ts";
import type { ContextSummary } from "../../shared/contexts/model.ts";
import { empty_tag_rule, type Tag, type TagGroup, type TagRule } from "../../shared/tags/model.ts";
import { calls, succeeds, use_data } from "../api.ts";
import { TagRuleEditor } from "../tags/TagDialogs.tsx";

// ── Dialogs ──────────────────────────────────────────────────────────────────

function NewContainerDialog({ contexts, on_close }: { contexts: ContextSummary[]; on_close: () => void }) {
  const [name, set_name] = useState("");
  const [parent_id, set_parent_id] = useState("");
  const [role, set_role] = useState<ContainerRole>("area");

  const submit = async () => {
    const trimmed = name.trim();
    if (!trimmed) return;
    const ok = await succeeds(() => calls().add_container(trimmed, parent_id || null, role), `Created container ${trimmed}.`);
    if (ok) on_close();
  };

  return (
    <Dialog
      title="New container node"
      on_close={on_close}
      form={{
        submit_label: "Create",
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
      <FormRow label="Name" id="container-name">
        <input id="container-name" value={name} autoFocus onChange={(event) => set_name(event.target.value)} placeholder="Fun, Finances, Projects…" />
      </FormRow>
      <FormRow label="Role" id="container-role">
        <select id="container-role" value={role} onChange={(event) => set_role(event.target.value as ContainerRole)}>
          {container_roles.map((each) => (
            <option key={each} value={each}>
              {each}
            </option>
          ))}
        </select>
      </FormRow>
      <FormRow label="Parent node" id="container-parent">
        <select id="container-parent" value={parent_id} onChange={(event) => set_parent_id(event.target.value)}>
          <option value="">Global (root)</option>
          {contexts.map((ctx) => (
            <option key={ctx.id} value={ctx.id}>
              {ctx.name}
            </option>
          ))}
        </select>
      </FormRow>
    </Dialog>
  );
}

function RuleDialog({
  rule,
  containers,
  tags,
  groups,
  contexts,
  on_close,
}: {
  rule?: RoutingRule;
  containers: ContainerSummary[];
  tags: Tag[];
  groups: TagGroup[];
  contexts: ContextSummary[];
  on_close: () => void;
}) {
  const [name, set_name] = useState(rule?.name ?? "");
  const [target_node_id, set_target_node_id] = useState(rule?.target_node_id ?? containers[0]?.id ?? "");
  const [mode, set_mode] = useState<RoutingRuleMode>(rule?.mode ?? "preview");
  const [sync_external, set_sync_external] = useState(rule?.sync_external ?? true);
  const [enabled, set_enabled] = useState(rule?.enabled ?? true);
  const [condition, set_condition] = useState<TagRule>(rule?.condition ?? empty_tag_rule);

  const submit = async () => {
    const trimmed = name.trim();
    if (!trimmed || !target_node_id) return;
    const ok = rule
      ? await succeeds(
          () => calls().update_routing_rule(rule.id, { name: trimmed, target_node_id, mode, sync_external, enabled, condition }),
          `Saved ${trimmed}.`,
        )
      : await succeeds(
          () => calls().add_routing_rule({ name: trimmed, target_node_id, mode, sync_external, enabled, condition }),
          `Added ${trimmed}.`,
        );
    if (ok) on_close();
  };

  return (
    <Dialog
      title={rule ? "Edit routing rule" : "New routing rule"}
      on_close={on_close}
      form={{
        submit_label: rule ? "Save" : "Add",
        submit_disabled: !name.trim() || !target_node_id,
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
      <FormRow label="Rule name" id="routing-rule-name">
        <input id="routing-rule-name" value={name} autoFocus onChange={(event) => set_name(event.target.value)} placeholder="YouTube bookmarks → Fun" />
      </FormRow>
      <FormRow label="Target container" id="routing-rule-target">
        <select id="routing-rule-target" value={target_node_id} onChange={(event) => set_target_node_id(event.target.value)}>
          {containers.map((container) => (
            <option key={container.id} value={container.id}>
              {container.name}
            </option>
          ))}
        </select>
      </FormRow>
      <FormRow label="Apply mode" id="routing-rule-mode">
        <select id="routing-rule-mode" value={mode} onChange={(event) => set_mode(event.target.value as RoutingRuleMode)}>
          <option value="preview">Preview (queue moves for review)</option>
          <option value="auto">Auto (apply immediately)</option>
        </select>
      </FormRow>
      <label className="check-row">
        <input type="checkbox" checked={sync_external} onChange={(event) => set_sync_external(event.target.checked)} />
        <span>Also move item in bound external app container</span>
      </label>
      <label className="check-row">
        <input type="checkbox" checked={enabled} onChange={(event) => set_enabled(event.target.checked)} />
        <span>Enabled</span>
      </label>
      <TagRuleEditor rule={condition} on_change={set_condition} tags={tags} groups={groups} contexts={contexts} />
    </Dialog>
  );
}

// ── Page ─────────────────────────────────────────────────────────────────────

export function RoutingPage() {
  const loaded = use_data(async (api) => {
    const [containers, rules, pending, settings, tags, groups, contexts] = await Promise.all([
      api.list_containers(),
      api.list_routing_rules(),
      api.list_pending_moves("pending"),
      api.get_settings(),
      api.list_tags(),
      api.list_tag_groups(),
      api.list_contexts(false),
    ]);
    return { containers, rules, pending, settings, tags, groups, contexts };
  });

  const [preview_results, set_preview_results] = useState<RoutingActionPreview[] | null>(null);
  const [preview_label, set_preview_label] = useState("");

  const data = loaded.data;
  const containers = data?.containers ?? [];
  const rules = data?.rules ?? [];
  const pending = data?.pending ?? [];
  const tags = data?.tags ?? [];
  const groups = data?.groups ?? [];
  const contexts = data?.contexts ?? [];
  const conflict_policy: RoutingConflictPolicy = data?.settings?.routing_conflict_policy === "priority" ? "priority" : "pause_for_review";
  const containers_by_id = new Map(containers.map((each) => [each.id, each]));
  const rules_by_id = new Map(rules.map((each) => [each.id, each]));

  const run_preview = async (rule?: RoutingRule) => {
    const results = await calls().preview_routing(rule ? { rule_id: rule.id } : {});
    set_preview_label(rule ? `Preview: ${rule.name}` : "Preview: All enabled rules");
    set_preview_results(results);
  };

  return (
    <div className="page stack gap-md">
      <PageHeading
        title="Container Routing"
        actions={
          <div className="row gap-sm">
            <label className="row gap-xs">
              <span className="muted small">Single-home conflicts</span>
              <select
                aria-label="Conflict policy"
                value={conflict_policy}
                onChange={(event) =>
                  void succeeds(() => calls().set_setting("routing_conflict_policy", event.target.value), "Updated conflict policy.")
                }
              >
                <option value="pause_for_review">Pause for review</option>
                <option value="priority">Ordered priority</option>
              </select>
            </label>
            <button type="button" onClick={() => open_dialog((close) => <NewContainerDialog contexts={contexts} on_close={close} />)}>
              <FolderPlus size={14} /> New container
            </button>
            <button
              type="button"
              disabled={containers.length === 0}
              onClick={() => open_dialog((close) => <RuleDialog containers={containers} tags={tags} groups={groups} contexts={contexts} on_close={close} />)}
            >
              <Plus size={14} /> Add rule
            </button>
            <button type="button" onClick={() => void run_preview()}>
              <Eye size={14} /> Preview all
            </button>
            <button type="button" className="primary" onClick={() => void succeeds(() => calls().run_routing({}), "Routing pass complete.")}>
              <Play size={14} /> Run now
            </button>
          </div>
        }
      />

      {containers.length === 0 && (
        <p className="muted">Create a container node first, bind it to external app folders or groups, then add routing rules here.</p>
      )}

      <section className="stack gap-sm">
        <h3>Ordered Routing Rules ({rules.length})</h3>
        {rules.length === 0 ? (
          <p className="muted small">No routing rules yet.</p>
        ) : (
          <div className="stack gap-xs">
            {rules.map((rule, index) => {
              const target = containers_by_id.get(rule.target_node_id);
              return (
                <div key={rule.id} className="row gap-sm card">
                  <span className="muted small">#{index + 1}</span>
                  <input
                    type="checkbox"
                    aria-label={`Enable ${rule.name}`}
                    checked={rule.enabled}
                    onChange={(event) => void succeeds(() => calls().update_routing_rule(rule.id, { enabled: event.target.checked }))}
                  />
                  <strong>{rule.name}</strong>
                  <span className="muted">→</span>
                  <a href={`#/context/${encodeURIComponent(rule.target_node_id)}`}>{target?.name ?? rule.target_node_id}</a>
                  <span className="pill">{rule.mode === "auto" ? "Auto" : "Preview"}</span>
                  {rule.sync_external && <span className="muted small">sync external</span>}
                  <div className="row gap-xs" style={{ marginLeft: "auto" }}>
                    <button
                      type="button"
                      className="icon"
                      aria-label={`Move ${rule.name} up`}
                      disabled={index === 0}
                      onClick={() => void succeeds(() => calls().move_routing_rule(rule.id, index - 1))}
                    >
                      <ArrowUp size={14} />
                    </button>
                    <button
                      type="button"
                      className="icon"
                      aria-label={`Move ${rule.name} down`}
                      disabled={index === rules.length - 1}
                      onClick={() => void succeeds(() => calls().move_routing_rule(rule.id, index + 1))}
                    >
                      <ArrowDown size={14} />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void succeeds(
                          () => calls().update_routing_rule(rule.id, { mode: rule.mode === "auto" ? "preview" : "auto" }),
                          rule.mode === "auto" ? "Switched to Preview." : "Switched to Auto.",
                        )
                      }
                    >
                      {rule.mode === "auto" ? "Switch to Preview" : "Switch to Auto"}
                    </button>
                    <button type="button" onClick={() => void run_preview(rule)}>
                      <Eye size={14} /> Preview
                    </button>
                    <button
                      type="button"
                      className="icon"
                      aria-label={`Edit ${rule.name}`}
                      onClick={() =>
                        open_dialog((close) => <RuleDialog rule={rule} containers={containers} tags={tags} groups={groups} contexts={contexts} on_close={close} />)
                      }
                    >
                      <Pencil size={14} />
                    </button>
                    <button
                      type="button"
                      className="icon"
                      aria-label={`Delete ${rule.name}`}
                      onClick={() => void succeeds(() => calls().remove_routing_rule(rule.id), `Deleted ${rule.name}.`)}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {preview_results !== null && (
        <section className="stack gap-sm card">
          <div className="row gap-sm">
            <h3>
              {preview_label} ({preview_results.length})
            </h3>
            <button type="button" className="icon" aria-label="Close preview" style={{ marginLeft: "auto" }} onClick={() => set_preview_results(null)}>
              <X size={14} />
            </button>
          </div>
          {preview_results.length === 0 ? (
            <p className="muted small">No items would be moved.</p>
          ) : (
            <div className="stack gap-xs">
              {preview_results.map((item) => (
                <div key={`${item.item_id}:${item.rule_id}`} className="row gap-sm">
                  <span className="pill">{item.action}</span>
                  <span>{item.item_title}</span>
                  <span className="muted">→</span>
                  <strong>{item.target_node_name}</strong>
                  {item.external_target && (
                    <span className="muted small">
                      ({item.external_target.collector}: {item.external_target.label})
                    </span>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      <section className="stack gap-sm">
        <h3>Pending Moves ({pending.length})</h3>
        {pending.length === 0 ? (
          <p className="muted small">No pending moves or conflicts.</p>
        ) : (
          <div className="stack gap-xs">
            {pending.map((move) => (
              <div key={move.id} className="row gap-sm card">
                <span className="pill">{move.reason === "conflict" ? "Conflict" : "Preview"}</span>
                <span>{move.item_title}</span>
                <span className="muted">→</span>
                <strong>{move.target_node_name}</strong>
                <span className="muted small">via {move.rule_name}</span>
                {move.external_label && (
                  <span className="muted small">
                    ({move.collector}: {move.external_label})
                  </span>
                )}
                {move.reason === "conflict" && move.competing_rule_ids.length > 1 && (
                  <span className="muted small">
                    competing: {move.competing_rule_ids.map((id) => rules_by_id.get(id)?.name ?? id).join(", ")}
                  </span>
                )}
                <div className="row gap-xs" style={{ marginLeft: "auto" }}>
                  <button type="button" className="primary" onClick={() => void succeeds(() => calls().approve_pending_move(move.id), "Applied move.")}>
                    <Check size={14} /> Approve
                  </button>
                  <button type="button" onClick={() => void succeeds(() => calls().dismiss_pending_move(move.id), "Dismissed move.")}>
                    <X size={14} /> Dismiss
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

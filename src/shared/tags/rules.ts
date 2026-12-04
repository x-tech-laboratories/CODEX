// Pure evaluation and validation of TagRule predicates over normalized nodes and items, shared between sidebar rule
// tags and future rule-based organizer plugins.

// ── Imports ──────────────────────────────────────────────────────────────────

import { global_context_id } from "../contexts/model.ts";
import { tag_holders, tag_target_kinds, type Tag, type TagHolder, type TagRule, type TagRuleCondition, type TagTargetKind } from "./model.ts";

// ── Subject ──────────────────────────────────────────────────────────────────

// A normalized view of a node or item that rule conditions evaluate against.
export interface RuleSubject {
  target_kind: TagTargetKind;
  id: string;
  title: string;
  // Entry type for a node (such as "note"), or item kind for an item (such as "email" or "bookmark").
  kind: string;
  // Collector id for an item (such as "x-tasks"); empty string for a node.
  collector: string;
  status: string;
  uri: string;
  detail: Record<string, string>;
  // Direct parent context ids (home + clones for a node; filed context ids for an item).
  parent_ids: string[];
  // All ancestor context ids above this subject (excluding itself).
  ancestor_ids: string[];
  // Tag ids assigned directly to this subject.
  tag_ids: string[];
  // Tag ids inherited from ancestor contexts above this subject.
  inherited_tag_ids: string[];
  // Whether this subject has child nodes or filed items beneath it.
  has_children: boolean;
}

// ── Tag tree helpers ─────────────────────────────────────────────────────────

// A tag's id together with every descendant tag's id beneath it; guards against cycles.
export function tag_subtree_ids(tag_id: string, tags: readonly Tag[]): Set<string> {
  const result = new Set<string>([tag_id]);
  const children_by_parent = new Map<string, string[]>();
  for (const tag of tags) {
    if (!tag.parent_id) continue;
    const list = children_by_parent.get(tag.parent_id);
    if (list) list.push(tag.id);
    else children_by_parent.set(tag.parent_id, [tag.id]);
  }
  const stack = [tag_id];
  while (stack.length > 0) {
    const current = stack.pop()!;
    for (const child_id of children_by_parent.get(current) ?? []) {
      if (result.has(child_id)) continue;
      result.add(child_id);
      stack.push(child_id);
    }
  }
  return result;
}

// ── Matching ─────────────────────────────────────────────────────────────────

function held_tag_ids(held_by: TagHolder | undefined, subject: RuleSubject): Set<string> {
  if (held_by === "self") return new Set(subject.tag_ids);
  if (held_by === "above") return new Set(subject.inherited_tag_ids);
  return new Set([...subject.tag_ids, ...subject.inherited_tag_ids]);
}

function includes_ci(haystack: string, needle: string): boolean {
  const trimmed = needle.trim().toLowerCase();
  if (!trimmed) return true;
  return haystack.toLowerCase().includes(trimmed);
}

function equals_ci(left: string, right: string): boolean {
  return left.trim().toLowerCase() === right.trim().toLowerCase();
}

export function condition_holds(condition: TagRuleCondition, subject: RuleSubject, tags: readonly Tag[]): boolean {
  switch (condition.kind) {
    case "target":
      return subject.target_kind === condition.target_kind;
    case "kind":
      return equals_ci(subject.kind, condition.value) === condition.matches;
    case "collector":
      return equals_ci(subject.collector, condition.value) === condition.matches;
    case "context": {
      const direct = subject.parent_ids.includes(condition.context_id);
      const beneath = condition.include_beneath && subject.ancestor_ids.includes(condition.context_id);
      return (direct || beneath) === condition.in_context;
    }
    case "unfiled": {
      const non_global = subject.parent_ids.filter((id) => id !== global_context_id);
      return (non_global.length === 0) === condition.is_unfiled;
    }
    case "status":
      return equals_ci(subject.status, condition.value) === condition.matches;
    case "uri":
      return includes_ci(subject.uri, condition.text) === condition.matches;
    case "detail": {
      const value = subject.detail[condition.key] ?? "";
      const has_match = condition.text.trim() === "" ? value.length > 0 : includes_ci(value, condition.text);
      return has_match === condition.matches;
    }
    case "title":
      return includes_ci(subject.title, condition.text) === condition.matches;
    case "has_children":
      return subject.has_children === condition.has_children;
    case "tag": {
      const held = held_tag_ids(condition.held_by, subject);
      const has_tag = [...tag_subtree_ids(condition.tag_id, tags)].some((id) => held.has(id));
      return has_tag === condition.has_tag;
    }
    case "group": {
      const held = held_tag_ids(condition.held_by, subject);
      const has_tag = tags.some((tag) => tag.group_id === condition.group_id && held.has(tag.id));
      return has_tag === condition.has_tag;
    }
    case "tagged":
      return (held_tag_ids(condition.held_by, subject).size > 0) === condition.is_tagged;
    case "nested":
      return rule_matches(condition, subject, tags);
  }
}

export function rule_matches(rule: TagRule, subject: RuleSubject, tags: readonly Tag[]): boolean {
  if (rule.conditions.length === 0) return true;
  const holds = (condition: TagRuleCondition) => condition_holds(condition, subject, tags);
  return rule.match === "all" ? rule.conditions.every(holds) : rule.conditions.some(holds);
}

// ── Validation ───────────────────────────────────────────────────────────────

function is_record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function check_holder(value: unknown): TagHolder | undefined {
  if (value === undefined) return undefined;
  if (typeof value === "string" && (tag_holders as readonly string[]).includes(value)) return value as TagHolder;
  throw new Error(`Invalid tag holder "${String(value)}".`);
}

function check_boolean(value: unknown, field: string): boolean {
  if (typeof value !== "boolean") throw new Error(`Rule condition field "${field}" must be a boolean.`);
  return value;
}

function check_string(value: unknown, field: string): string {
  if (typeof value !== "string") throw new Error(`Rule condition field "${field}" must be a string.`);
  return value;
}

function validate_condition(raw: unknown, depth: number): TagRuleCondition {
  if (depth > 16) throw new Error("Tag rule nesting is too deep.");
  if (!is_record(raw) || typeof raw.kind !== "string") throw new Error("Each rule condition must be an object with a kind.");
  switch (raw.kind) {
    case "target": {
      const target_kind = check_string(raw.target_kind, "target_kind");
      if (!(tag_target_kinds as readonly string[]).includes(target_kind)) throw new Error(`Invalid target_kind "${target_kind}".`);
      return { kind: "target", target_kind: target_kind as TagTargetKind };
    }
    case "kind":
      return { kind: "kind", value: check_string(raw.value, "value"), matches: check_boolean(raw.matches, "matches") };
    case "collector":
      return { kind: "collector", value: check_string(raw.value, "value"), matches: check_boolean(raw.matches, "matches") };
    case "context":
      return {
        kind: "context",
        context_id: check_string(raw.context_id, "context_id"),
        include_beneath: check_boolean(raw.include_beneath, "include_beneath"),
        in_context: check_boolean(raw.in_context, "in_context"),
      };
    case "unfiled":
      return { kind: "unfiled", is_unfiled: check_boolean(raw.is_unfiled, "is_unfiled") };
    case "status":
      return { kind: "status", value: check_string(raw.value, "value"), matches: check_boolean(raw.matches, "matches") };
    case "uri":
      return { kind: "uri", text: check_string(raw.text, "text"), matches: check_boolean(raw.matches, "matches") };
    case "detail":
      return { kind: "detail", key: check_string(raw.key, "key"), text: check_string(raw.text, "text"), matches: check_boolean(raw.matches, "matches") };
    case "title":
      return { kind: "title", text: check_string(raw.text, "text"), matches: check_boolean(raw.matches, "matches") };
    case "has_children":
      return { kind: "has_children", has_children: check_boolean(raw.has_children, "has_children") };
    case "tag": {
      const held_by = check_holder(raw.held_by);
      return { kind: "tag", tag_id: check_string(raw.tag_id, "tag_id"), has_tag: check_boolean(raw.has_tag, "has_tag"), ...(held_by ? { held_by } : {}) };
    }
    case "group": {
      const held_by = check_holder(raw.held_by);
      return { kind: "group", group_id: check_string(raw.group_id, "group_id"), has_tag: check_boolean(raw.has_tag, "has_tag"), ...(held_by ? { held_by } : {}) };
    }
    case "tagged": {
      const held_by = check_holder(raw.held_by);
      return { kind: "tagged", is_tagged: check_boolean(raw.is_tagged, "is_tagged"), ...(held_by ? { held_by } : {}) };
    }
    case "nested": {
      const nested = validate_rule_at(raw, depth + 1);
      return { kind: "nested", ...nested };
    }
    default:
      throw new Error(`Unknown rule condition kind "${raw.kind}".`);
  }
}

function validate_rule_at(raw: unknown, depth: number): TagRule {
  if (!is_record(raw)) throw new Error("A tag rule must be an object.");
  if (raw.match !== "all" && raw.match !== "any") throw new Error('A tag rule\'s match must be "all" or "any".');
  if (!Array.isArray(raw.conditions)) throw new Error("A tag rule's conditions must be an array.");
  return {
    match: raw.match,
    conditions: raw.conditions.map((condition) => validate_condition(condition, depth)),
  };
}

export function validate_tag_rule(raw: unknown): TagRule {
  return validate_rule_at(raw, 0);
}

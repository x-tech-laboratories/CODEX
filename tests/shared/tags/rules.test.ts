import { describe, expect, it } from "vitest";

import { global_context_id } from "../../../src/shared/contexts/model.ts";
import type { Tag, TagRule } from "../../../src/shared/tags/model.ts";
import { condition_holds, rule_matches, tag_subtree_ids, validate_tag_rule, type RuleSubject } from "../../../src/shared/tags/rules.ts";

function make_tag(overrides: Partial<Tag> & { id: string; group_id: string }): Tag {
  return {
    name: overrides.id,
    created_at: "2026-01-01T00:00:00.000Z",
    parent_id: null,
    position: 1,
    rule: null,
    color: null,
    icon: null,
    shows_on_rows: true,
    ...overrides,
  };
}

function make_subject(overrides: Partial<RuleSubject> = {}): RuleSubject {
  return {
    target_kind: "item",
    id: "email:1",
    title: "Q1 Tax Invoice",
    kind: "email",
    collector: "email",
    status: "unread",
    uri: "https://mail.example.org/msg/1",
    detail: { from: "billing@acme.example", subject: "Invoice #42" },
    parent_ids: ["ctx-finances"],
    ancestor_ids: ["ctx-finances", "ctx-life", global_context_id],
    tag_ids: ["tag-tax"],
    inherited_tag_ids: ["tag-work"],
    has_children: false,
    ...overrides,
  };
}

describe("tag_subtree_ids", () => {
  it("returns the tag and all nested descendants, guarding against cycles", () => {
    const tags: Tag[] = [
      make_tag({ id: "a", group_id: "g1", parent_id: null }),
      make_tag({ id: "b", group_id: "g1", parent_id: "a" }),
      make_tag({ id: "c", group_id: "g1", parent_id: "b" }),
      make_tag({ id: "d", group_id: "g1", parent_id: "c" }),
      // Artificial cycle back to b.
      make_tag({ id: "b2", group_id: "g1", parent_id: "d" }),
    ];
    tags[1] = { ...tags[1]!, parent_id: "b2" };

    expect([...tag_subtree_ids("a", tags)].sort()).toEqual(["a"]);
    expect([...tag_subtree_ids("b", tags)].sort()).toEqual(["b", "b2", "c", "d"]);
  });
});

describe("rule_matches and condition_holds", () => {
  const tags: Tag[] = [
    make_tag({ id: "tag-area", group_id: "area" }),
    make_tag({ id: "tag-work", group_id: "area", parent_id: "tag-area" }),
    make_tag({ id: "tag-finance", group_id: "topic" }),
    make_tag({ id: "tag-tax", group_id: "topic", parent_id: "tag-finance" }),
  ];

  it("matches every subject when a rule has no conditions", () => {
    expect(rule_matches({ match: "all", conditions: [] }, make_subject(), tags)).toBe(true);
    expect(rule_matches({ match: "any", conditions: [] }, make_subject(), tags)).toBe(true);
  });

  it("evaluates target, kind, collector, status, uri, detail, title and has_children conditions", () => {
    const subject = make_subject();

    expect(condition_holds({ kind: "target", target_kind: "item" }, subject, tags)).toBe(true);
    expect(condition_holds({ kind: "target", target_kind: "node" }, subject, tags)).toBe(false);

    expect(condition_holds({ kind: "kind", value: "EMAIL", matches: true }, subject, tags)).toBe(true);
    expect(condition_holds({ kind: "kind", value: "bookmark", matches: false }, subject, tags)).toBe(true);

    expect(condition_holds({ kind: "collector", value: "email", matches: true }, subject, tags)).toBe(true);
    expect(condition_holds({ kind: "collector", value: "x-tasks", matches: false }, subject, tags)).toBe(true);

    expect(condition_holds({ kind: "status", value: "unread", matches: true }, subject, tags)).toBe(true);
    expect(condition_holds({ kind: "status", value: "done", matches: true }, subject, tags)).toBe(false);

    expect(condition_holds({ kind: "uri", text: "mail.example.org", matches: true }, subject, tags)).toBe(true);
    expect(condition_holds({ kind: "uri", text: "", matches: true }, subject, tags)).toBe(true);
    expect(condition_holds({ kind: "uri", text: "github.com", matches: false }, subject, tags)).toBe(true);

    expect(condition_holds({ kind: "detail", key: "from", text: "acme", matches: true }, subject, tags)).toBe(true);
    expect(condition_holds({ kind: "detail", key: "from", text: "", matches: true }, subject, tags)).toBe(true);
    expect(condition_holds({ kind: "detail", key: "missing_key", text: "", matches: false }, subject, tags)).toBe(true);

    expect(condition_holds({ kind: "title", text: "invoice", matches: true }, subject, tags)).toBe(true);
    expect(condition_holds({ kind: "title", text: "recipe", matches: true }, subject, tags)).toBe(false);

    expect(condition_holds({ kind: "has_children", has_children: false }, subject, tags)).toBe(true);
    expect(condition_holds({ kind: "has_children", has_children: true }, make_subject({ has_children: true }), tags)).toBe(true);
  });

  it("evaluates context and unfiled conditions", () => {
    const subject = make_subject();

    expect(condition_holds({ kind: "context", context_id: "ctx-finances", include_beneath: false, in_context: true }, subject, tags)).toBe(true);
    expect(condition_holds({ kind: "context", context_id: "ctx-life", include_beneath: false, in_context: true }, subject, tags)).toBe(false);
    expect(condition_holds({ kind: "context", context_id: "ctx-life", include_beneath: true, in_context: true }, subject, tags)).toBe(true);
    expect(condition_holds({ kind: "context", context_id: "ctx-other", include_beneath: true, in_context: false }, subject, tags)).toBe(true);

    expect(condition_holds({ kind: "unfiled", is_unfiled: false }, subject, tags)).toBe(true);
    expect(condition_holds({ kind: "unfiled", is_unfiled: true }, make_subject({ parent_ids: [global_context_id] }), tags)).toBe(true);
    expect(condition_holds({ kind: "unfiled", is_unfiled: true }, make_subject({ parent_ids: [] }), tags)).toBe(true);
  });

  it("evaluates tag, group and tagged conditions across self, above and self_or_above with tag subtrees", () => {
    const subject = make_subject({ tag_ids: ["tag-tax"], inherited_tag_ids: ["tag-work"] });

    // Subtree match: tag-finance includes child tag-tax.
    expect(condition_holds({ kind: "tag", tag_id: "tag-finance", has_tag: true }, subject, tags)).toBe(true);
    expect(condition_holds({ kind: "tag", tag_id: "tag-area", has_tag: true, held_by: "above" }, subject, tags)).toBe(true);
    expect(condition_holds({ kind: "tag", tag_id: "tag-area", has_tag: false, held_by: "self" }, subject, tags)).toBe(true);
    expect(condition_holds({ kind: "tag", tag_id: "tag-tax", has_tag: false, held_by: "above" }, subject, tags)).toBe(true);

    expect(condition_holds({ kind: "group", group_id: "topic", has_tag: true, held_by: "self" }, subject, tags)).toBe(true);
    expect(condition_holds({ kind: "group", group_id: "area", has_tag: true, held_by: "self_or_above" }, subject, tags)).toBe(true);
    expect(condition_holds({ kind: "group", group_id: "area", has_tag: false, held_by: "self" }, subject, tags)).toBe(true);

    expect(condition_holds({ kind: "tagged", is_tagged: true }, subject, tags)).toBe(true);
    expect(condition_holds({ kind: "tagged", is_tagged: false }, make_subject({ tag_ids: [], inherited_tag_ids: [] }), tags)).toBe(true);
  });

  it("evaluates nested all/any rules", () => {
    const rule: TagRule = {
      match: "all",
      conditions: [
        { kind: "target", target_kind: "item" },
        {
          kind: "nested",
          match: "any",
          conditions: [
            { kind: "kind", value: "bookmark", matches: true },
            { kind: "detail", key: "subject", text: "invoice", matches: true },
          ],
        },
      ],
    };

    expect(rule_matches(rule, make_subject(), tags)).toBe(true);
    expect(rule_matches(rule, make_subject({ detail: { subject: "hello" } }), tags)).toBe(false);
  });
});

describe("validate_tag_rule", () => {
  it("accepts every valid condition kind including nested rules", () => {
    const valid: TagRule = {
      match: "all",
      conditions: [
        { kind: "target", target_kind: "node" },
        { kind: "kind", value: "note", matches: true },
        { kind: "collector", value: "trilium", matches: false },
        { kind: "context", context_id: "c1", include_beneath: true, in_context: true },
        { kind: "unfiled", is_unfiled: false },
        { kind: "status", value: "accepted", matches: true },
        { kind: "uri", text: "https://", matches: true },
        { kind: "detail", key: "author", text: "alice", matches: true },
        { kind: "title", text: "plan", matches: true },
        { kind: "has_children", has_children: true },
        { kind: "tag", tag_id: "t1", has_tag: true, held_by: "self" },
        { kind: "group", group_id: "g1", has_tag: false, held_by: "above" },
        { kind: "tagged", is_tagged: true },
        { kind: "nested", match: "any", conditions: [{ kind: "unfiled", is_unfiled: true }] },
      ],
    };
    expect(validate_tag_rule(valid)).toEqual(valid);
  });

  it("rejects malformed rules, unknown kinds, invalid enums and excessive nesting", () => {
    expect(() => validate_tag_rule(null)).toThrow();
    expect(() => validate_tag_rule({ match: "xor", conditions: [] })).toThrow();
    expect(() => validate_tag_rule({ match: "all", conditions: "nope" })).toThrow();
    expect(() => validate_tag_rule({ match: "all", conditions: [null] })).toThrow();
    expect(() => validate_tag_rule({ match: "all", conditions: [{ kind: "mystery" }] })).toThrow();
    expect(() => validate_tag_rule({ match: "all", conditions: [{ kind: "target", target_kind: "bogus" }] })).toThrow();
    expect(() => validate_tag_rule({ match: "all", conditions: [{ kind: "tag", tag_id: "t1", has_tag: true, held_by: "bad" }] })).toThrow();
    expect(() => validate_tag_rule({ match: "all", conditions: [{ kind: "title", text: 123, matches: true }] })).toThrow();
    expect(() => validate_tag_rule({ match: "all", conditions: [{ kind: "unfiled", is_unfiled: "yes" }] })).toThrow();

    let deep: Record<string, unknown> = { kind: "nested", match: "all", conditions: [] };
    for (let i = 0; i < 18; i++) deep = { kind: "nested", match: "all", conditions: [deep] };
    expect(() => validate_tag_rule({ match: "all", conditions: [deep] })).toThrow(/too deep/i);
  });
});

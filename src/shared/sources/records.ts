// The apps read over REST before they became connections, as the older item_sources setting kept them, with their tokens
// hidden from everything that reads settings and kept when a hidden one comes back, until the connections take them in.

// ── Imports ──────────────────────────────────────────────────────────────────

import { hidden_secret } from "@x-tech-laboratories/x-app/plugins";

import type { SourceKind } from "./model.ts";

// ── Reading ──────────────────────────────────────────────────────────────────

// One app as the older setting kept it.
export interface LegacyItemSource {
  id: string;
  name: string;
  address: string;
  token: string;
  kinds: SourceKind[];
}

const text_of = (value: unknown) => (typeof value === "string" ? value : "");

export function kinds_of(value: unknown): SourceKind[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((each) => typeof each?.kind === "string")
    .map((each) => ({ kind: String(each.kind), label: text_of(each.label) || String(each.kind), ...(each.has_text === true ? { has_text: true } : {}) }));
}

// The list as stored, anything malformed left out.
export function source_records(value: unknown): LegacyItemSource[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((each) => each && typeof each === "object" && typeof each.id === "string" && each.id !== "")
    .map((each) => ({ id: each.id, name: text_of(each.name) || each.id, address: text_of(each.address), token: text_of(each.token), kinds: kinds_of(each.kinds) }));
}

// Where an app on the Application Standard answers MCP, from the address its API answered at.
export function mcp_address_of(address: string): string {
  return `${address.trim().replace(/\/+$/, "")}/api/mcp`;
}

// ── Secrets ──────────────────────────────────────────────────────────────────

// The list with every token that is set replaced by the hidden mark, for the page and other programs to read.
export function hide_tokens(value: unknown): unknown {
  return Array.isArray(value) ? value.map((each) => (each && typeof each === "object" && typeof each.token === "string" && each.token !== "" ? { ...each, token: hidden_secret } : each)) : value;
}

// A list sent back with hidden tokens keeps the tokens stored for the same apps.
export function keep_tokens(stored: unknown, incoming: unknown): unknown {
  if (!Array.isArray(incoming)) return incoming;
  const tokens = new Map(source_records(stored).map((source) => [source.id, source.token]));
  return incoming.map((each) => (each && typeof each === "object" && each.token === hidden_secret ? { ...each, token: tokens.get(each.id) ?? "" } : each));
}

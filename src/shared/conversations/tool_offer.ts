// What a run offers its engine: CODEX's offered calls with their schemas, the core set for a small window, the tool
// plugins' tools, and the specialists that stand for groups of them.

// ── Imports ───────────────────────────────────────────────────────────────

import { input_schema, type JsonSchema } from "@x-tech-laboratories/x-app/api_spec";
import { untrusted_block } from "@x-tech-laboratories/x-app/untrusted_text";
import type { EngineTools, ToolDefinition } from "../engines/engine.ts";
import { linking_guidance_of } from "../guidance/store.ts";
import { core_tools, hidden_from_engines, is_offered, offered_api } from "../policy/policy.ts";
import { set_mood_brief, set_mood_tool } from "../mood/mood.ts";
import { open_page_brief, open_page_tool } from "./navigation.ts";
import { local_screen, may_send, type Screen } from "../privacy/screen.ts";
import { tool_source_of } from "../tools/model.ts";
import { type OpenedTool } from "../collectors/tool_plugins.ts";
import { ask_definition, collector_groups, collector_read_calls, linked_keys, own_groups, specialist_groups, type SpecialistGroup } from "./specialist_groups.ts";
import { fill, prompts } from "../prompts/prompts.ts";
import { read_result_tool } from "./results.ts";
import { memory_tools } from "./memory_tools.ts";
import { earlier_description, earlier_name, earlier_params } from "./replay.ts";
import type { ToolContext } from "./tools.ts";

// ── Descriptions ──────────────────────────────────────────────────────────

// A schema without its fields' descriptions, for the core set's brief definitions.
function brief_schema(schema: JsonSchema): JsonSchema {
  const brief: JsonSchema = {};
  for (const [key, value] of Object.entries(schema)) {
    if (key === "description") continue;
    if (key === "properties" && value && typeof value === "object") brief[key] = Object.fromEntries(Object.entries(value as Record<string, JsonSchema>).map(([name, field]) => [name, brief_schema(field)]));
    else if (key === "items" && value && typeof value === "object" && !Array.isArray(value)) brief[key] = brief_schema(value as JsonSchema);
    else brief[key] = value;
  }
  return brief;
}

// A call's schema without the collector it reads, for a source app's specialist, whose collector is bound.
function without_collector(schema: JsonSchema): JsonSchema {
  const properties = { ...(schema.properties as Record<string, JsonSchema> | undefined) };
  delete properties.collector;
  const required = Array.isArray(schema.required) ? (schema.required as string[]).filter((name) => name !== "collector") : undefined;
  return { ...schema, properties, ...(required ? { required } : {}) };
}

// The first sentence of a description, for a brief one.
function first_sentence(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  const end = flat.search(/[.:;](\s|$)/);
  return end > 0 ? `${flat.slice(0, end)}.` : flat;
}

// The reads of the tree the run keeps for itself when CODEX's calls go to specialists, so a plain read of the tree
// needs no specialist.
export const direct_tree_reads: ReadonlySet<string> = new Set(["list_nodes", "list_node_items", "get_node_path"]);

// The longest description a plugin tool is shown with, and in the core set.
export const longest_tool_description = 1000;
const longest_brief_description = 120;

export function clipped(text: string, most: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > most ? `${flat.slice(0, most - 1)}…` : flat;
}

// A plugin tool as the engine is shown it: its plugin's description, fenced as outside data unless the plugin's author
// wrote it, then what it does that the user cares about.
function plugin_description(tool: OpenedTool, most: number): string {
  const said = clipped(tool.tool.description, most) || "No description.";
  const described = tool.own_words ? said : `${tool.label} describes it, in its own words:\n${untrusted_block(said)}`;
  const facts = [tool.tool.changes ? "It changes something, so it may wait for the user's approval." : "", tool.tool.sends_outside ? "It sends its arguments outside this computer." : ""].filter(Boolean);
  return [`From the ${tool.label} plugin. ${described}`, ...facts].join(" ");
}

// A plugin tool's call in plain words for the user deciding on it, such as: Use the Web plugin's web_fetch with url “…”.
export function plugin_tool_summary(tool: Pick<OpenedTool, "label" | "tool">, given: Record<string, unknown>): string {
  const parts = Object.entries(given).map(([key, value]) => `${key} ${typeof value === "string" ? `“${clipped(value, 160)}”` : clipped(JSON.stringify(value) ?? "", 160)}`);
  return `Use the ${tool.label} plugin's ${tool.tool.name}${parts.length > 0 ? ` with ${parts.join(", ")}` : ""}.`;
}

// The plugin tools offered, as a line for the instructions: what they are, and what never to send through them.
export function plugin_tools_part(tools: OpenedTool[], asks = false): string {
  if (tools.length === 0) return "";
  const lines = [prompts.plugins.fenced];
  if (asks) lines.push(prompts.plugins.asks);
  const outside = tools.filter((tool) => tool.tool.sends_outside);
  if (outside.length > 0) lines.push(fill(prompts.plugins.sends_outside, { names: outside.map((tool) => tool.name).join(", ") }));
  return lines.join("\n");
}

// list_earlier_messages as a run offers it: the store's call for the run's own conversation.
export const earlier_tool: ToolDefinition = { name: earlier_name, description: earlier_description, parameters: input_schema({ description: earlier_description, params: earlier_params }) };

const earlier_brief = "Reads the messages folded into the summary word for word, by words or page.";

// ── Offer ─────────────────────────────────────────────────────────────────

// What a run offers its engine, and what each name stands for when called.
export interface ToolOffer {
  screen: Screen;
  plugin_tools: Map<string, OpenedTool>;
  asks: Map<string, SpecialistGroup>;
  offered: (name: string) => boolean;
  definitions: ToolDefinition[];
  core?: ToolDefinition[];
  specialists?: NonNullable<EngineTools["specialists"]>;
}

// What a run offers its engine: every definition, the core set for a small window, the specialists standing for
// groups of tools when its engine uses them, and what each name stands for when called.
export function offer_tools(context: ToolContext): ToolOffer {
  const { only } = context;
  const offered = (name: string) => is_offered(name) && (!only || only.has(name));
  const screen = (context.screen ??= local_screen());
  // A hosted engine is not offered a plugin's tools when what they give back would be withheld from it.
  const plugin_tools = new Map(
    (context.plugin_tools ?? []).filter((tool) => tool.enabled && (!only || only.has(tool.name)) && may_send(screen, tool_source_of(tool.key))).map((tool) => [tool.name, tool]),
  );
  const bound = context.bound_collector;
  const definitions = [
    ...Object.entries(offered_api)
      .filter(([name]) => (only ? only.has(name) : !hidden_from_engines.has(name)))
      .map(([name, spec]) => ({ name, description: spec.description, parameters: bound !== undefined && collector_read_calls.has(name) ? without_collector(input_schema(spec)) : input_schema(spec) })),
    ...(!only || only.has(set_mood_tool.name) ? [{ name: set_mood_tool.name, description: set_mood_tool.description, parameters: set_mood_tool.parameters as JsonSchema }] : []),
    ...(context.presence === "conversation" && (!only || only.has(open_page_tool.name)) ? [{ name: open_page_tool.name, description: open_page_tool.description, parameters: open_page_tool.parameters as JsonSchema }] : []),
    ...(context.own_tools ?? []).map((tool) => ({ name: tool.name, description: tool.description, parameters: tool.parameters })),
    ...[...plugin_tools.values()].map((tool) => ({ name: tool.name, description: plugin_description(tool, longest_tool_description), parameters: tool.tool.parameters })),
    ...(context.task_list ? memory_tools.map((tool) => ({ name: tool.name, description: tool.description, parameters: tool.parameters })) : []),
    ...(context.earlier ? [earlier_tool] : []),
    read_result_tool,
  ];
  // Each part of CODEX's own calls behind one ask_ tool, each plugin's tools behind another and each source app's read
  // calls, with the tools of the MCP server linked to it, behind a third kind, which the engine offers in their place
  // when its Specialists setting says; a hosted engine gets none for a source it may not be sent. A run offered few
  // calls keeps CODEX's own as they are.
  const taken = new Set<string>();
  const sendable = (context.collectors ?? []).filter((source) => may_send(screen, source.id));
  const linked = linked_keys(sendable);
  const plugin_groups = context.specialists ? specialist_groups([...plugin_tools.values()].filter((tool) => !linked.has(tool.key)), taken) : [];
  const source_groups = context.specialists ? collector_groups(sendable, offered, taken, [...plugin_tools.values()]) : [];
  // The tree and memory specialists are given the user's guidance on how information is linked together and used, whole.
  const linking = linking_guidance_of(context.database(), context.context_id ?? null);
  const codex_groups = context.specialists && !only ? own_groups(offered, source_groups.length > 0 ? collector_read_calls : new Set(), { tree: linking, memory: linking }) : [];
  const groups = [...codex_groups, ...plugin_groups, ...source_groups];
  const asks = new Map(groups.map((group) => [group.name, group]));
  const own_moved = new Set(codex_groups.flatMap((group) => group.own!.calls));
  // What the ask_ tools stand for: CODEX's own calls, the plugin tools, and the collector read calls once any source app
  // has a specialist.
  const moved = (name: string) => (own_moved.has(name) && !direct_tree_reads.has(name)) || plugin_tools.has(name) || (source_groups.length > 0 && collector_read_calls.has(name));
  // A specialist's calls, briefly described, for a small window; any other run offered few calls gets them fully
  // described, which the core set would not shorten much.
  const brief = (definition: ToolDefinition): ToolDefinition => {
    const tool = plugin_tools.get(definition.name);
    const description = tool ? plugin_description(tool, longest_brief_description) : (core_tools[definition.name] ?? first_sentence(definition.description));
    return { name: definition.name, description, parameters: brief_schema(definition.parameters) };
  };
  const core = only
    ? context.max_calls_here !== undefined
      ? definitions.map((definition) => (definition.name === read_result_tool.name ? definition : brief(definition)))
      : undefined
    : [
        ...Object.entries(core_tools)
          .filter(([name]) => is_offered(name))
          .map(([name, description]) => ({ name, description, parameters: brief_schema(input_schema(offered_api[name]!)) })),
        { name: set_mood_tool.name, description: set_mood_brief, parameters: brief_schema(set_mood_tool.parameters as JsonSchema) },
        ...(context.presence === "conversation" ? [{ name: open_page_tool.name, description: open_page_brief, parameters: brief_schema(open_page_tool.parameters as JsonSchema) }] : []),
        ...(context.task_list ? memory_tools.map((tool) => ({ name: tool.name, description: tool.brief, parameters: brief_schema(tool.parameters) })) : []),
        ...(context.earlier ? [{ ...earlier_tool, description: earlier_brief, parameters: brief_schema(earlier_tool.parameters) }] : []),
        read_result_tool,
        ...[...plugin_tools.values()]
          .filter((tool) => tool.small)
          .map((tool) => ({ name: tool.name, description: plugin_description(tool, longest_brief_description), parameters: brief_schema(tool.tool.parameters) })),
      ];
  // A source app's ask says to have what it finds added by the contexts' specialist when that has add_item.
  const adder = codex_groups.find((group) => group.own!.calls.includes("add_item"))?.name ?? "";
  const ask_definitions = groups.map((group) => ask_definition(group, adder));
  const specialists =
    groups.length > 0
      ? {
          definitions: [...definitions.filter((definition) => !moved(definition.name)), ...ask_definitions],
          ...(core ? { core: [...core.filter((definition) => !moved(definition.name)), ...ask_definitions] } : {}),
          delegated: definitions.filter((definition) => moved(definition.name)),
        }
      : undefined;
  return { screen, plugin_tools, asks, offered, definitions, ...(core ? { core } : {}), ...(specialists ? { specialists } : {}) };
}

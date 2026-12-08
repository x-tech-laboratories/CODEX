// The tools a run hands its engine: CODEX's own calls under the action policy, the plugins' tools, the specialists
// that stand for groups of them, and working memory, each use screened and recorded.

// ── Imports ──────────────────────────────────────────────────────────────────

import { type JsonSchema } from "@x-tech-laboratories/x-app/api_spec";
import type { SqlDatabase } from "@x-tech-laboratories/x-app/sql";

import { open_plugin_host } from "../collectors/host.ts";
import { plugin_guidance_by_source } from "../guidance/store.ts";
import type { EngineTools } from "../engines/engine.ts";
import { type Presence } from "../policy/policy.ts";
import type { ProposalRead } from "../policy/model.ts";
import { type Screen } from "../privacy/screen.ts";
import { namespace_mark } from "../tools/model.ts";
import { type OpenedTool } from "../collectors/tool_plugins.ts";
import type { AssistantHost } from "./host.ts";
import { own_collectors } from "./instructions.ts";
import { declarations } from "../declared/current.ts";
import { mcp_key_of } from "../mcp/model.ts";
import { read_servers } from "../mcp/records.ts";
import { collector_of_source } from "../sources/model.ts";
import type { PageTarget, ToolCallRecord } from "./model.ts";
import type { Boundary } from "./replay.ts";
import { guidance_part, specialist_groups, type CollectorSource } from "./specialist_groups.ts";
import { shortened_guidance, type SpecialistHost } from "./specialists.ts";
import { type KeptResults } from "./results.ts";
import { ask_fixed_chars, call_from_engine, start_tool_run } from "./tool_calls.ts";
import { clipped, offer_tools } from "./tool_offer.ts";
import { fill, prompts } from "../prompts/prompts.ts";

// ── Tools ────────────────────────────────────────────────────────────────────

// What a run's tools need: where the store is, who is present, and what the run has read so far.
export interface ToolContext {
  database: () => SqlDatabase;
  call: AssistantHost["call"];
  conversation_id: string;
  // The open context, whose guidance its specialists are given; Global when left out.
  context_id?: string | null;
  presence: Presence;
  // Set once the run read text from a source not marked trusted; from then on every change asks first.
  has_outside_content: boolean;
  // What the engine may be sent of each source, and what it was; left out, a local engine with no source marked.
  screen?: Screen;
  // The engine and model answering, which what it writes or proposes records as its maker.
  maker?: { engine: string; model: string };
  // The user's message the run answers and the run's id, which its proposals carry as evidence.
  asked_by?: string;
  run_id?: string;
  // What the run has read so far, each read by its tool call, which a proposal carries as evidence.
  reads?: ProposalRead[];
  // The sources whose items its instructions listed, which a proposal names as what it came from.
  instruction_sources?: string[];
  // The only calls this run is offered, for a task that needs few; every offered call when left out.
  only?: ReadonlySet<string>;
  // The tool plugins' tools turned on, each run through the same wrapper as CODEX's own calls.
  plugin_tools?: OpenedTool[];
  // Stops a plugin tool's call when the run is stopped.
  signal?: AbortSignal;
  // The engine's label, which the hosted log names beside each use of a tool that sends outside.
  engine_label?: string;
  // Called when open_page navigates the main UI beside this conversation.
  on_navigate?: (target: PageTarget) => void;
  // Tools of the run's own, handled by the task that started it rather than as CODEX's calls, such as a research run's
  // saving of a finding; each changes nothing of the user's, so it runs at once.
  own_tools?: RunTool[];
  // Set for a run built to hold no private data, so its tools that send outside are never refused for what it read.
  reads_nothing_private?: boolean;
  // The most calls to the tool plugins' tools in this run, its specialists' included; left out, no limit.
  max_plugin_calls?: number;
  // The tool plugin calls made so far, shared with the run's specialists so the limit counts them all.
  used?: { plugin_calls: number };
  // The most plugin tool calls in this run alone, for a specialist's; left out, no limit beyond max_plugin_calls.
  max_calls_here?: number;
  // Set for a run whose tool plugins may each go to a specialist: what asking one needs. A specialist's own tools
  // leave it out, so a specialist never asks another.
  specialists?: SpecialistHost;
  // The source apps the run may read, each of which may go to a specialist of its own beside the tool plugins'.
  collectors?: CollectorSource[];
  // Set for a source app's specialist: the collector every read call it makes reads, whatever it names.
  bound_collector?: string;
  // Hears what the policy made of each call, in order, so it can be kept with the call; gives back the call's id.
  on_decided?: (name: string, record: Pick<ToolCallRecord, "outcome" | "applied_by" | "proposal_id" | "undo">, call_id?: string) => string | void;
  // Each call's whole result by call id, for read_tool_result; a specialist's context has its own.
  results?: KeptResults;
  // Set once a specialist's call was refused for its limit of tool calls.
  hit_call_limit?: boolean;
  // Set for a run that keeps the conversation's working memory, offered the calls that change it and reminded of it
  // after each call; a specialist's leaves it out.
  task_list?: boolean;
  // Optional working-memory task id scoping a specialist to its assigned step and subtree.
  task_scope?: string;
  // Set for a run whose conversation's oldest messages were folded into the summary it reads: the last message folded,
  // which list_earlier_messages reads up to, through the run's screen; a specialist's leaves it out.
  earlier?: Boundary;
}

// A tool of a run's own: what the engine is shown, and what it does, answering in words.
export interface RunTool {
  name: string;
  description: string;
  parameters: JsonSchema;
  call(given: Record<string, unknown>, run: { run_id: string; conversation_id: string }): { text: string; is_error: boolean };
}

// The sources whose content the run has read so far, by collector id, for what it keeps.
export function read_sources(screen: Screen): string[] {
  return [...screen.included.keys()].sort();
}

// CODEX's offered calls as tools, each call through the policy: reads run, changes run, wait or are refused by level.
// The core set is the same calls, fewer and briefly described, for a model with a small window. The tool plugins'
// tools turned on come after, through the same wrapper; the core set takes only those the user offers small models.
export function engine_tools(context: ToolContext): EngineTools {
  const offer = offer_tools(context);
  const state = start_tool_run(context, offer);
  return {
    definitions: offer.definitions,
    ...(offer.core ? { core: offer.core } : {}),
    ...(offer.specialists ? { specialists: offer.specialists } : {}),
    call: (name, given, engine_call_id) => call_from_engine(state, name, given, engine_call_id),
    ...(offer.specialists ? { fixed_chars: (name: string, window_size: number) => ask_fixed_chars(state, name, window_size) } : {}),
  };
}

// ── Sources ──────────────────────────────────────────────────────────────────

// The source apps running that a run may read, each with its plugin's description and the guidance for its specialist
// that applies in the open context; CODEX's own conversations, blueprints and findings are not source apps.
export async function open_collector_sources(database: SqlDatabase, context_id: string | null = null, screen?: Screen, sources?: Set<string>): Promise<CollectorSource[]> {
  const host = await open_plugin_host(database);
  const descriptions = new Map(host.list().map((status) => [status.manifest.id, status.manifest.description ?? ""]));
  const guidance = plugin_guidance_by_source(database, context_id, screen, sources);
  // The MCP server the configuration links to each collector, by the server's collector field alone, and each
  // connection that answers the item calls to its own collector.
  const linked = new Map([
    ...declarations().mcp_servers.flatMap((server) => (server.collector ? [[server.collector, mcp_key_of(server.id)] as const] : [])),
    ...read_servers(database).flatMap((server) => (server.kinds !== undefined ? [[collector_of_source(server.id), mcp_key_of(server.id)] as const] : [])),
  ]);
  return host
    .providers("collector")
    .filter(({ id, value }) => !own_collectors.has(id) && (value.search || value.resolve || value.read || value.feeds))
    .map(({ id, plugin_id, value }) => ({
      id,
      label: value.label,
      // An app the item calls read shares its plugin with every other, so the plugin's description says nothing of it.
      description: value.marked_alone ? "" : (descriptions.get(plugin_id) ?? ""),
      own_words: value.own_words === true,
      can_search: value.search !== undefined,
      can_resolve: value.resolve !== undefined,
      can_read: value.read !== undefined,
      can_follow: value.feeds !== undefined,
      guidance: { own: value.guidance?.trim() ?? "", own_words: value.own_words === true, user: guidance[id] ?? "" },
      ...(linked.has(id) ? { tools_key: linked.get(id)! } : {}),
    }));
}

// The user's guidance on how information is linked together and used, then that of the tool plugins and source apps
// offered, each shortened, for the run's instructions.
export function run_guidance_part(plugin_tools: OpenedTool[], sources: CollectorSource[], linking = ""): string {
  const plugins = specialist_groups(plugin_tools).map((group) => ({ label: group.label, where: `tools named ${group.tools[0]!.name.split(namespace_mark)[0]}${namespace_mark}…`, guidance: group.guidance }));
  const linked = linking.trim() ? fill(prompts.guidance.linking_short, { guidance: clipped(linking, shortened_guidance) }) : "";
  return [linked, guidance_part([...plugins, ...sources.map((source) => ({ label: source.label, where: `the source app ${source.id}`, guidance: source.guidance }))])].filter(Boolean).join("\n");
}

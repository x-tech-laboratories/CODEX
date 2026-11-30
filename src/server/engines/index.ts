// The bundled engine plugins, Anthropic and any OpenAI-compatible endpoint, both on the one direct loop. They need
// Node for their SDKs and for the key command, so they run where the store does: the server or the desktop daemon.

// ── Imports ──────────────────────────────────────────────────────────────────

import { list_endpoint_models } from "@x-tech-laboratories/x-app/endpoint_models";
import { is_local_endpoint } from "@x-tech-laboratories/x-app/endpoints";
import { define_plugin, type SettingValues } from "@x-tech-laboratories/x-app/plugins";

import type { ContextPlugin, ContextPluginApi } from "../../shared/collectors/host.ts";
import { direct_defaults, history_room, run_direct, type ChatModel, type DirectOptions } from "../../shared/engines/direct.ts";
import type { Engine, EngineEvent, EngineRequest, ModelListing, SpecialistSet, ToolSet } from "../../shared/engines/engine.ts";
import { anthropic_engine_id, anthropic_manifest, openai_engine_id, openai_manifest } from "../../shared/engines/manifests.ts";
import { AnthropicModel } from "./anthropic.ts";
import { explain_failure, key_command_failure } from "./errors.ts";
import { OpenAiModel } from "./openai.ts";
import { plugin_key, read_secret, type SecretReader } from "./secret_command.ts";

// ── Engines ──────────────────────────────────────────────────────────────────

// How each engine reaches its model, given the plugin's settings and the key its command printed.
export type ModelMaker = (settings: SettingValues, api_key: string) => ChatModel;

export const make_anthropic: ModelMaker = (settings, api_key) => new AnthropicModel({ model: String(settings.model ?? ""), api_key });

export const make_openai: ModelMaker = (settings, api_key) => new OpenAiModel({ endpoint: String(settings.endpoint ?? "").trim(), model: String(settings.model ?? ""), api_key });

// How an engine lists the models its endpoint offers, given its settings and its key.
export type ModelLister = (settings: SettingValues, api_key: string, signal: AbortSignal) => Promise<ModelListing>;

export const list_openai_models: ModelLister = (settings, api_key, signal) =>
  list_endpoint_models(String(settings.endpoint ?? "").trim() || default_endpoints["OpenAI-compatible"]!, api_key, signal);

// The models an engine's endpoint offers, its key read as for a run; a key that cannot be read is no list.
export async function listed_models(plugin_id: string, values: SettingValues, list: ModelLister, read: SecretReader, signal: AbortSignal): Promise<ModelListing> {
  let api_key: string;
  try {
    api_key = await plugin_key(plugin_id, String(values.api_key_command ?? ""), read);
  } catch (error) {
    return { models: [], problem: key_command_failure(error).message };
  }
  const listing = await list(values, api_key, signal);
  return api_key.length < 4 ? listing : { ...listing, problem: listing.problem.split(api_key).join("[hidden]") };
}

// Anthropic is always hosted; an OpenAI-compatible endpoint is local when its host is loopback or a private address.
export const anthropic_is_local = (): boolean => false;

export const openai_is_local = (settings: SettingValues): boolean => is_local_endpoint(String(settings.endpoint ?? ""));

// Where each engine's endpoint is when its settings name none.
export const default_endpoints: Record<string, string> = { Anthropic: "https://api.anthropic.com", "OpenAI-compatible": "https://api.openai.com/v1" };

function tool_set_of(value: unknown): ToolSet {
  return value === "core" || value === "all" ? value : "auto";
}

export function specialists_of(value: unknown): SpecialistSet {
  return value === "on" || value === "off" ? value : "auto";
}

// Text ending in the first characters of the key, as a call still being written can, with that start hidden too.
function hide_key_start(text: string, api_key: string): string {
  for (let size = Math.min(api_key.length - 1, text.length); size >= 4; size -= 1) if (text.endsWith(api_key.slice(0, size))) return `${text.slice(0, -size)}[hidden]`;
  return text;
}

// An error event, or a call being written, with every copy of the key taken out, should a provider or the model quote it back.
export function without_key(event: EngineEvent, api_key: string): EngineEvent {
  if (api_key.length < 4) return event;
  const hide = (text: string) => text.split(api_key).join("[hidden]");
  if (event.type === "tool_call_writing") return { ...event, arguments: hide_key_start(hide(event.arguments), api_key) };
  if (event.type !== "error") return event;
  return { ...event, message: hide(event.message), ...(event.detail === undefined ? {} : { detail: hide(event.detail) }) };
}

// How many calls a plan may have running at once on a hosted engine.
export const hosted_concurrent_calls = 4;

// An engine on the direct loop whose key is read afresh for each run and dropped with it.
export function direct_engine(
  label: string,
  settings: () => SettingValues,
  make: ModelMaker,
  read: SecretReader = read_secret,
  is_local: (settings: SettingValues) => boolean = () => false,
  plugin_id = "",
  list?: ModelLister,
): Engine {
  const model = () => String(settings().model ?? "").trim();
  // The loop's options from the plugin's settings now; failures are explained with where the engine is.
  const options_of = (values: SettingValues): DirectOptions => {
    const endpoint = String(values.endpoint ?? "").trim();
    const where = { endpoint, default_endpoint: default_endpoints[label] ?? "", model: model() };
    return {
      ...direct_defaults,
      context_size: Number(values.context_size) || direct_defaults.context_size,
      tool_set: tool_set_of(values.tool_set),
      specialists: specialists_of(values.specialists),
      calibration_key: `${label}\n${endpoint}\n${model()}`,
      explain: (error: unknown) => explain_failure(error, where),
    };
  };
  return {
    label,
    model,
    is_local: () => is_local(settings()),
    // A hosted engine takes several calls at once; a model on this computer or the user's network takes one.
    concurrent_calls: () => (is_local(settings()) ? 1 : hosted_concurrent_calls),
    context_tokens: () => Number(settings().context_size) || direct_defaults.context_size,
    ...(list ? { list_models: (signal: AbortSignal) => listed_models(plugin_id, settings(), list, read, signal) } : {}),
    history_room: (request) => history_room(request, options_of(settings())),
    async *run(request: EngineRequest, signal: AbortSignal): AsyncGenerator<EngineEvent> {
      const values = settings();
      if (!model()) {
        yield { type: "error", message: `Set the ${label} engine's model under Settings → Assistant → Engine.` };
        return;
      }
      let api_key: string;
      try {
        api_key = await plugin_key(plugin_id, String(values.api_key_command ?? ""), read);
      } catch (error) {
        yield { type: "error", ...key_command_failure(error) };
        return;
      }
      for await (const event of run_direct(make(values, api_key), request, signal, options_of(values))) yield without_key(event, api_key);
    },
  };
}

// ── Plugins ──────────────────────────────────────────────────────────────────

export function anthropic_plugin(make: ModelMaker = make_anthropic, read?: SecretReader): ContextPlugin {
  return define_plugin<ContextPluginApi>({
    ...anthropic_manifest,
    start: (context) => context.provide("engine", anthropic_engine_id, direct_engine("Anthropic", () => context.settings(), make, read, anthropic_is_local, anthropic_manifest.id)),
  });
}

export function openai_plugin(make: ModelMaker = make_openai, read?: SecretReader, list: ModelLister = list_openai_models): ContextPlugin {
  return define_plugin<ContextPluginApi>({
    ...openai_manifest,
    start: (context) => context.provide("engine", openai_engine_id, direct_engine("OpenAI-compatible", () => context.settings(), make, read, openai_is_local, openai_manifest.id, list)),
  });
}

export const engine_plugins: ContextPlugin[] = [anthropic_plugin(), openai_plugin()];

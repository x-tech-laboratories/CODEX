// The bundled embedder: any OpenAI-compatible embeddings endpoint, Ollama's on this computer unless changed. It needs
// Node for the key command, so it runs where the store does: the server or the desktop daemon.

// ── Imports ──────────────────────────────────────────────────────────────────

import { embeddings_client, type EmbeddingsSettings } from "@x-tech-laboratories/x-app/embeddings";
import { define_plugin, type SettingValues } from "@x-tech-laboratories/x-app/plugins";

import type { ContextPlugin, ContextPluginApi } from "../../shared/collectors/host.ts";
import type { Embedder } from "../../shared/embedders/embedder.ts";
import { openai_embedder_id, openai_embeddings_manifest } from "../../shared/embedders/manifests.ts";
import { plugin_key, read_secret, type SecretReader } from "../engines/secret_command.ts";

// ── Embedder ─────────────────────────────────────────────────────────────────

function embeddings_settings(settings: SettingValues): EmbeddingsSettings {
  return { endpoint: String(settings.endpoint ?? ""), model: String(settings.model ?? ""), dimensions: Number(settings.dimensions) || 0, query_prefix: String(settings.query_prefix ?? "") };
}

// An embedder on the endpoint the settings name, its key read afresh for each call and dropped with it.
export function openai_embedder(settings: () => SettingValues, read: SecretReader = read_secret): Embedder {
  const client = embeddings_client(() => embeddings_settings(settings()), {
    api_key: () => plugin_key(openai_embeddings_manifest.id, String(settings().api_key_command ?? ""), read),
    words: { settings: "Settings → Index", key_name: "API key command", rate_limit_advice: "Indexing tries again later." },
  });
  return { label: "OpenAI-compatible embeddings", ...client };
}

export function openai_embedder_plugin(read?: SecretReader): ContextPlugin {
  return define_plugin<ContextPluginApi>({
    ...openai_embeddings_manifest,
    start: (context) => context.provide("embedder", openai_embedder_id, openai_embedder(() => context.settings(), read)),
  });
}

export const embedder_plugins: ContextPlugin[] = [openai_embedder_plugin()];

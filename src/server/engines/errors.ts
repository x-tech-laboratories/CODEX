// The failures a user meets when an engine cannot answer or its key cannot be read, put in plain words through X-App's
// endpoint explanations, in CODEX's settings and advice.

// ── Imports ──────────────────────────────────────────────────────────────────

import { explain_endpoint_failure, hide_keys, type EndpointWhere, type PlainError } from "@x-tech-laboratories/x-app/endpoints";

import { DeclaredKeyFailure } from "./secret_command.ts";

// ── Where ────────────────────────────────────────────────────────────────────

export interface EngineWhere {
  // The engine's endpoint, empty for the provider's own.
  endpoint: string;
  // The provider's own address, used when the endpoint is empty.
  default_endpoint: string;
  model: string;
}

// ── Explaining ───────────────────────────────────────────────────────────────

const engine_words: Omit<EndpointWhere, "endpoint" | "default_endpoint" | "model"> = {
  label: "engine",
  settings: "Settings → Assistant → Engine",
  key_name: "API key command",
  serves: "chat completions",
  retry: "send again",
  rate_limit_advice: "Wait a minute and send again, or check the account's quota.",
  overflow_advice: "Raise the engine's context size under Settings → Assistant → Engine (and on the model's server), or start a new conversation.",
};

// The SDKs' error classes keep the name "Error", so their class is told by its constructor too.
function is_model_refusal(error: unknown): boolean {
  const given = error as { name?: unknown; constructor?: { name?: unknown } } | null;
  return given?.name === "ModelRefused" || given?.constructor?.name === "ModelRefused";
}

// A failure reaching or asking the engine in plain words, with the raw text as its detail.
export function explain_failure(error: unknown, where: EngineWhere): PlainError {
  // A refusal is already said in plain words by the model's own adapter.
  if (is_model_refusal(error)) return { message: hide_keys(error instanceof Error ? error.message : String(error)) };
  return explain_endpoint_failure(error, { ...engine_words, ...where });
}

// A key command that failed, said without anything it printed.
export function key_command_failure(error: unknown): PlainError {
  const detail = error instanceof Error ? error.message : String(error);
  if (error instanceof DeclaredKeyFailure) return { message: "The API key file this computer's configuration names could not be read, so no key could be sent.", detail };
  return { message: "The API key command failed, so no key could be read. Run it in a terminal to see why, then send again.", detail };
}

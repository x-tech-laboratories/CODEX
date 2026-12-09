export interface CodexClientConfig {
  server_url: string;
  token?: string;
}

export interface SseEvent {
  event: string;
  data: unknown;
}

export function normalize_server_url(raw: unknown): string;
export function codex_call(
  config: CodexClientConfig,
  method: string,
  args?: unknown[],
  fetch_impl?: typeof globalThis.fetch,
): Promise<unknown>;
export function read_sse_stream(body: ReadableStream<Uint8Array>, on_event: (event: SseEvent) => void): Promise<void>;
export function stream_codex_events(
  config: CodexClientConfig,
  on_event: (event: SseEvent) => void,
  signal?: AbortSignal,
  fetch_impl?: typeof globalThis.fetch,
): Promise<void>;

// HTTP RPC client and SSE stream reader for talking to a CODEX server or desktop daemon with a Bearer token.

// Normalizes a user-entered CODEX server URL by trimming whitespace and trailing slashes.
export function normalize_server_url(raw) {
  return String(raw ?? "").trim().replace(/\/+$/, "");
}

// Calls one CODEX RPC method at POST /api/call/<method> with positional arguments.
export async function codex_call(config, method, args = [], fetch_impl = globalThis.fetch) {
  const base = normalize_server_url(config.server_url);
  if (!base) throw new Error("CODEX server URL is not configured.");
  const headers = { "content-type": "application/json" };
  if (config.token) headers.authorization = `Bearer ${config.token}`;
  const response = await fetch_impl(`${base}/api/call/${encodeURIComponent(method)}`, {
    method: "POST",
    headers,
    body: JSON.stringify(args),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(`CODEX call ${method} failed (${response.status}): ${detail || response.statusText}`);
  }
  const text = await response.text();
  return text ? JSON.parse(text) : undefined;
}

// Parses an SSE byte stream from ReadableStream and invokes on_event({ event, data }) for each message.
export async function read_sse_stream(body, on_event) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let event_name = "message";
  let data_lines = [];

  const flush = () => {
    if (data_lines.length === 0) return;
    const raw = data_lines.join("\n");
    let parsed = raw;
    try {
      parsed = JSON.parse(raw);
    } catch {
      // Keep plain-text payloads as strings.
    }
    on_event({ event: event_name, data: parsed });
    event_name = "message";
    data_lines = [];
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let newline = buffer.indexOf("\n");
    while (newline !== -1) {
      const line = buffer.slice(0, newline).replace(/\r$/, "");
      buffer = buffer.slice(newline + 1);
      if (line === "") {
        flush();
      } else if (line.startsWith("event:")) {
        event_name = line.slice(6).trim() || "message";
      } else if (line.startsWith("data:")) {
        data_lines.push(line.slice(5).trimStart());
      }
      newline = buffer.indexOf("\n");
    }
  }
  flush();
}

// Opens an authenticated SSE stream to GET /api/events and forwards parsed events until aborted or closed.
export async function stream_codex_events(config, on_event, signal, fetch_impl = globalThis.fetch) {
  const base = normalize_server_url(config.server_url);
  if (!base) return;
  const headers = { accept: "text/event-stream" };
  if (config.token) headers.authorization = `Bearer ${config.token}`;
  const response = await fetch_impl(`${base}/api/events`, { method: "GET", headers, signal });
  if (!response.ok || !response.body) {
    throw new Error(`CODEX event stream failed (${response.status}).`);
  }
  await read_sse_stream(response.body, on_event);
}

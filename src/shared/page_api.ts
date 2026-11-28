// What the page and the store share without loading the store: whether a call only reads, the event a reply's
// progress streams under, and what a token is told when it makes a call only the user may make.

// ── Calls ────────────────────────────────────────────────────────────────────

// A call that only reads; any other call announces a change.
export { is_read_only } from "@x-tech-laboratories/x-app/app/define";

// The named event a reply's progress streams under, from the server or the daemon, which the page hears through on_event.
export const conversation_event = "conversation";

export const page_only_refusal = "Only you can do this, from CODEX's own page; a token or an MCP client cannot.";

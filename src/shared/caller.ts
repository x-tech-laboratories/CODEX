// Who is making the call in hand: the user at CODEX's own page (a signed-in browser or the desktop window), the
// assistant applying a change on its own under the action policy, or a program through a token or MCP. The base app
// sets it around each call, and on the server and in the daemon it holds across the call's awaits too.

export { as_caller, current_caller, type Caller } from "@x-tech-laboratories/x-app/caller";

# CODEX Firefox WebExtension

Connects Firefox's live `browser.bookmarks` API to a local or remote CODEX server:

- **Live bookmark sync:** Streams `onCreated`, `onChanged`, `onMoved`, and `onRemoved` events directly to CODEX without fighting Firefox's `places.sqlite` lock.
- **Container write-back:** Receives move commands over CODEX's `/api/events` SSE stream (with periodic polling fallback) and executes `browser.bookmarks.move(id, { parentId })` so CODEX routing rules can sort Firefox bookmarks automatically.
- **Quick filing:** Toolbar popup and right-click context menu ("File page into CODEX Container") file any page into a CODEX container node and — if bound — into its corresponding Firefox bookmark folder.

## Loading in Firefox (Development)

1. Open `about:debugging#/runtime/this-firefox` in Firefox.
2. Click **Load Temporary Add-on…** and select `extensions/firefox/manifest.json`.
3. Open the extension's **Settings**, enter your CODEX server URL (e.g. `https://codex.example.org` or `http://127.0.0.1:4173`) and an API token from CODEX, then click **Save**.

## Packaging as `.xpi`

```bash
npm run build:firefox-ext
```

This writes `out/extensions/codex-firefox.xpi`, which can be signed via Mozilla AMO or installed in Firefox Developer Edition / Nightly / ESR with `xpinstall.signatures.required = false`.

# CODEX Firefox WebExtension

Connects Firefox's live `browser.bookmarks` API to a local or remote CODEX server:

- **Live bookmark sync:** Streams `onCreated`, `onChanged`, `onMoved`, and `onRemoved` events directly to CODEX without fighting Firefox's `places.sqlite` lock.
- **Container write-back:** Receives move commands over CODEX's `/api/events` SSE stream (with periodic polling fallback) and executes `browser.bookmarks.move(id, { parentId })` so CODEX routing rules can sort Firefox bookmarks automatically.
- **Quick filing:** Toolbar popup and right-click context menu ("File page into CODEX Container") file any page into a CODEX container node and — if bound — into its corresponding Firefox bookmark folder.

## Loading in Firefox (Development)

1. Open `about:debugging#/runtime/this-firefox` in Firefox.
2. Click **Load Temporary Add-on…** and select `extensions/firefox/manifest.json`.
3. Open the extension's **Settings**, enter your CODEX server URL (e.g. `https://codex.example.org` or `http://127.0.0.1:4173`) and an API token from CODEX, then click **Save**.

## Packaging & CI Releases

```bash
npm run build:firefox-ext
```

This writes `out/extensions/codex-firefox.xpi`. Every push to `main` also builds and attaches `codex-firefox.xpi` to the GitHub Release (`v<version>.<run>`), and PR runs upload it as a downloadable workflow artifact.

If `AMO_JWT_ISSUER` and `AMO_JWT_SECRET` GitHub Actions secrets are configured on the repository, the `main` release job signs the `.xpi` via Mozilla AMO (`web-ext sign --channel=unlisted`) so it can be installed directly in standard Firefox Release; otherwise it publishes an unsigned `.xpi` (usable via `about:debugging`, or permanently in Firefox Developer Edition / Nightly / ESR / LibreWolf with `xpinstall.signatures.required = false`).

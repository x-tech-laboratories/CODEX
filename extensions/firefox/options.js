// Options page for configuring the CODEX server URL, Bearer token, and auto-sync behavior.

import { codex_call, normalize_server_url } from "./lib/client.js";

const form = document.getElementById("settings-form");
const server_url_input = document.getElementById("server-url");
const token_input = document.getElementById("token");
const auto_sync_input = document.getElementById("auto-sync");
const test_btn = document.getElementById("test-btn");
const status_el = document.getElementById("status");

async function load() {
  const stored = await browser.storage.local.get({
    server_url: "http://127.0.0.1:4173",
    token: "",
    auto_sync: true,
  });
  server_url_input.value = stored.server_url;
  token_input.value = stored.token;
  auto_sync_input.checked = stored.auto_sync !== false;
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const server_url = normalize_server_url(server_url_input.value);
  const token = token_input.value.trim();
  const auto_sync = auto_sync_input.checked;
  await browser.storage.local.set({ server_url, token, auto_sync });
  await browser.runtime.sendMessage({ type: "config_updated" });
  status_el.textContent = "Saved settings and started sync.";
});

test_btn.addEventListener("click", async () => {
  status_el.textContent = "Testing connection…";
  try {
    const status = await codex_call(
      { server_url: server_url_input.value, token: token_input.value.trim() },
      "bookmark_bridge_status",
      [],
    );
    status_el.textContent = `Connected to CODEX (${status.folder_count} folders, ${status.bookmark_count} bookmarks cached).`;
  } catch (error) {
    status_el.textContent = error instanceof Error ? error.message : String(error);
  }
});

void load();

// Popup UI for checking CODEX connection status, triggering bookmark sync, and filing the active tab into a container.

const status_line = document.getElementById("status-line");
const file_section = document.getElementById("file-section");
const tab_title = document.getElementById("tab-title");
const container_select = document.getElementById("container-select");
const file_btn = document.getElementById("file-btn");
const sync_btn = document.getElementById("sync-btn");
const open_options = document.getElementById("open-options");
const feedback = document.getElementById("feedback");

let active_tab = null;

open_options.addEventListener("click", () => {
  void browser.runtime.openOptionsPage();
});

async function refresh() {
  const [tabs, state] = await Promise.all([
    browser.tabs.query({ active: true, currentWindow: true }),
    browser.runtime.sendMessage({ type: "get_popup_state" }),
  ]);
  active_tab = tabs[0] ?? null;

  if (!state?.configured) {
    status_line.textContent = "Not configured — open Settings to set your CODEX server URL and token.";
    file_section.classList.add("hidden");
    return;
  }

  if (state.error) {
    status_line.textContent = `Connection error: ${state.error}`;
    file_section.classList.add("hidden");
    return;
  }

  const s = state.status;
  status_line.textContent = s?.connected
    ? `Connected · ${s.folder_count} folders · ${s.bookmark_count} bookmarks`
    : "Reachable · waiting for first sync";

  file_section.classList.remove("hidden");
  tab_title.textContent = active_tab?.title || active_tab?.url || "No active tab";

  container_select.innerHTML = "";
  const containers = state.containers ?? [];
  if (containers.length === 0) {
    const opt = document.createElement("option");
    opt.value = "";
    opt.textContent = "No container nodes in CODEX yet";
    container_select.appendChild(opt);
    file_btn.disabled = true;
  } else {
    for (const container of containers) {
      const opt = document.createElement("option");
      opt.value = container.id;
      opt.textContent = container.name;
      container_select.appendChild(opt);
    }
    file_btn.disabled = !active_tab?.url;
  }
}

file_btn.addEventListener("click", async () => {
  if (!active_tab?.url || !container_select.value) return;
  file_btn.disabled = true;
  feedback.textContent = "Filing…";
  try {
    const result = await browser.runtime.sendMessage({
      type: "file_tab",
      container_id: container_select.value,
      title: active_tab.title || active_tab.url,
      url: active_tab.url,
    });
    feedback.textContent = result?.bookmarked ? "Filed in CODEX and bookmarked in Firefox." : "Filed in CODEX.";
  } catch (error) {
    feedback.textContent = error instanceof Error ? error.message : String(error);
  } finally {
    file_btn.disabled = false;
  }
});

sync_btn.addEventListener("click", async () => {
  sync_btn.disabled = true;
  feedback.textContent = "Syncing bookmarks…";
  try {
    const result = await browser.runtime.sendMessage({ type: "sync_now" });
    feedback.textContent = `Synced ${result?.folder_count ?? 0} folders and ${result?.bookmark_count ?? 0} bookmarks.`;
    await refresh();
  } catch (error) {
    feedback.textContent = error instanceof Error ? error.message : String(error);
  } finally {
    sync_btn.disabled = false;
  }
});

void refresh();

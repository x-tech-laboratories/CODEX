// Settings → Plugins → Connections: one row per app, an MCP server, whose dialog holds how it is reached, whether it is
// on, the tools it listed with Refresh, their marks and each tool's switches, then, when it answers the X-Tech item
// calls, the kinds of item it brings with their own marks and guidance, and Remove; then a row to add one. A local
// command added on another device shows where it runs, with a way to move it here after reading its command.

// ── Imports ──────────────────────────────────────────────────────────────────

import { useState, type FormEvent } from "react";

import type { McpTransport } from "@x-tech-laboratories/x-app/mcp_servers";
import { Select, Switch } from "@x-tech-laboratories/x-app/web/react/controls";
import { Dialog, SettingsDialogRow, confirm_dialog, open_dialog } from "@x-tech-laboratories/x-app/web/react/dialog";
import { FormRow, SettingRow } from "@x-tech-laboratories/x-app/web/react/layout";
import { Loaded } from "@x-tech-laboratories/x-app/web/react/states";

import type { McpServerFields, McpServerSummary } from "../../shared/mcp/model.ts";
import { attempt, calls, data_watch, succeeds, use_data } from "../api.ts";
import { GuidanceField } from "../guidance/GuidanceField.tsx";
import { SourceMarks } from "../privacy/PrivacySettings.tsx";
import { ToolRows } from "../tools/ToolSettings.tsx";

// ── Form ─────────────────────────────────────────────────────────────────────

interface Values {
  name: string;
  transport: McpTransport;
  address: string;
  token: string;
  command: string;
  // One argument a line.
  args: string;
  // Names separated by commas or spaces.
  variables: string;
}

const empty: Values = { name: "", transport: "http", address: "", token: "", command: "", args: "", variables: "" };

function values_of(server: McpServerSummary): Values {
  return { name: server.name, transport: server.transport, address: server.address, token: "", command: server.command, args: server.args.join("\n"), variables: server.variables.join(", ") };
}

// The fields as the store takes them; an empty token field keeps the stored token when the server has one.
export function fields_of(values: Values, keep_token: boolean, enabled?: boolean): McpServerFields {
  const base = { name: values.name, transport: values.transport, ...(enabled === undefined ? {} : { enabled }) };
  if (values.transport === "http") return { ...base, address: values.address, token: keep_token && values.token === "" ? null : values.token };
  return {
    ...base,
    command: values.command,
    args: values.args.split("\n").map((each) => each.trim()).filter(Boolean),
    variables: values.variables.split(/[\s,]+/).filter(Boolean),
  };
}

const transport_words: [McpTransport, string][] = [
  ["http", "An address (streamable HTTP)"],
  ["stdio", "A command on this computer (stdio)"],
];

function ServerFields({ id, values, on_change, has_token }: { id: string; values: Values; on_change: (values: Values) => void; has_token: boolean }) {
  const set = (change: Partial<Values>) => on_change({ ...values, ...change });
  return (
    <>
      <FormRow label="Name" id={`${id}-name`} hint="What CODEX calls the app, such as X-Tasks; its tools are named after it, such as mcp_x-tasks__add_task.">
        <input id={`${id}-name`} value={values.name} onChange={(event) => set({ name: event.target.value })} />
      </FormRow>
      <FormRow label="Reached as" id={`${id}-transport`} hint="A local command's tools stay on this computer; a server at an address counts as outside unless the address is this computer's own.">
        <Select id={`${id}-transport`} label="Reached as" bare options={transport_words} value={values.transport} on_change={(transport) => set({ transport })} />
      </FormRow>
      {values.transport === "http" ? (
        <>
          <FormRow label="Address" id={`${id}-address`} hint="Where the app answers MCP over streamable HTTP; an X-app answers at /api/mcp, such as https://tasks.example.org/api/mcp.">
            <input id={`${id}-address`} type="url" value={values.address} placeholder="https://tasks.example.org/api/mcp" onChange={(event) => set({ address: event.target.value })} />
          </FormRow>
          <FormRow label="Token" id={`${id}-token`} hint={has_token ? "Set. Leave empty to keep it, or give a new one." : "A bearer token sent with each request, such as one made on an X-app's account page; empty for none. It is kept like a plugin's key and never shown again. A read-only token gives items and read-only tools alone."}>
            <input id={`${id}-token`} type="password" autoComplete="off" value={values.token} onChange={(event) => set({ token: event.target.value })} />
          </FormRow>
        </>
      ) : (
        <>
          <FormRow label="Program" id={`${id}-command`} hint="The program that starts the server, by its full path or a name on the PATH. It runs only on the device you add it from (this desktop app's daemon, or the server), without a shell.">
            <input id={`${id}-command`} value={values.command} placeholder="/run/current-system/sw/bin/mcp-server-files" onChange={(event) => set({ command: event.target.value })} />
          </FormRow>
          <FormRow label="Arguments" id={`${id}-args`} hint="One a line, each passed as it is.">
            <textarea id={`${id}-args`} rows={3} value={values.args} onChange={(event) => set({ args: event.target.value })} />
          </FormRow>
          <FormRow label="Variables passed" id={`${id}-variables`} hint="It is started with only HOME, LOGNAME, PATH, SHELL, TERM and USER. Name any other variables of CODEX's own it needs, such as GITHUB_TOKEN, separated by commas.">
            <input id={`${id}-variables`} value={values.variables} placeholder="GITHUB_TOKEN" onChange={(event) => set({ variables: event.target.value })} />
          </FormRow>
        </>
      )}
    </>
  );
}

function AddServerDialog({ on_close }: { on_close: () => void }) {
  const [values, set_values] = useState<Values>(empty);
  const [busy, set_busy] = useState(false);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    set_busy(true);
    const added = await succeeds(() => calls().add_mcp_server(fields_of(values, false)), `${values.name.trim()} added.`);
    set_busy(false);
    if (added) {
      data_watch.bump();
      on_close();
    }
  };
  return (
    <Dialog
      title="Add a connection"
      subtitle="An app's MCP server. Its tools are offered to the assistant under the action policy: each that the server marks read-only runs at once, every other asks you first until you choose otherwise. When it answers the X-Tech item calls, as every X-app does, its items can be found and kept in contexts too."
      on_close={on_close}
      form={{ on_submit: (event) => void submit(event), submit_label: busy ? "Reaching it…" : "Add", submit_disabled: busy }}
    >
      <ServerFields id="new-mcp" values={values} on_change={set_values} has_token={false} />
    </Dialog>
  );
}

// ── A server ─────────────────────────────────────────────────────────────────

const item_calls = new Set(["list_item_kinds", "search_items", "get_items", "list_item_changes", "get_item_texts"]);

// What it brings as a source of items: its kinds and their own marks, and the guidance for its specialist when it has no
// other tools, whose own guidance field reaches the same specialist.
function ServerItems({ server, items }: { server: McpServerSummary; items: NonNullable<McpServerSummary["items"]> }) {
  const other_tools = server.tools.filter((tool) => !item_calls.has(tool.name)).length;
  return (
    <>
      <SettingRow label="Items" hint={`It answers the X-Tech item calls, so its items can be found, kept in contexts and checked. ${server.runs_here ? "" : "They are read only where it runs. "}CODEX keeps only pointers to them.`}>
        <span>{items.kinds.length ? items.kinds.map((each) => each.label).join(", ") : "No kinds of item"}</span>
      </SettingRow>
      <SourceMarks plugin_id={items.mark_key} />
      {other_tools === 0 || !server.enabled || !server.runs_here ? <GuidanceField source={items.collector} /> : null}
    </>
  );
}

function ServerTools({ server }: { server: McpServerSummary }) {
  const listed = use_data((api) => api.list_plugin_tools(), [server.enabled, server.listed_at]);
  const refresh = () => void attempt(() => calls().refresh_mcp_server(server.id), "Its tools were listed again.");
  return (
    <>
      <SettingRow label="Tools" hint={`${server.tools.length} listed${server.listed_at ? ` on ${new Date(server.listed_at).toLocaleString()}` : ""}. ${server.sends_outside ? "They send what they are given outside this computer." : "They stay on this computer."}`}>
        <button type="button" onClick={refresh}>Refresh</button>
      </SettingRow>
      {server.enabled ? (
        <Loaded resource={listed} lines={2}>
          {(entries) => {
            const entry = entries.find((each) => each.key === server.key);
            return entry ? <ToolRows entry={entry} /> : null;
          }}
        </Loaded>
      ) : (
        <p className="muted small">Turned off: the assistant is offered none of its tools.</p>
      )}
    </>
  );
}

// Where a local server runs, in plain words.
export function device_words(server: McpServerSummary): string {
  if (server.runs_here) return "This device";
  if (server.device_name) return `Runs on ${server.device_name}`;
  return server.device ? "Runs on another device" : "Runs on no device yet";
}

function MoveHere({ server }: { server: McpServerSummary }) {
  const move = () =>
    confirm_dialog({
      title: `Run ${server.name} on this device?`,
      message: (
        <>
          <p>CODEX will start this command on this device now, to list its tools, and whenever the assistant uses them. Read it first:</p>
          <pre className="mcp-command">{[server.command, ...server.args].join("\n")}</pre>
          {server.variables.length > 0 ? <p>Variables passed: {server.variables.join(", ")}</p> : null}
          <p>{server.device_name ? `It stops running on ${server.device_name}.` : server.device ? "It stops running on the device that added it." : "No other device runs it."}</p>
        </>
      ),
      confirm_label: "Run it here",
      run: async () => void (await attempt(() => calls().move_mcp_server_here(server.id, { command: server.command, args: server.args }), `${server.name} runs on this device now.`)),
    });
  return (
    <SettingRow
      label={device_words(server)}
      hint={`${
        server.device
          ? `It was added on ${server.device_name || "another device"}, so it is started only there, and the assistant is offered its tools only there.`
          : "It was added before CODEX recorded where it runs, so it is started nowhere and the assistant is offered none of its tools."
      } A command is never started on a device you did not choose.`}
    >
      <button type="button" onClick={move}>Move to this device…</button>
    </SettingRow>
  );
}

function ServerDialogBody({ server }: { server: McpServerSummary }) {
  const [values, set_values] = useState<Values>(values_of(server));
  const [busy, set_busy] = useState(false);
  const save = async (event: FormEvent) => {
    event.preventDefault();
    set_busy(true);
    const saved = await succeeds(() => calls().change_mcp_server(server.id, fields_of(values, server.has_token)), "Saved.");
    set_busy(false);
    if (saved) set_values({ ...values, token: "" });
  };
  const set_on = (on: boolean) => void attempt(() => calls().change_mcp_server(server.id, fields_of(values_of(server), true, on)));
  const remove = () =>
    confirm_dialog({
      title: `Remove ${server.name}?`,
      message: server.items
        ? "The assistant is no longer offered its tools, a local server is stopped and CODEX stops reading its items; those kept stay in their contexts as last seen."
        : "The assistant is no longer offered its tools, and a local server is stopped.",
      confirm_label: "Remove",
      danger: true,
      run: async () => void (await attempt(() => calls().remove_mcp_server(server.id))),
    });
  return (
    <>
      <SettingRow label="On" hint={server.items ? "Off, the assistant is offered none of its tools and its items are not read." : "Off, the assistant is offered none of its tools."} as_label>
        <Switch label={`${server.name} on`} checked={server.enabled} on_change={set_on} />
      </SettingRow>
      {server.runs_here ? null : <MoveHere server={server} />}
      <form onSubmit={(event) => void save(event)}>
        <ServerFields id={`mcp-${server.id}`} values={values} on_change={set_values} has_token={server.has_token} />
        <SettingRow label="Save" hint="When how it is reached changed, CODEX lists its tools again before keeping the change.">
          <button type="submit" disabled={busy}>{busy ? "Listing its tools…" : "Save"}</button>
        </SettingRow>
      </form>
      {server.runs_here ? <ServerTools server={server} /> : <p className="muted small">Not offered on this device: its tools are offered only where it runs.</p>}
      {server.items ? <ServerItems server={server} items={server.items} /> : null}
      <SettingRow label="Remove" hint={server.items ? "Stop offering its tools and reading its items." : "Stop offering its tools."}>
        <button type="button" className="danger" onClick={remove}>Remove…</button>
      </SettingRow>
    </>
  );
}

// The kinds of item it brings, its tools left to the assistant, or where it runs.
export function status_words(server: McpServerSummary): string {
  if (!server.enabled) return "Off";
  if (!server.runs_here) return device_words(server);
  const tools = server.items ? server.tools.filter((tool) => !item_calls.has(tool.name)).length : server.tools.length;
  const tool_words = `${tools} ${tools === 1 ? "tool" : "tools"}`;
  return server.items ? `${server.items.kinds.map((each) => each.label).join(", ") || "No kinds"} · ${tool_words}` : tool_words;
}

function where_words(server: McpServerSummary): string {
  return server.transport === "http" ? server.address : [server.command, ...server.args].join(" ");
}

// A row per MCP server, then a row to add one.
export function McpServerRows() {
  const servers = use_data((api) => api.list_mcp_servers());
  return (
    <Loaded resource={servers} lines={1}>
      {(list) => (
        <>
          {list.map((server) => (
            <SettingsDialogRow key={server.id} name={server.name} status={status_words(server)} about={where_words(server)}>
              <ServerDialogBody server={server} />
            </SettingsDialogRow>
          ))}
          <SettingRow label="Connections" hint="Connect an app once by its MCP server, at an address or started as a command on this computer: its tools go to the assistant, and when it answers the X-Tech item calls, as every X-app does, its items come too.">
            <button type="button" onClick={() => open_dialog((close) => <AddServerDialog on_close={close} />)}>Add a connection…</button>
          </SettingRow>
        </>
      )}
    </Loaded>
  );
}

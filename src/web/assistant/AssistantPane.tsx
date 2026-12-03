// The assistant's pane on the right: its face and the engine answering, a switcher between the open context's
// conversations (those in no context when none is open), the one shown with the reply streaming in, the changes
// waiting for the user, its working memory for the job in hand, and the message box.

// ── Imports ──────────────────────────────────────────────────────────────────

import { age } from "@x-tech-laboratories/x-app/web/format";
import type { MenuItem } from "@x-tech-laboratories/x-app/web/menus";
import { use_follow_tail } from "@x-tech-laboratories/x-app/web/react/following";
import { AddIcon, ChevronDownIcon, EditIcon, Icon } from "@x-tech-laboratories/x-app/web/react/icons";
import { FormGroup } from "@x-tech-laboratories/x-app/web/react/layout";
import { Markdown } from "@x-tech-laboratories/x-app/web/react/markdown";
import { MenuButton } from "@x-tech-laboratories/x-app/web/react/menu_button";
import { Popover, open_context_menu } from "@x-tech-laboratories/x-app/web/react/menus";
import { Empty, Skeleton } from "@x-tech-laboratories/x-app/web/react/states";
import { use_now } from "@x-tech-laboratories/x-app/web/react/time";
import { toast } from "@x-tech-laboratories/x-app/web/react/toasts";
import { use_watch } from "@x-tech-laboratories/x-app/web/react/watch";
import { ArrowDown, ArrowUpRight, Send, Square } from "lucide-react";
import { Fragment, useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";

import { global_context_id } from "../../shared/contexts/model.ts";
import { auto_open_pages_setting, conversation_item_id, reply_parts, type AssistantStatus, type ConversationCompaction, type ConversationMessage, type ConversationSummary, type PageTarget } from "../../shared/conversations/model.ts";
import type { Proposal } from "../../shared/policy/model.ts";
import type { ChangeUndoState } from "../../shared/policy/undo.ts";
import { attempt, calls, on_conversation, succeeds, use_data, use_settings } from "../api.ts";
import { BlueprintProposalCard } from "../blueprints/ProposalCard.tsx";
import { add_to_contexts, delete_conversation, move_to_context, rename_conversation } from "../contexts/item_actions.tsx";
import { follow_page, open_conversation, take_wanted, wanted_watch } from "./selection.ts";
import { Mascot } from "./Mascot.tsx";
import { lasting_mood, moment_after, mood_summary, type MascotMood } from "./mascot.ts";
import { use_conversation, type LiveRun } from "./use_conversation.ts";
import { MemoryPanel } from "./MemoryPanel.tsx";
import { CallTree, grouped_parts } from "./CallTree.tsx";
import { Thinking } from "./Thinking.tsx";
import { CallDraft } from "./CallDraft.tsx";
import { PaneModel } from "../engines/ModelPicker.tsx";

// ── Messages ─────────────────────────────────────────────────────────────────

// What the user should know about how a reply was written, such as their message shortened to fit the model.
function Notices({ notices }: { notices: string[] }) {
  return notices.map((notice) => (
    <p key={notice} className="banner tone-fill-warn" role="note">
      {notice}
    </p>
  ));
}

// Why a reply stopped short, in plain words, with the raw failure folded behind Details.
export function ReplyError({ error, detail }: { error: string; detail: string }) {
  return (
    <div className="reply-error">
      <p className={error === "Stopped." ? "muted small" : "tone-bad"}>{error}</p>
      {detail && (
        <FormGroup class_name="reply-error-detail" summary={<span className="muted small">Details</span>}>
          <pre className="output">{detail}</pre>
        </FormGroup>
      )}
    </div>
  );
}

// Each applied change's undo state, by "<message id>:<call id>".
type Undos = Map<string, ChangeUndoState>;

// Clickable chip that opens the page a reply focused on while keeping this conversation pinned.
function PageChip({ target, conversation_id }: { target: PageTarget; conversation_id: string | null }) {
  return (
    <p className="assistant-page-chip">
      <button type="button" className="link small" onClick={() => follow_page(target, conversation_id)}>
        <ArrowUpRight size={13} /> Open {target.label}
      </button>
    </p>
  );
}

function Message({ message, decided, undos }: { message: ConversationMessage; decided: Map<string, Proposal["status"]>; undos: Undos }) {
  if (message.role === "user") {
    return (
      <div className="chat-message from-user card">
        <Markdown text={message.text} />
      </div>
    );
  }
  if (message.role === "event") {
    return (
      <div className="chat-message chat-event">
        <p className="muted small">{message.text}</p>
        {message.tool_calls.length > 0 && (
          // A refusal in an event is the user rejecting the proposal, as events kept before "rejected" said.
          <CallTree calls={message.tool_calls.map((call) => (call.outcome === "refused" ? { ...call, outcome: "rejected" } : call))} undo_of={(path) => undos.get(`${message.id}:${path}`)} />
        )}
      </div>
    );
  }
  return (
    <div className="chat-message from-assistant">
      <Notices notices={message.notices} />
      {grouped_parts(reply_parts(message.text, message.tool_calls, message.thinking)).map((part, at) =>
        "calls" in part ? (
          <CallTree key={part.calls[0]!.id} calls={part.calls} decisions={decided} undo_of={(path) => undos.get(`${message.id}:${path}`)} />
        ) : "thinking" in part ? (
          <Thinking key={`thinking-${at}`} text={part.thinking} active={false} />
        ) : (
          <Markdown key={`text-${at}`} text={part.text} />
        ),
      )}
      {message.opened_page && <PageChip target={message.opened_page} conversation_id={message.conversation_id} />}
      {message.error && <ReplyError error={message.error} detail={message.error_detail} />}
      {message.engine && <p className="muted small">{[message.engine, message.model].filter(Boolean).join(" · ")}</p>}
    </div>
  );
}

// Where the conversation's oldest messages were folded into the summary the model reads in their place, with the
// summary as it stood then; the messages above stay as they were.
function Folded({ compaction }: { compaction: ConversationCompaction }) {
  const count = `${compaction.folded} message${compaction.folded === 1 ? "" : "s"}`;
  return (
    <div className="chat-message chat-folded" role="note">
      <hr />
      <FormGroup summary={<span className="muted small">Earlier messages summarised: the model reads this summary in place of everything above ({count} folded this time, by {[compaction.engine, compaction.model].filter(Boolean).join(" · ")})</span>}>
        <Markdown text={compaction.summary} />
      </FormGroup>
    </div>
  );
}

function Reply({ run, conversation_id }: { run: LiveRun; conversation_id: string | null }) {
  const parts = grouped_parts(reply_parts(run.text, run.tool_calls, run.thinking));
  return (
    <div className="chat-message from-assistant" aria-live="polite" aria-busy={!run.finished}>
      <Notices notices={run.notices} />
      {parts.map((part, at) =>
        "calls" in part ? (
          <CallTree key={part.calls[0]!.id} calls={part.calls} specialists={run.specialists} />
        ) : "thinking" in part ? (
          <Thinking key={`thinking-${at}`} text={part.thinking} active={!run.finished && at === parts.length - 1} />
        ) : (
          <Markdown key={`text-${at}`} text={part.text} follow={at === parts.length - 1} />
        ),
      )}
      {run.opened_page && <PageChip target={run.opened_page} conversation_id={conversation_id} />}
      {!run.finished && run.writing.map((draft) => <CallDraft key={draft.call_id} draft={draft} />)}
      {!run.text && !parts.some((part) => "thinking" in part) && run.writing.length === 0 && <p className="muted small">Thinking…</p>}
    </div>
  );
}

// ── Proposals ────────────────────────────────────────────────────────────────

// One line of arguments, clipped, for a read named in a proposal's evidence.
function brief_arguments(args: Record<string, unknown>): string {
  const text = Object.entries(args)
    .map(([key, value]) => `${key}: ${typeof value === "string" ? value : JSON.stringify(value)}`)
    .join(", ");
  return text.length > 120 ? `${text.slice(0, 119)}…` : text;
}

// What a proposal came from: the message that asked for it, what the run read before proposing, and the sources whose
// content it had in front of it, in its instructions or through a read.
export function Evidence({ proposal, asked, label_of }: { proposal: Proposal; asked: string | null; label_of: (source: string) => string }) {
  const { evidence } = proposal;
  const by = evidence.proposed_by ? [evidence.proposed_by.engine, evidence.proposed_by.model].filter(Boolean).join(" · ") : "";
  if (!evidence.asked_by && evidence.reads.length === 0 && !by) return <p className="muted small">No evidence was kept for this proposal.</p>;
  const sources = (evidence.seen ?? []).filter((source) => source !== "*");
  return (
    <div className="proposal-evidence">
      {by && <p className="muted small">Proposed by {by}.</p>}
      {asked !== null && (
        <p className="small">
          <span className="muted">Asked for in your message: </span>“{asked}”
        </p>
      )}
      {evidence.reads.length > 0 ? (
        <>
          <p className="muted small">What it read first, as the calls above show:</p>
          <ul className="proposal-reads">
            {evidence.reads.map((read, at) => (
              <li key={`${read.call_id}-${at}`} className="small">
                <code>{read.name}</code> {brief_arguments(read.arguments)}
                {read.excerpt ? <span className="muted"> · “{read.excerpt}”</span> : read.sources.length > 0 && <span className="muted"> · not quoted, as {read.sources.map(label_of).join(", ")} may not leave this computer</span>}
              </li>
            ))}
          </ul>
        </>
      ) : (
        !by && <p className="muted small">It read nothing before proposing.</p>
      )}
      {sources.length > 0 && <p className="muted small">From: {sources.map(label_of).join(", ")}</p>}
    </div>
  );
}

// A change waiting for the user, with what it would do in plain words and, folded, what it came from.
export function ProposalCard({ proposal, asked = null, label_of = (source) => source }: { proposal: Proposal; asked?: string | null; label_of?: (source: string) => string }) {
  const [busy, set_busy] = useState(false);
  const decide = async (decision: "approve" | "reject") => {
    set_busy(true);
    await succeeds(() => calls().resolve_proposal(proposal.id, decision), decision === "approve" ? "Done." : undefined);
    set_busy(false);
  };
  return (
    <article className="card tone-edge-warn proposal-card" aria-label="Proposed change">
      <p>{proposal.summary}</p>
      <p className="muted small">
        {proposal.reason === "outside content" ? "Proposed after reading text from other apps, so it waits for you whatever its level." : proposal.reason === "drop" ? "The assistant asks to drop this link; it waits for you whatever the level." : "Its level asks for your approval."}
      </p>
      <FormGroup class_name="proposal-why" summary={<span className="muted small">Why, and from what</span>}>
        <Evidence proposal={proposal} asked={asked} label_of={label_of} />
      </FormGroup>
      <div className="proposal-actions">
        <button type="button" className="accent solid" disabled={busy} onClick={() => void decide("approve")}>
          Approve
        </button>
        <button type="button" disabled={busy} onClick={() => void decide("reject")}>
          Reject
        </button>
      </div>
    </article>
  );
}

// ── Message box ──────────────────────────────────────────────────────────────

// Sends to the conversation shown, or starts a new one in the open context when none is; gives the conversation's id.
function Composer({ context_id, conversation_id, is_running, on_sent }: { context_id: string | null; conversation_id: string | null; is_running: boolean; on_sent: (sent: { conversation_id: string; run_id: string }) => void }) {
  const [text, set_text] = useState("");
  const [sending, set_sending] = useState(false);

  const send = async () => {
    if (!text.trim() || is_running || sending) return;
    set_sending(true);
    const sent = await attempt(() => calls().send_message(context_id, text, conversation_id));
    set_sending(false);
    if (sent) {
      set_text("");
      on_sent(sent);
    }
  };
  const on_key_down = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    void send();
  };

  return (
    <form
      className="composer"
      onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}
    >
      <textarea aria-label="Message" placeholder="Ask CODEX… (Enter sends, Shift+Enter starts a new line)" rows={3} value={text} onChange={(event) => set_text(event.target.value)} onKeyDown={on_key_down} />
      <div className="composer-actions">
        {is_running && conversation_id ? (
          <button type="button" onClick={() => void attempt(() => calls().stop_reply(conversation_id))}>
            <Square size={14} /> Stop
          </button>
        ) : (
          <button type="submit" className="accent solid" disabled={!text.trim() || sending}>
            <Send size={14} /> Send
          </button>
        )}
      </div>
    </form>
  );
}

// ── Switcher ─────────────────────────────────────────────────────────────────

function when_used(conversation: ConversationSummary): string {
  const used = age(Date.parse(conversation.last_used_at) / 1000);
  return conversation.is_running ? `writing… · ${used}` : used;
}

// The conversation shown, a menu of the others in this context (or in none) with when each was used and which are
// being written, the background jobs' under a heading of their own, and what can be done to the one shown.
function Switcher({ context_id, list, shown, on_pick }: { context_id: string | null; list: ConversationSummary[]; shown: ConversationSummary | null; on_pick: (id: string | null) => void }) {
  const running_elsewhere = list.filter((each) => each.is_running && each.id !== shown?.id).length;
  const holders = shown?.contexts.map((each) => each.id) ?? [];
  const open_list = (event: MouseEvent<HTMLButtonElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const entry = (each: ConversationSummary): MenuItem => ({ label: each.title, hint: when_used(each), radio: true, checked: each.id === shown?.id, run: () => on_pick(each.id) });
    const talks = list.filter((each) => each.job === null);
    const jobs = list.filter((each) => each.job !== null);
    open_context_menu({ clientX: box.left, clientY: box.bottom, preventDefault: () => undefined }, [
      ...talks.map(entry),
      { label: "New conversation", separator_before: talks.length > 0, run: () => on_pick(null) },
      ...(jobs.length > 0 ? [{ label: "Background jobs", disabled: true, separator_before: true, run: () => undefined }, ...jobs.map(entry)] : []),
    ]);
  };
  const more: MenuItem[] = shown
    ? [
        { label: "Rename…", run: () => rename_conversation(shown) },
        { label: "Move to…", run: () => move_to_context({ id: conversation_item_id(shown.id), title: shown.title }, context_id, holders, (moved_to) => open_conversation(shown.id, [moved_to], null)) },
        { label: "Also add to…", run: () => add_to_contexts({ id: conversation_item_id(shown.id), title: shown.title }, holders) },
        { label: "Save as blueprint", disabled: shown.is_running || shown.message_count === 0, run: () => void attempt(() => calls().save_as_blueprint(shown.id)) },
        { label: "Copy link", run: () => void navigator.clipboard.writeText(shown.link).then(() => toast("Link copied.")) },
        { label: "Delete…", danger: true, separator_before: true, run: () => delete_conversation(shown, () => on_pick(null)) },
      ]
    : [];
  return (
    <div className="assistant-switcher">
      <button type="button" className="assistant-switcher-pick" aria-haspopup="menu" aria-label="Conversations" title="Pick a conversation" onClick={open_list}>
        <span className="assistant-switcher-title">{shown?.title ?? "New conversation"}</span>
        {running_elsewhere > 0 && <span className="badge tone-warn">{running_elsewhere} writing</span>}
        <Icon icon={ChevronDownIcon} />
      </button>
      {shown && (
        <button type="button" className="icon" aria-label="Rename the conversation" title="Rename" onClick={() => rename_conversation(shown)}>
          <Icon icon={EditIcon} />
        </button>
      )}
      <button type="button" className="icon" aria-label="New conversation" title="New conversation" disabled={shown === null} onClick={() => on_pick(null)}>
        <Icon icon={AddIcon} />
      </button>
      {shown && <MenuButton label="More for this conversation" items={more} />}
    </div>
  );
}

// ── Pane ─────────────────────────────────────────────────────────────────────

function NoEngine({ status }: { status: AssistantStatus }) {
  return (
    <div className="assistant-empty">
      <Empty title="No engine is set up" hint={status.problem} />
      <a className="button" href="#/settings">
        Open Settings
      </a>
    </div>
  );
}

// How each reply ended, once each: those of the conversation shown, and those this pane sent, which may end before the
// pane knows which conversation a new one went to.
function use_ends(ended: { error: string; run_id: string } | null): [{ error: string; key: number } | null, (run_id: string) => void] {
  const [end, set_end] = useState<{ error: string; key: number } | null>(null);
  const noted = useRef(new Set<string>());
  const unclaimed = useRef(new Map<string, string>());
  const awaited = useRef(new Set<string>());
  const note = (run_id: string, error: string) => {
    if (noted.current.has(run_id)) return;
    noted.current.add(run_id);
    set_end((before) => ({ error, key: (before?.key ?? 0) + 1 }));
  };
  useEffect(() => {
    if (ended) note(ended.run_id, ended.error);
  }, [ended]);
  useEffect(
    () =>
      on_conversation((event) => {
        if (event.type !== "finished") return;
        if (awaited.current.delete(event.run_id)) note(event.run_id, event.error);
        else unclaimed.current.set(event.run_id, event.error);
        if (unclaimed.current.size > 20) unclaimed.current.delete(unclaimed.current.keys().next().value!);
      }),
    [],
  );
  const sent = (run_id: string) => {
    const error = unclaimed.current.get(run_id);
    if (error === undefined) awaited.current.add(run_id);
    else note(run_id, error);
  };
  return [end, sent];
}

function use_moment(ended: { error: string; key: number } | null): { mood: MascotMood; key: number } | null {
  const [moment, set_moment] = useState<{ mood: MascotMood; key: number } | null>(null);
  useEffect(() => {
    const mood = ended ? moment_after(ended.error) : null;
    if (ended && mood) set_moment({ mood, key: ended.key });
  }, [ended]);
  return moment;
}

// Which conversation the pane shows on this context: the one picked or asked for, else the most recently used that is
// not a background job's; null for a new one not yet sent to.
function use_shown(context_id: string | null, list: ConversationSummary[] | null | undefined): [string | null, (id: string | null) => void, () => void] {
  const [choice, set_choice] = useState<{ context_id: string | null; id: string | null } | null>(null);
  const asked = use_watch(wanted_watch);
  useEffect(() => {
    const id = take_wanted(context_id);
    if (id) set_choice({ context_id, id });
  }, [asked, context_id]);
  const picked = choice && choice.context_id === context_id ? choice.id : undefined;
  const shown = picked === undefined ? (list?.find((each) => each.job === null)?.id ?? null) : picked;
  return [shown, (id) => set_choice({ context_id, id }), () => set_choice(null)];
}

// The face, which shows its mood and why on hover, and in a note when tapped.
function Face({ mood, moment, summary }: { mood: MascotMood; moment: { mood: MascotMood; key: number } | null; summary: string }) {
  const [anchor, set_anchor] = useState<HTMLElement | null>(null);
  return (
    <>
      <button type="button" className="link mascot-button" title={summary} aria-label={`CODEX's mood. ${summary}`} onClick={(event) => set_anchor(anchor ? null : event.currentTarget)}>
        <Mascot mood={mood} moment={moment} />
      </button>
      {anchor && summary && (
        <Popover anchor={anchor} label="CODEX's mood" on_close={() => set_anchor(null)}>
          <p className="mood-note">{summary}</p>
        </Popover>
      )}
    </>
  );
}

export function AssistantPane({ context_id }: { context_id: string | null }) {
  const status = use_data((api) => api.get_assistant_status());
  const settings = use_settings();
  const auto_open_pages = settings.data?.[auto_open_pages_setting] !== false;
  const list = use_data((api) => api.list_conversations(context_id), [context_id]);
  const [shown_id, pick, forget_pick] = use_shown(context_id, list.data);
  const { conversation, run, ended } = use_conversation(shown_id);
  const [end, on_sent_run] = use_ends(ended);
  // Follow assistant-driven page navigation in the main view while keeping this conversation pinned.
  useEffect(() => {
    if (!auto_open_pages || !shown_id) return;
    return on_conversation((event) => {
      if (event.conversation_id === shown_id && event.type === "navigate") follow_page(event.target, shown_id);
    });
  }, [auto_open_pages, shown_id]);
  // One picked that has gone, such as one deleted on another device, gives way to the most recent.
  useEffect(() => {
    if (conversation.status === "failed") forget_pick();
  }, [conversation.status]);
  const moment = use_moment(end);
  const engine = status.data?.engine ?? null;
  const is_running = run !== null && !run.finished;
  // The mood fades, so it is read again each minute as well as when anything changes.
  const minute = Math.floor(use_now(60_000).getTime() / 60_000);
  const mood_state = use_data((api) => api.get_mood(), [minute]);
  const mood_on = mood_state.data?.enabled === true;
  const mood = lasting_mood({ has_engine: engine !== null, is_reachable: status.status !== "failed" && conversation.status !== "failed", is_running, mood: mood_on ? mood_state.data!.mood : "neutral" });
  const data = shown_id ? conversation.data : null;
  const shown = list.data?.find((each) => each.id === shown_id) ?? data ?? null;
  const waiting = data?.proposals.filter((proposal) => proposal.status === "waiting") ?? [];
  const decided = new Map((data?.proposals ?? []).map((proposal) => [proposal.id, proposal.status]));
  const undo_list = use_data((api) => (shown_id ? api.list_change_undos(shown_id) : Promise.resolve([])), [shown_id]);
  const undos: Undos = new Map((undo_list.data ?? []).map((each) => [`${each.message_id}:${each.call_id}`, each]));
  const collectors = use_data((api) => api.list_collectors());
  const blueprint_proposals = use_data((api) => (shown_id ? api.list_blueprint_proposals(shown_id) : Promise.resolve([])), [shown_id]);
  const label_of = (source: string) => collectors.data?.find((each) => each.id === source)?.label ?? source;
  // Each fold by the last message it took in; a later fold at the same message stands for it.
  const folds = new Map((data?.compactions ?? []).map((compaction) => [compaction.through_id, compaction]));
  const asked_text = (id: string) => data?.messages.find((message) => message.id === id)?.text ?? null;
  // The messages follow what is new only while the reader is at their bottom; another conversation starts at its end.
  const content = useMemo(() => ({}), [data, run, blueprint_proposals.data]);
  const tail = use_follow_tail<HTMLDivElement>(content);
  useEffect(() => {
    tail.jump();
  }, [shown_id]);

  return (
    <div className="assistant">
      <header className="assistant-head">
        <Face mood={mood} moment={mood_on ? moment : null} summary={mood_summary(mood_state.data)} />
        <p className="muted small">
          {engine ? <PaneModel engine={engine} writing={is_running ? (run?.model ?? "") : ""} is_running={is_running} /> : status.status === "failed" ? "CODEX cannot be reached." : "Asleep"}
          {engine && " "}
          {engine && <span className={`badge tone-${engine.is_local ? "none" : "warn"}`} title={engine.is_local ? "Answers on this computer or your own network." : "Answers from a company's servers; it is sent only the items of sources you marked for it."}>{engine.is_local ? "local" : "hosted"}</span>}
        </p>
        <Switcher context_id={context_id} list={list.data ?? []} shown={shown} on_pick={pick} />
      </header>
      {status.data && !engine && <NoEngine status={status.data} />}
      <div ref={tail.ref} className="assistant-messages" onScroll={tail.on_scroll}>
        {shown_id && !data ? (
          <Skeleton lines={3} />
        ) : (
          <>
            {!data?.messages.length && !run && engine && (
              <p className="muted small">{context_id === global_context_id ? "A new conversation in Global: ask about anything you keep, or ask CODEX to change it." : "A new conversation about this context: ask about it, or ask CODEX to change it."}</p>
            )}
            {data?.messages.map((message) => (
              <Fragment key={message.id}>
                <Message message={message} decided={decided} undos={undos} />
                {folds.get(message.id) && <Folded compaction={folds.get(message.id)!} />}
              </Fragment>
            ))}
            {run && <Reply run={run} conversation_id={shown_id} />}
            {waiting.map((proposal) => (
              <ProposalCard key={proposal.id} proposal={proposal} asked={asked_text(proposal.evidence.asked_by)} label_of={label_of} />
            ))}
            {!run && (blueprint_proposals.data ?? []).map((proposal) => (
              <BlueprintProposalCard key={proposal.id} proposal={proposal} />
            ))}
          </>
        )}
      </div>
      {!tail.following && (
        <button type="button" className="assistant-jump" onClick={tail.jump}>
          <ArrowDown size={14} /> Jump to latest
        </button>
      )}
      {shown_id && data && (
        <MemoryPanel
          conversation_id={shown_id}
          memory={data.working_memory}
          is_running={is_running}
          on_continue={
            engine && waiting.length === 0
              ? () =>
                  void attempt(() => calls().send_message(context_id, "carry on", shown_id)).then((sent) => {
                    if (sent) {
                      pick(sent.conversation_id);
                      on_sent_run(sent.run_id);
                    }
                  })
              : undefined
          }
        />
      )}
      {engine && <Composer key={shown_id ?? "new"} context_id={context_id} conversation_id={shown_id} is_running={is_running} on_sent={(sent) => (pick(sent.conversation_id), on_sent_run(sent.run_id))} />}
    </div>
  );
}

// A tool call the model is still writing: its name, and its arguments so far as plain text in a muted box that follows
// the newest text, shown until the finished call takes its place.

// ── Imports ──────────────────────────────────────────────────────────────────

import { FollowingOutput } from "@x-tech-laboratories/x-app/web/react/following";

import { set_plan_name, type ToolCallWriting } from "../../shared/conversations/model.ts";

// ── Drafts ───────────────────────────────────────────────────────────────────

// What the call being written is, in a few words: the plan, or a call to the tool it names.
export function draft_label(name: string): string {
  return name === set_plan_name ? "Writing the plan…" : `Writing a call to ${name}…`;
}

// The arguments are the model's text and may echo what it read, so they show as plain text, never as Markdown or HTML.
export function CallDraft({ draft }: { draft: ToolCallWriting }) {
  const clipped = draft.length > draft.arguments.length;
  return (
    <div className="tool-call-draft" role="status">
      <p className="muted small">{draft_label(draft.name)}</p>
      {draft.arguments && <FollowingOutput class_name="muted small tool-call-draft-text" text={clipped ? `…${draft.arguments}` : draft.arguments} />}
    </div>
  );
}

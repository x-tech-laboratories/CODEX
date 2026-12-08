// Unified background-pass review: what background work "Made" (each with its before/after branch and one-click Undo
// while History keeps it) followed by what is "Waiting for you" (proposed tree changes with before/after branches).

// ── Imports ──────────────────────────────────────────────────────────────────

import { Badge } from "@x-tech-laboratories/x-app/web/react/badges";
import { Section } from "@x-tech-laboratories/x-app/web/react/layout";
import { Age } from "@x-tech-laboratories/x-app/web/react/time";

import type { PassChange, PassWaitingItem } from "../../shared/maintenance/model.ts";
import { calls, succeeds, use_data } from "../api.ts";
import { context_href } from "../contexts/actions.tsx";

// ── Component ────────────────────────────────────────────────────────────────

function BranchDiff({ before, after }: { before: string; after: string }) {
  if (!before && !after) return null;
  return (
    <span className="muted small">
      {before || "—"} → {after || "—"}
    </span>
  );
}

export function PassReview() {
  const pass = use_data((api) => api.list_background_pass());
  const data = pass.data;
  if (!data || (data.made.length === 0 && data.waiting.length === 0)) return null;

  const undo = async (change: PassChange) => {
    if (await succeeds(() => calls().undo_pass_change(change.id), `Undid: ${change.title}.`)) {
      void pass.reload(true);
    }
  };

  const decide_waiting = async (item: PassWaitingItem, decision: "approve" | "reject") => {
    const verb = decision === "approve" ? "Approved" : "Rejected";
    if (await succeeds(() => calls().resolve_proposal(item.id, decision), `${verb}: ${item.summary}.`)) {
      void pass.reload(true);
    }
  };

  return (
    <Section title="Background pass">
      {data.made.length > 0 && (
        <>
          <h3>Made</h3>
          <ul className="item-list">
            {data.made.map((change) => (
              <li key={change.id} className="item-row">
                <div className="item-text">
                  <div className="item-title">
                    <a href={context_href(change.node_id)}>{change.title}</a>
                    <Badge tone="good">Made</Badge>
                    <Age epoch={Math.floor(Date.parse(change.applied_at) / 1000)} />
                  </div>
                  <BranchDiff before={change.before_branch} after={change.after_branch} />
                </div>
                <button type="button" disabled={!change.can_undo} onClick={() => void undo(change)}>
                  Undo
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      {data.waiting.length > 0 && (
        <>
          <h3>Waiting for you</h3>
          <ul className="item-list">
            {data.waiting.map((item) => (
              <li key={item.id} className="item-row">
                <div className="item-text">
                  <div className="item-title">
                    <span>{item.summary}</span>
                    <Badge tone="info">Waiting</Badge>
                    <Age epoch={Math.floor(Date.parse(item.created_at) / 1000)} />
                  </div>
                  <BranchDiff before={item.before_branch} after={item.after_branch} />
                </div>
                <div className="row-actions">
                  <button type="button" className="accent solid" onClick={() => void decide_waiting(item, "approve")}>
                    Approve
                  </button>
                  <button type="button" onClick={() => void decide_waiting(item, "reject")}>
                    Reject
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </Section>
  );
}

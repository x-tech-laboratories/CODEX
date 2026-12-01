// The assistant's working memory in the conversation shown, under its messages: folded under a line saying how far the
// work has come, open while a task is open, each task indented beneath its parent with its status and note, a link to
// the Working memory page, and a Clear button once no reply is being written.

// ── Imports ──────────────────────────────────────────────────────────────────

import { StateBadge } from "@x-tech-laboratories/x-app/web/react/badges";
import { FormGroup } from "@x-tech-laboratories/x-app/web/react/layout";

import { is_open, type WorkingMemory } from "../../shared/conversations/working_memory.ts";
import { attempt, calls } from "../api.ts";
import { status_labels, working_memory_route, working_memory_summary } from "./WorkingMemoryPage.tsx";

// ── Panel ────────────────────────────────────────────────────────────────────

// How many levels down a task sits, 0 at the top.
function level_of(memory: WorkingMemory, parent: string | null): number {
  let level = 0;
  for (let at = parent; at !== null; at = memory.tasks.find((each) => each.id === at)?.parent ?? null) level++;
  return level;
}

export function MemoryPanel({ conversation_id, memory, is_running }: { conversation_id: string; memory: WorkingMemory; is_running: boolean }) {
  if (memory.tasks.length === 0 && memory.notes.length === 0) return null;
  return (
    <div className="assistant-tasks">
      <FormGroup open={memory.tasks.some(is_open)} summary={<span className="muted small">Working memory: {working_memory_summary(memory)}</span>}>
        <ul className="assistant-task-steps small">
          {memory.tasks.map((each) => (
            <li key={each.id} style={{ marginInlineStart: `${level_of(memory, each.parent)}rem` }}>
              <StateBadge labels={status_labels} state={each.status} /> {each.text}
              {each.note && <span className="muted"> — {each.note}</span>}
            </li>
          ))}
        </ul>
        <p className="small">
          <a href={working_memory_route(conversation_id)}>Open working memory</a>
          {!is_running && (
            <>
              {" "}
              <button type="button" className="small" onClick={() => void attempt(() => calls().clear_working_memory(conversation_id), "Working memory cleared.")}>
                Clear
              </button>
            </>
          )}
        </p>
      </FormGroup>
    </div>
  );
}

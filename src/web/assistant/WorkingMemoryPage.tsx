// The working memory page: one conversation's working memory whole, as it stands now, the task tree with each task's
// status and note, the notes and decisions beside it, and the text the model reads; it follows every change as it is
// kept. It is a view: nothing here changes it.

// ── Imports ──────────────────────────────────────────────────────────────────

import { useState } from "react";
import { Brain } from "lucide-react";
import { StateBadge } from "@x-tech-laboratories/x-app/web/react/badges";
import { Select } from "@x-tech-laboratories/x-app/web/react/controls";
import { Icon } from "@x-tech-laboratories/x-app/web/react/icons";
import { FormGroup, PageHeading, Section } from "@x-tech-laboratories/x-app/web/react/layout";
import { Empty, Loaded } from "@x-tech-laboratories/x-app/web/react/states";
import { Tree } from "@x-tech-laboratories/x-app/web/react/tree";

import type { Tone } from "@x-tech-laboratories/x-app/web/react/badges";
import type { ConversationSummary } from "../../shared/conversations/model.ts";
import type { TaskStatus } from "../../shared/conversations/task_list.ts";
import { working_memory_text, type NoteKind, type WorkingMemory, type WorkingTask } from "../../shared/conversations/working_memory.ts";
import { use_data } from "../api.ts";

// ── Words ────────────────────────────────────────────────────────────────────

export const status_labels: Record<TaskStatus, [string, Tone]> = {
  todo: ["to do", "none"],
  doing: ["doing", "warn"],
  waiting: ["waiting", "warn"],
  done: ["done", "good"],
  failed: ["failed", "bad"],
  skipped: ["skipped", "none"],
};

const kind_labels: Record<NoteKind, [string, Tone]> = { note: ["note", "none"], decision: ["decision", "info"] };

export function working_memory_route(conversation_id: string): string {
  return `#/working-memory/${encodeURIComponent(conversation_id)}`;
}

// How much it holds, in a few words, such as "3 of 5 tasks closed · 2 notes".
export function working_memory_summary(memory: WorkingMemory): string {
  const closed = memory.tasks.filter((each) => each.status === "done" || each.status === "failed" || each.status === "skipped").length;
  const tasks = memory.tasks.length === 0 ? "no tasks" : `${closed} of ${memory.tasks.length} tasks closed`;
  const notes = memory.notes.length === 1 ? "1 note" : `${memory.notes.length} notes`;
  return `${tasks} · ${notes}`;
}

// ── Page ─────────────────────────────────────────────────────────────────────

interface TaskRow extends WorkingTask {
  parent_id: string | null;
  position: number;
}

function TaskTree({ memory }: { memory: WorkingMemory }) {
  const [collapsed, set_collapsed] = useState<Set<string>>(new Set());
  const rows: TaskRow[] = memory.tasks.map((each, at) => ({ ...each, parent_id: each.parent, position: at }));
  return (
    <Tree
      items={rows}
      label="Tasks"
      collapsed={collapsed}
      on_collapsed_change={set_collapsed}
      name_of={(row) => row.text}
      render_item={(row) => (
        <span>
          <StateBadge labels={status_labels} state={row.status} /> <span className="muted small">{row.id}</span> {row.text}
          {row.note && <span className="muted"> — {row.note}</span>}
        </span>
      )}
    />
  );
}

function Memory({ conversation_id }: { conversation_id: string }) {
  const memory = use_data((api) => api.get_working_memory(conversation_id), [conversation_id]);
  return (
    <Loaded resource={memory}>
      {(found) => (
        <>
          <Section title={`Tasks · ${found.tasks.length}`}>
            {found.tasks.length === 0 ? <Empty title="No tasks yet" hint="The assistant's tasks for the job in hand show here as it adds them." /> : <TaskTree memory={found} />}
          </Section>
          <Section title={`Notes and decisions · ${found.notes.length}`}>
            {found.notes.length === 0 ? (
              <Empty title="No notes yet" hint="What the assistant notes or decides while it works shows here." />
            ) : (
              <ul className="item-list">
                {found.notes.map((each) => (
                  <li key={each.id}>
                    <StateBadge labels={kind_labels} state={each.kind} /> <span className="muted small">{each.id}</span> {each.text}
                  </li>
                ))}
              </ul>
            )}
          </Section>
          <FormGroup summary={<span className="muted small">As the model reads it</span>}>
            <pre className="small">{working_memory_text(found)}</pre>
          </FormGroup>
        </>
      )}
    </Loaded>
  );
}

// The conversation named, or else the one used last; a picker of every conversation goes above it.
export function WorkingMemoryPage({ conversation_id }: { conversation_id: string | null }) {
  const listed = use_data((api) => api.list_conversations(null));
  return (
    <>
      <PageHeading
        title="Working memory"
        icon={<Icon icon={Brain} />}
        subtitle="What the assistant holds while it works in a conversation: its tasks as a tree, each with its status and a note, and its notes and decisions. It changes as the assistant works."
      />
      <Loaded resource={listed}>
        {(conversations: ConversationSummary[]) => {
          const shown = conversation_id ?? conversations[0]?.id ?? null;
          if (!shown) return <Empty title="No conversations yet" hint="Working memory belongs to a conversation; start one in the Assistant." />;
          const options: [string, string][] = conversations.map((each) => [each.id, each.title]);
          if (!options.some(([id]) => id === shown)) options.unshift([shown, "This conversation"]);
          return (
            <>
              <Select label="Conversation" options={options} value={shown} on_change={(id) => (window.location.hash = working_memory_route(id).slice(1))} />
              <Memory key={shown} conversation_id={shown} />
            </>
          );
        }}
      </Loaded>
    </>
  );
}

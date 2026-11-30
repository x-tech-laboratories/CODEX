// The Guidance page: everything the user wrote about how the assistant should work, in one place: Global's notes, each
// context's notes, how information is linked together and used, each app's and plugin's guidance, and the blueprints.
// Each entry is edited in place and writes the same field its context's page or Plugins edits; each links back there.

// ── Imports ──────────────────────────────────────────────────────────────────

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { AddIcon, Icon } from "@x-tech-laboratories/x-app/web/react/icons";
import { PageHeading, Section } from "@x-tech-laboratories/x-app/web/react/layout";
import { RichText } from "@x-tech-laboratories/x-app/web/react/rich_text";
import { Empty, Loaded } from "@x-tech-laboratories/x-app/web/react/states";
import { Compass, ScrollText } from "lucide-react";

import { blueprint_route } from "../../shared/blueprints/model.ts";
import { global_context_id } from "../../shared/contexts/model.ts";
import { guidance_anchor, longest_guidance, type GuidanceEntry, type WorkflowEntry } from "../../shared/guidance/model.ts";
import { calls, succeeds, use_data } from "../api.ts";
import { context_href } from "../contexts/actions.tsx";

// ── Entries ──────────────────────────────────────────────────────────────────

const save_delay_ms = 800;

// Where an entry is edited elsewhere, which it links back to.
function portal_of(entry: GuidanceEntry): { href: string; label: string } {
  if (entry.kind === "global") return { href: context_href(global_context_id), label: "Open Global" };
  if (entry.kind === "context") return { href: context_href(entry.target.slice("context:".length)), label: "Open the context" };
  if (entry.kind === "plugin") return { href: "#/settings", label: "Open in Plugins" };
  return { href: "#/graph", label: "Open the graph" };
}

const placeholders: Record<GuidanceEntry["kind"], string> = {
  global: "Standing guidance given in every conversation, such as how you like answers written.",
  context: "What this context is about and how the assistant should work in it.",
  linking: "Which entities and links to make, how items in different apps relate, and what to do with them, such as: a task that names a project's note is part_of that project's context.",
  plugin: "How this app works and how you want it used, such as: tasks tagged Someday are not due.",
};

// The entry's text, saved through set_guidance a moment after typing stops and when the field is left.
function Editor({ entry }: { entry: GuidanceEntry }) {
  const typed = useRef(entry.text);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const save = () => {
    clearTimeout(timer.current);
    if (typed.current.trim() !== entry.text) void succeeds(() => calls().set_guidance(entry.target, typed.current));
  };
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <RichText
      label={entry.label}
      placeholder={placeholders[entry.kind]}
      value={entry.text}
      on_change={(markdown) => {
        typed.current = markdown;
        clearTimeout(timer.current);
        timer.current = setTimeout(save, save_delay_ms);
      }}
      on_blur={save}
    />
  );
}

function Entry({ entry, focused, title }: { entry: GuidanceEntry; focused: boolean; title?: string }) {
  const [adding, set_adding] = useState(false);
  const portal = portal_of(entry);
  const shown = title ?? entry.label;
  return (
    <article id={guidance_anchor(entry.target)} className={`card guidance-entry${focused ? " picked" : ""}`} aria-label={shown} style={entry.depth ? ({ "--guidance-depth": entry.depth } as CSSProperties) : undefined}>
      <div className="card-head">
        <span>
          <strong>{shown}</strong> {entry.is_archived && <span className="badge">archived</span>}
        </span>
        <a href={portal.href}>{portal.label}</a>
      </div>
      {entry.text || adding ? (
        <Editor entry={entry} />
      ) : (
        <div className="guidance-empty">
          <span className="muted">No guidance yet.</span>
          <button type="button" onClick={() => set_adding(true)}>
            <Icon icon={AddIcon} /> Add
          </button>
        </div>
      )}
    </article>
  );
}

function WorkflowRow({ workflow }: { workflow: WorkflowEntry }) {
  return (
    <li className="item-row">
      <Icon icon={ScrollText} />
      <div className="item-text">
        <div className="item-title">
          <a href={blueprint_route(workflow.id)}>{workflow.title}</a>
          {workflow.status === "retired" && <span className="badge">retired</span>}
        </div>
        <span className="muted item-snippet">{workflow.applies_when}</span>
      </div>
    </li>
  );
}

// ── Page ─────────────────────────────────────────────────────────────────────

// The page, scrolled to the entry its route names, which is marked.
export function GuidancePage({ focus = null }: { focus?: string | null }) {
  const overview = use_data((api) => api.list_guidance());
  const loaded = overview.data !== undefined && overview.data !== null;
  useEffect(() => {
    if (!focus || !loaded) return;
    document.getElementById(guidance_anchor(focus))?.scrollIntoView({ block: "start" });
  }, [focus, loaded]);
  return (
    <>
      <PageHeading
        title="Guidance"
        icon={<Icon icon={Compass} />}
        subtitle={`How you want the assistant to work, in one place, each up to ${longest_guidance.toLocaleString("en")} characters and kept where it takes effect: editing here or on a context's page or under Plugins changes the same text. The assistant may propose changes from your conversations, which wait in the Inbox.`}
      />
      <Loaded resource={overview}>
        {(all) => (
          <>
            <Section title="Global">
              <p className="muted small">Given in every conversation, wherever it starts.</p>
              <Entry entry={all.global} title="Global's notes" focused={focus === all.global.target} />
            </Section>
            <Section title={`Contexts · ${all.contexts.length}`}>
              <p className="muted small">Each context's notes, given in its conversations.</p>
              {all.contexts.length === 0 ? (
                <Empty title="No contexts yet" hint="Make a context from the tree; its notes show here." />
              ) : (
                <div className="guidance-list">
                  {all.contexts.map((entry) => (
                    <Entry key={entry.target} entry={entry} focused={focus === entry.target} />
                  ))}
                </div>
              )}
            </Section>
            <Section title="Linking">
              <p className="muted small">How information is linked together and used: given whole to the graph's specialist and to Suggest links, in the background too, and shortened to the conversation.</p>
              <Entry entry={all.linking} focused={focus === all.linking.target} />
            </Section>
            <Section title={`Apps and plugins · ${all.plugins.length}`}>
              <p className="muted small">Given whole to each app's or plugin's specialist, after what it says of itself, and shortened to the conversation.</p>
              {all.plugins.length === 0 ? (
                <Empty title="No apps or plugins yet" hint="Turn on a collector or a tool plugin under Settings → Plugins." />
              ) : (
                <div className="guidance-list">
                  {all.plugins.map((entry) => (
                    <Entry key={entry.target} entry={entry} focused={focus === entry.target} />
                  ))}
                </div>
              )}
            </Section>
            <Section title={`Workflows · ${all.workflows.length}`}>
              <p className="muted small">Blueprints: a task's rules and steps in order, recalled when a message matches when it applies.</p>
              {all.workflows.length === 0 ? (
                <Empty title="No blueprints yet" hint="Write one on the Blueprints page, or ask the assistant to save a conversation as one." />
              ) : (
                <ul className="item-list">
                  {all.workflows.map((workflow) => (
                    <WorkflowRow key={workflow.id} workflow={workflow} />
                  ))}
                </ul>
              )}
            </Section>
          </>
        )}
      </Loaded>
    </>
  );
}

// The Guidance page: a view over the guidance entries, by where each is given: everywhere, in each context, on linking,
// with each app and plugin, then the conventions the user keeps, and the blueprints. Each place is edited in place and
// writes the same entries its context's page or Plugins edits; each links back there.

// ── Imports ──────────────────────────────────────────────────────────────────

import { useEffect, useState, type CSSProperties } from "react";
import { AddIcon, Icon } from "@x-tech-laboratories/x-app/web/react/icons";
import { Section } from "@x-tech-laboratories/x-app/web/react/layout";
import { Empty, Loaded } from "@x-tech-laboratories/x-app/web/react/states";
import { Compass, ScrollText } from "lucide-react";

import { blueprint_route } from "../../shared/blueprints/model.ts";
import { global_context_id } from "../../shared/contexts/model.ts";
import { guidance_anchor, guidance_key, guidance_type, longest_guidance, type GuidanceEntry, type WorkflowEntry } from "../../shared/guidance/model.ts";
import { use_data } from "../api.ts";
import { context_href } from "../contexts/actions.tsx";
import { NodesTablePage } from "../contexts/NodesTablePage.tsx";
import { GuidanceEditor } from "./GuidanceField.tsx";

// ── Entries ──────────────────────────────────────────────────────────────────

// Where an entry is edited elsewhere, which it links back to.
function portal_of(entry: GuidanceEntry): { href: string; label: string } {
  if (entry.kind === "global") return { href: context_href(global_context_id), label: "Open Global" };
  if (entry.kind === "context") return { href: context_href(entry.target.slice("context:".length)), label: "Open the context" };
  if (entry.kind === "plugin") return { href: "#/settings", label: "Open in Plugins" };
  return { href: "#/graph", label: "Open the graph" };
}

const placeholders: Record<GuidanceEntry["kind"], string> = {
  global: "Standing guidance given in every conversation, such as how you like answers written.",
  context: "How the assistant should work in this context and those inside it.",
  linking: "Which entities and links to make, how items in different apps relate, and what to do with them, such as: a task that names a project's note is part_of that project's context.",
  plugin: "How this app works and how you want it used, such as: tasks tagged Someday are not due.",
};

const convention_placeholder = "How things are named, formatted and organised, which you follow too, such as: tasks are titled with a verb first.";

function Entry({ entry, focus, title }: { entry: GuidanceEntry; focus: string | null; title?: string }) {
  const key = guidance_key(entry.target, entry.guidance_kind);
  const focused = focus === key;
  const [adding, set_adding] = useState(false);
  const portal = portal_of(entry);
  const shown = title ?? entry.label;
  return (
    <article id={guidance_anchor(key)} className={`card guidance-entry${focused ? " picked" : ""}`} aria-label={shown} style={entry.depth ? ({ "--guidance-depth": entry.depth } as CSSProperties) : undefined}>
      <div className="card-head">
        <span>
          <strong>{shown}</strong> {entry.is_archived && <span className="badge">archived</span>}
        </span>
        <a href={portal.href}>{portal.label}</a>
      </div>
      {entry.text || adding ? (
        <GuidanceEditor target={entry.target} kind={entry.guidance_kind} stored={entry.text} label={shown} placeholder={entry.guidance_kind === "convention" ? convention_placeholder : placeholders[entry.kind]} />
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

// Each place's guidance, edited whole, and the blueprints, scrolled to the entry the route names, which is marked.
function GuidancePlaces({ focus }: { focus: string | null }) {
  const overview = use_data((api) => api.list_guidance());
  const loaded = overview.data !== undefined && overview.data !== null;
  useEffect(() => {
    if (!focus || !loaded) return;
    document.getElementById(guidance_anchor(focus))?.scrollIntoView({ block: "start" });
  }, [focus, loaded]);
  return (
    <Loaded resource={overview}>
        {(all) => (
          <>
            <Section title="Global">
              <p className="muted small">Given in every conversation, wherever it starts.</p>
              <Entry entry={all.global} title="Everywhere" focus={focus} />
            </Section>
            <Section title={`Contexts · ${all.contexts.length}`}>
              <p className="muted small">Given in each context's conversations and those of the contexts inside it.</p>
              {all.contexts.length === 0 ? (
                <Empty title="No contexts yet" hint="Make a context from the tree; its guidance shows here." />
              ) : (
                <div className="guidance-list">
                  {all.contexts.map((entry) => (
                    <Entry key={entry.target} entry={entry} focus={focus} />
                  ))}
                </div>
              )}
            </Section>
            <Section title="Linking">
              <p className="muted small">How information is linked together and used: given whole to the graph's specialist and shortened to the conversation.</p>
              <Entry entry={all.linking} focus={focus} />
            </Section>
            <Section title={`Apps and plugins · ${all.plugins.length}`}>
              <p className="muted small">Given whole to each app's or plugin's specialist, after what it says of itself, and shortened to the conversation.</p>
              {all.plugins.length === 0 ? (
                <Empty title="No apps or plugins yet" hint="Turn on a collector or a tool plugin under Settings → Plugins." />
              ) : (
                <div className="guidance-list">
                  {all.plugins.map((entry) => (
                    <Entry key={entry.target} entry={entry} focus={focus} />
                  ))}
                </div>
              )}
            </Section>
            <Section title={`Conventions · ${all.conventions.filter((entry) => entry.text).length}`}>
              <p className="muted small">How things are named, formatted and organised, which you follow too; given with the guidance of the same place.</p>
              <div className="guidance-list">
                {all.conventions.map((entry) => (
                  <Entry key={guidance_key(entry.target, "convention")} entry={entry} title={entry.target === "global" ? "Everywhere" : entry.label} focus={focus} />
                ))}
              </div>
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
  );
}

// ── Page ─────────────────────────────────────────────────────────────────────

// The page: each place's guidance above every guidance node in the nodes table.
export function GuidancePage({ focus = null }: { focus?: string | null }) {
  return (
    <NodesTablePage
      initial_type={guidance_type}
      lock_type
      title="Guidance"
      empty_title="No guidance yet"
      icon={<Icon icon={Compass} />}
      subtitle={`How you want the assistant to work and the conventions you keep, in one place, each up to ${longest_guidance.toLocaleString("en")} characters and kept as guidance entries given where they take effect: editing here or on a context's page or under Plugins changes the same entries. The assistant may propose changes from your conversations, which wait in the Inbox.`}
      panel={<GuidancePlaces focus={focus} />}
    />
  );
}

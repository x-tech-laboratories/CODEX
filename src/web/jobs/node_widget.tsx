// What a job node adds to its node page and to the unified table of nodes: whether it is on or off, its trigger/schedule
// in plain words, and a link to its runs on the Jobs page.

// ── Imports ──────────────────────────────────────────────────────────────────

import { checked_schedule, describe_schedule } from "@x-tech-laboratories/x-app/cron";

import type { Entry } from "../../shared/entries/model.ts";
import { job_schedule_limits, job_type } from "../../shared/jobs/model.ts";
import { register_node_type } from "../contexts/node_types.tsx";

// ── Helpers ──────────────────────────────────────────────────────────────────

function status_label(entry: Entry): string {
  return entry.attributes.is_on === false ? "Off" : "On";
}

function schedule_label(entry: Entry): string {
  try {
    return describe_schedule(checked_schedule(entry.attributes.schedule, job_schedule_limits));
  } catch {
    return "Scheduled";
  }
}

// ── Widget ───────────────────────────────────────────────────────────────────

function JobParts({ entry }: { entry: Entry }) {
  return (
    <div className="node-type-parts">
      <div className="row gap-sm">
        <span className="pill">{status_label(entry)}</span>
        <span className="muted">{schedule_label(entry)}</span>
        <a className="button" href={`#/jobs/${encodeURIComponent(entry.id)}`}>
          Open job
        </a>
      </div>
    </div>
  );
}

register_node_type(job_type, {
  widget: ({ entry }) => <JobParts entry={entry} />,
  columns: [
    { id: "status", label: "Status", value: (entry) => status_label(entry) },
    { id: "when", label: "When", value: (entry) => schedule_label(entry) },
  ],
});

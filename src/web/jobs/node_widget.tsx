// What a job node adds to its node page and to the unified table of nodes: whether it is on or off, its trigger/schedule
// in plain words, and a link to its runs on the Jobs page.

// ── Imports ──────────────────────────────────────────────────────────────────

import { Switch } from "@x-tech-laboratories/x-app/web/react/controls";
import { FormRow } from "@x-tech-laboratories/x-app/web/react/layout";

import { attempt, calls, succeeds } from "../api.ts";

import type { Entry } from "../../shared/entries/model.ts";
import { job_type, type JobSchedule } from "../../shared/jobs/model.ts";
import { checked_job_schedule, describe_job_schedule } from "../../shared/jobs/schedule.ts";
import { register_node_type } from "../contexts/node_types.tsx";
import { JobScheduleFields } from "./JobDialog.tsx";
import { group_of } from "../../shared/entries/model.ts";

// ── Helpers ──────────────────────────────────────────────────────────────────

function status_label(entry: Entry): string {
  return group_of(entry.attributes, job_type).is_on === false ? "Off" : "On";
}

function schedule_label(entry: Entry): string {
  try {
    return describe_job_schedule(checked_job_schedule(group_of(entry.attributes, job_type).schedule));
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
  initial: () => ({ instruction: "", schedule: { kind: "every", every: 1, unit: "days" }, only_when_changed: false }),
  ready: (attributes) => String(attributes.instruction ?? "").trim() !== "",
  form: ({ attributes, on_change }) => (
    <>
      <FormRow label="What it does" id="new-job-instruction" hint="Written as you would ask it in a conversation; each run sends it as the message.">
        <textarea id="new-job-instruction" rows={4} value={String(attributes.instruction ?? "")} onChange={(event) => on_change({ ...attributes, instruction: event.target.value })} />
      </FormRow>
      <JobScheduleFields schedule={attributes.schedule as JobSchedule} on_change={(schedule) => on_change({ ...attributes, schedule })} />
      <FormRow label="Only when something changed" id="new-job-changed" hint="Skips a run when nothing beneath its node changed since the last.">
        <Switch label="Only when something changed" checked={Boolean(attributes.only_when_changed)} on_change={(only_when_changed) => on_change({ ...attributes, only_when_changed })} />
      </FormRow>
    </>
  ),
  columns: [
    {
      id: "status",
      label: "On",
      value: (entry) => (
        <Switch label={`${entry.title} is on`} checked={status_label(entry) === "On"} on_change={(on) => void succeeds(() => calls().set_job_on(entry.id, on))} />
      ),
    },
    { id: "when", label: "When", value: (entry) => schedule_label(entry) },
    {
      id: "run",
      label: "Run",
      value: (entry) => (
        <button type="button" onClick={() => void attempt(() => calls().run_job_now(entry.id), `Started “${entry.title}”.`)}>
          Run now
        </button>
      ),
    },
  ],
});

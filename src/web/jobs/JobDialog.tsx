// Making or changing a job: its title, what it does, where, when it runs, its condition and its limits.

// ── Imports ──────────────────────────────────────────────────────────────────

import { useState } from "react";
import { NumberField, Segmented, Select, Switch } from "@x-tech-laboratories/x-app/web/react/controls";
import { Dialog, open_dialog } from "@x-tech-laboratories/x-app/web/react/dialog";
import { FormGroup, FormRow } from "@x-tech-laboratories/x-app/web/react/layout";

import { global_context_id, global_first } from "../../shared/contexts/model.ts";
import { codex_events, default_limits, job_type, source_app_events, type IntervalUnit, type Job, type JobEventKind, type JobEventSource, type JobFields, type JobSchedule } from "../../shared/jobs/model.ts";
import { attempt, calls, succeeds, use_data } from "../api.ts";
import { new_node } from "../contexts/NewNodeDialog.tsx";

// ── Dialog ───────────────────────────────────────────────────────────────────

const weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const blank = (context_id: string | null): JobFields => ({
  title: "",
  instruction: "",
  context_id,
  schedule: { kind: "every", every: 1, unit: "days" },
  only_when_changed: false,
  limits: default_limits,
});

// Opens the dialog for a new job in the context given, or to change the job given.
export function job_dialog(given: { job?: Job; context_id?: string | null } = {}): void {
  if (!given.job) return new_node({ parent: given.context_id ? { id: given.context_id, name: "" } : null, type: job_type });
  open_dialog((close) => <JobDialog job={given.job ?? null} context_id={given.context_id ?? null} on_close={close} />);
}

function JobDialog({ job, context_id, on_close }: { job: Job | null; context_id: string | null; on_close: () => void }) {
  const [fields, set_fields] = useState<JobFields>(job ? { title: job.title, instruction: job.instruction, context_id: job.context_id, schedule: job.schedule, only_when_changed: job.only_when_changed, limits: job.limits } : blank(context_id));
  const contexts = use_data((api) => api.list_contexts(false));
  const change = (more: Partial<JobFields>) => set_fields((before) => ({ ...before, ...more }));
  const { schedule } = fields;
  const save = async () => {
    const done = job ? await succeeds(() => calls().change_job(job.id, fields), "Saved.") : (await attempt(() => calls().add_job(fields), "The job is made.")) !== undefined;
    if (done) on_close();
  };
  return (
    <Dialog
      title={job ? "Change the job" : "New job"}
      subtitle="Work the assistant does on its own, on a schedule, in a conversation of its own."
      on_close={on_close}
      form={{
        submit_label: job ? "Save" : "Make",
        on_submit: (event) => {
          event.preventDefault();
          void save();
        },
      }}
      buttons={<button type="button" onClick={on_close}>Cancel</button>}
    >
      <FormRow label="Title" id="job-title">
        <input id="job-title" value={fields.title} maxLength={120} autoFocus onChange={(event) => change({ title: event.target.value })} />
      </FormRow>
      <FormRow label="What it does" id="job-instruction" hint="Written as you would ask it in a conversation; each run sends it as the message.">
        <textarea id="job-instruction" rows={4} value={fields.instruction} onChange={(event) => change({ instruction: event.target.value })} />
      </FormRow>
      <FormRow label="Works in" id="job-context">
        <Select<string> bare id="job-context" label="Works in" value={fields.context_id ?? global_context_id} options={global_first(contexts.data ?? []).map((context): [string, string] => [context.id, context.name])} on_change={(value) => change({ context_id: value })} />
      </FormRow>
      <JobScheduleFields schedule={schedule} on_change={(next) => change({ schedule: next })} />
      <FormRow label="Only when something changed" id="job-changed" hint="Skips a run, with no call to the engine, when nothing in its context changed since the last.">
        <Switch label="Only when something changed" checked={fields.only_when_changed} on_change={(on) => change({ only_when_changed: on })} />
      </FormRow>
      <FormGroup summary="Limits">
        <FormRow label="Rounds a run" id="job-rounds">
          <NumberField label="Rounds a run" bare min={1} max={20} value={fields.limits.max_rounds} on_change={(value) => change({ limits: { ...fields.limits, max_rounds: value ?? default_limits.max_rounds } })} />
        </FormRow>
        <FormRow label="Tokens a run" id="job-tokens">
          <NumberField label="Tokens a run" bare min={1000} max={1_000_000} step={1000} value={fields.limits.max_tokens} on_change={(value) => change({ limits: { ...fields.limits, max_tokens: value ?? default_limits.max_tokens } })} />
        </FormRow>
        <FormRow label="Runs a day" id="job-runs">
          <NumberField label="Runs a day" bare min={1} max={288} value={fields.limits.max_runs_per_day} on_change={(value) => change({ limits: { ...fields.limits, max_runs_per_day: value ?? default_limits.max_runs_per_day } })} />
        </FormRow>
      </FormGroup>
    </Dialog>
  );
}

// When a job runs: every so often, at a time on chosen days, once, or on an event; shared with the New dialog.
export function JobScheduleFields({ schedule, on_change }: { schedule: JobSchedule; on_change: (schedule: JobSchedule) => void }) {
  return (
    <>
        <FormRow label="Runs" id="job-when">
          <Segmented<"every" | "at" | "once" | "event">
            label="Runs"
            choices={[
              { value: "every", label: "Every so often" },
              { value: "at", label: "At a time" },
              { value: "once", label: "Once" },
              { value: "event", label: "On an event" },
            ]}
            value={schedule.kind}
            on_change={(kind) =>
              on_change(
                  kind === "every"
                    ? { kind, every: 1, unit: "days" }
                    : kind === "at"
                      ? { kind, time: "08:00", weekdays: [1, 2, 3, 4, 5] }
                      : kind === "once"
                        ? { kind, at: new Date(Date.now() + 3_600_000).toISOString().slice(0, 16) + ":00.000Z" }
                        : { kind, source: "source_app", event: "item_appeared" },
              )
            }
          />
        </FormRow>
        {schedule.kind === "every" ? (
          <FormRow label="Every" id="job-every" hint="At least every 5 minutes.">
            <div className="job-every">
              <NumberField label="Every" bare min={1} value={schedule.every} on_change={(every) => on_change({ ...schedule, every: every ?? 1 })} />
              <Select<IntervalUnit> bare label="Unit" value={schedule.unit} options={[["minutes", "minutes"], ["hours", "hours"], ["days", "days"]]} on_change={(unit) => on_change({ ...schedule, unit })} />
            </div>
          </FormRow>
        ) : schedule.kind === "at" ? (
          <>
            <FormRow label="At" id="job-time" hint="This device's local time.">
              <input id="job-time" type="time" value={schedule.time} onChange={(event) => on_change({ ...schedule, time: event.target.value })} />
            </FormRow>
            <FormRow label="On" id="job-days">
              <div className="job-days" role="group" aria-label="On these days">
                {weekdays.map((day, at) => (
                  <label key={day}>
                    <input
                      type="checkbox"
                      checked={schedule.weekdays.includes(at)}
                      onChange={(event) => on_change({ ...schedule, weekdays: event.target.checked ? [...schedule.weekdays, at].sort() : schedule.weekdays.filter((each) => each !== at) })}
                    />{" "}
                    {day}
                  </label>
                ))}
              </div>
            </FormRow>
          </>
        ) : schedule.kind === "once" ? (
          <FormRow label="Date and time (UTC)" id="job-once" hint="ISO date and time, such as 2026-12-10T09:00:00Z.">
            <input id="job-once" type="text" value={schedule.at} onChange={(event) => on_change({ kind: "once", at: event.target.value })} />
          </FormRow>
        ) : (
          <>
            <FormRow label="Event source" id="job-event-source">
              <Select<JobEventSource>
                bare
                id="job-event-source"
                label="Event source"
                value={schedule.source}
                options={[
                  ["source_app", "Source app (at refresh)"],
                  ["codex", "CODEX"],
                ]}
                on_change={(source) => on_change({ kind: "event", source, event: source === "source_app" ? source_app_events[0] : codex_events[0], filter: schedule.filter })}
              />
            </FormRow>
            <FormRow label="Event" id="job-event-kind">
              <Select<JobEventKind>
                bare
                id="job-event-kind"
                label="Event"
                value={schedule.event}
                options={(schedule.source === "source_app" ? source_app_events : codex_events).map((each): [JobEventKind, string] => [each, each.replace(/_/g, " ")])}
                on_change={(event) => on_change({ ...schedule, event })}
              />
            </FormRow>
            {schedule.source === "source_app" ? (
              <FormRow label="Collector filter (optional)" id="job-event-collector" hint="Leave empty for any collector.">
                <input
                  id="job-event-collector"
                  type="text"
                  value={schedule.filter?.collector ?? ""}
                  onChange={(event) => on_change({ ...schedule, filter: { ...schedule.filter, collector: event.target.value || undefined } })}
                />
              </FormRow>
            ) : (
              <FormRow label="Entry type filter (optional)" id="job-event-entry-type" hint="Leave empty for any entry type.">
                <input
                  id="job-event-entry-type"
                  type="text"
                  value={schedule.filter?.entry_type ?? ""}
                  onChange={(event) => on_change({ ...schedule, filter: { ...schedule.filter, entry_type: event.target.value || undefined } })}
                />
              </FormRow>
            )}
          </>
        )}
    </>
  );
}

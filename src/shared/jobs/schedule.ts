// Validation, description, due-checking and event-matching for job triggers: repeating time schedules, one-shot time
// schedules, and source-app / CODEX event triggers.

// ── Imports ──────────────────────────────────────────────────────────────────

import { checked_schedule, describe_schedule, is_due, next_due } from "@x-tech-laboratories/x-app/cron";
import type { SqlDatabase } from "@x-tech-laboratories/x-app/sql";

import { global_context_id } from "../contexts/model.ts";
import { with_beneath } from "../entries/parents.ts";
import type { AppEvent } from "../events.ts";
import { codex_events, job_schedule_limits, source_app_events, type EventFilter, type EventSchedule, type JobEventKind, type JobSchedule } from "./model.ts";

// ── Validation ───────────────────────────────────────────────────────────────

function checked_filter(given: unknown): EventFilter | undefined {
  if (given === undefined || given === null) return undefined;
  if (typeof given !== "object" || Array.isArray(given)) throw new Error("An event trigger's filter is an object.");
  const raw = given as Record<string, unknown>;
  const filter: EventFilter = {};
  if (typeof raw.collector === "string" && raw.collector.trim()) filter.collector = raw.collector.trim();
  if (typeof raw.node_id === "string" && raw.node_id.trim()) filter.node_id = raw.node_id.trim();
  if (typeof raw.entry_type === "string" && raw.entry_type.trim()) filter.entry_type = raw.entry_type.trim();
  return Object.keys(filter).length > 0 ? filter : undefined;
}

export function checked_job_schedule(given: unknown): JobSchedule {
  if (given && typeof given === "object" && !Array.isArray(given)) {
    const raw = given as Record<string, unknown>;
    if (raw.kind === "once") {
      const at = typeof raw.at === "string" ? raw.at.trim() : "";
      if (!at || Number.isNaN(Date.parse(at))) throw new Error("A one-shot job needs a valid ISO date and time in at.");
      return { kind: "once", at: new Date(Date.parse(at)).toISOString() };
    }
    if (raw.kind === "event") {
      const source = raw.source;
      const event = raw.event;
      if (source !== "source_app" && source !== "codex") throw new Error('An event trigger source is "source_app" or "codex".');
      const allowed: readonly string[] = source === "source_app" ? source_app_events : codex_events;
      if (typeof event !== "string" || !allowed.includes(event)) throw new Error(`For ${source}, event must be one of: ${allowed.join(", ")}.`);
      const filter = checked_filter(raw.filter);
      return filter ? { kind: "event", source, event: event as JobEventKind, filter } : { kind: "event", source, event: event as JobEventKind };
    }
  }
  return checked_schedule(given, job_schedule_limits);
}

// ── Descriptions ─────────────────────────────────────────────────────────────

const event_labels: Record<JobEventKind, string> = {
  item_appeared: "when an item appears",
  item_changed: "when an item changes",
  item_missing: "when an item goes missing",
  conversation_ended: "when a conversation ends",
  entry_added: "when an entry is added",
  entry_changed: "when an entry changes",
  proposal_decided: "when a proposal is decided",
};

export function describe_job_schedule(schedule: JobSchedule): string {
  if (schedule.kind === "once") return `once at ${schedule.at.slice(0, 16).replace("T", " ")} UTC`;
  if (schedule.kind === "event") {
    const base = event_labels[schedule.event] ?? `on ${schedule.event}`;
    const extras = [schedule.filter?.collector, schedule.filter?.entry_type].filter(Boolean);
    return extras.length > 0 ? `${base} (${extras.join(", ")})` : base;
  }
  return describe_schedule(schedule);
}

// ── Due & matching ───────────────────────────────────────────────────────────

export function next_job_due(schedule: JobSchedule, last_turn: number, created_at: number): string {
  if (schedule.kind === "event") return "";
  if (schedule.kind === "once") return last_turn > created_at ? "" : schedule.at;
  return new Date(next_due(schedule, last_turn)).toISOString();
}

export function is_job_due(schedule: JobSchedule, last_turn: number, created_at: number, now: number): boolean {
  if (schedule.kind === "event") return false;
  if (schedule.kind === "once") return last_turn <= created_at && Date.parse(schedule.at) <= now;
  return is_due(schedule, last_turn, now);
}

export function matches_event_trigger(
  database: SqlDatabase,
  job: { id: string; context_id: string; conversation_id: string },
  schedule: EventSchedule,
  event: AppEvent,
): boolean {
  if (schedule.source !== event.source || schedule.event !== event.event) return false;
  if (event.ref_id && (event.ref_id === job.id || event.ref_id === job.conversation_id)) return false;
  const filter = schedule.filter;
  if (filter?.collector && event.collector !== filter.collector) return false;
  if (filter?.entry_type && event.entry_type !== filter.entry_type) return false;
  const branch = filter?.node_id || job.context_id || "";
  if (branch && branch !== global_context_id && event.node_id) {
    return with_beneath(database, [branch]).includes(event.node_id);
  }
  return true;
}

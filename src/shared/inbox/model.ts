// The shapes the Inbox hands the page and other programs. The page imports only these types.

// ── Imports ──────────────────────────────────────────────────────────────────

import type { BlueprintProposal } from "../blueprints/model.ts";
import type { Entry, ProposedEntryLink } from "../entries/model.ts";
import type { GuidanceProposal } from "../guidance/model.ts";
import type { Interest } from "../interests/model.ts";
import type { JobRun } from "../jobs/model.ts";
import type { Proposal } from "../policy/model.ts";

// ── Entries ──────────────────────────────────────────────────────────────────

// A proposed change, a proposed entry or link between entries, a proposed blueprint or change to one, a proposed interest, a
// job's run that ended badly, or the day's digest of background work.
export type InboxKind = "change" | "link" | "entry" | "blueprint" | "blueprint_change" | "interest" | "job_run" | "digest";

export interface InboxEntry {
  // The kind and the id, unique across the Inbox.
  key: string;
  kind: InboxKind;
  // The proposal's, link's, entry's, blueprint's, change's, interest's or run's id.
  id: string;
  // What it is, in plain words.
  title: string;
  // A line more: its evidence, why it waits, or how a run ended.
  detail: string;
  made_by: string;
  created_at: string;
  // The conversation it came from, if any, by id and title, and the job whose conversation that is.
  conversation_id: string;
  conversation_title: string;
  job_title: string;
  // The page's route that opens it.
  route: string;
  proposal?: Proposal;
  link?: ProposedEntryLink;
  entry?: Entry;
  blueprint?: BlueprintProposal;
  interest?: Interest;
  run?: JobRun;
  // For a proposed change to the user's guidance: which, as it reads now and as it would read.
  guidance?: GuidanceProposal;
}

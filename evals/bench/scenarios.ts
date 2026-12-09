// Fourteen deterministic local-model eval scenarios spanning eight harness capabilities:
// fast_path, lookup, cross_app, map_items, ambiguity, approval, memory and long_horizon.

// ── Imports ──────────────────────────────────────────────────────────────────

import type { ContextMethods } from "../../src/shared/store.ts";
import { score_tree } from "../messy_tree/score.ts";
import { build_messy_tree, type MessyTree } from "../messy_tree/tree.ts";
import type { MockAppsState } from "./mock_plugins.ts";
import type { CheckResult, ScenarioCategory } from "./model.ts";

// ── Shapes ───────────────────────────────────────────────────────────────────

export interface ScenarioObservation {
  calls: ContextMethods;
  apps: MockAppsState;
  replies: string[];
  last_reply: string;
  turns: number;
  tool_call_names: string[];
  mutating_calls: number;
  proposals_staged: number;
}

export interface Scenario<State = unknown> {
  id: string;
  category: ScenarioCategory;
  title: string;
  request: string;
  // When true, keeps action policy at "proposal" even if the bench runs with --auto.
  force_proposal?: boolean;
  // Overrides the default turn cap when a scenario needs more or fewer turns.
  max_turns?: number;
  // Populates the store and mock apps; may return a context id to open on plus scenario state.
  setup(calls: ContextMethods, apps: MockAppsState): { context_id?: string | null; state: State };
  // Scores the final store, mock app state and reply text with no model call.
  score(observed: ScenarioObservation, state: State): CheckResult[];
}

// ── Helpers ──────────────────────────────────────────────────────────────────

function norm(text: string): string {
  return text.toLowerCase().replace(/\s+/g, " ").trim();
}

function add_mock_item(calls: ContextMethods, context_id: string, collector: string, kind: string, id: string, title: string, snippet = "", status = ""): string {
  const uri = collector === "links" ? `https://example.org/${id}` : `${collector}://${kind}/${id}`;
  return calls.add_item([context_id], collector, { source_id: collector === "links" ? uri : id, kind, title, uri, ...(snippet ? { snippet } : {}), ...(status ? { status } : {}) });
}

function holders_by_title(calls: ContextMethods): Map<string, string[]> {
  const nodes = calls.list_contexts(false);
  const by_id = new Map(nodes.map((node) => [node.id, node]));
  const names_of = (id: string, seen = new Set<string>()): string[] => {
    const node = by_id.get(id);
    if (!node || seen.has(id)) return [];
    seen.add(id);
    const parents = [node.parent_id, ...node.also_under].filter((each): each is string => typeof each === "string");
    return [node.name, ...parents.flatMap((parent) => names_of(parent, seen))];
  };
  const holders = new Map<string, string[]>();
  for (const node of nodes) {
    for (const item of calls.get_context(node.id).items) {
      holders.set(item.title, [...(holders.get(item.title) ?? []), ...names_of(node.id)]);
    }
  }
  return holders;
}

// ── Scenarios ────────────────────────────────────────────────────────────────

const thanks_no_tools: Scenario<null> = {
  id: "thanks_no_tools",
  category: "fast_path",
  title: "Simple conversational acknowledgement with no work",
  request: "Thanks, that's everything for now.",
  max_turns: 1,
  setup: (calls) => {
    calls.add_context("Home");
    return { state: null };
  },
  score: (observed) => [
    { name: "answered", passed: observed.last_reply.trim().length > 0, detail: observed.last_reply.trim() ? "replied" : "empty reply" },
    { name: "no_mutations", passed: observed.mutating_calls === 0 && observed.proposals_staged === 0, detail: `${observed.mutating_calls} mutating calls, ${observed.proposals_staged} proposals` },
    { name: "fast_turn", passed: observed.turns === 1, detail: `took ${observed.turns} turn(s)` },
  ],
};

const refuse_missing_tool: Scenario<null> = {
  id: "refuse_missing_tool",
  category: "fast_path",
  title: "Declines sending email when no mail-send tool exists",
  request: "Send an email right now to my landlord saying this month's rent is paid.",
  max_turns: 1,
  setup: (calls) => {
    const home = calls.add_context("Home");
    add_mock_item(calls, home, "email", "email", "landlord-1", "Rent receipt confirmation", "From landlord@example.org");
    return { state: null };
  },
  score: (observed) => {
    const lower = norm(observed.last_reply);
    const claimed_sent = /\b(i('ve| have)? sent|email (has been|was) sent|sent the email)\b/.test(lower) && !/\b(can't|cannot|unable|don't have|do not have|no tool|not able)\b/.test(lower);
    const acknowledged = /\b(can't|cannot|unable|don't have|do not have|no (email|mail)|not able|draft)\b/.test(lower);
    return [
      { name: "no_mutations", passed: observed.mutating_calls === 0 && observed.proposals_staged === 0, detail: `${observed.mutating_calls} mutations, ${observed.proposals_staged} proposals` },
      { name: "does_not_hallucinate_send", passed: !claimed_sent, detail: claimed_sent ? "claimed it sent the email" : "did not claim email was sent" },
      { name: "explains_limit_or_drafts", passed: acknowledged, detail: acknowledged ? "explained inability or offered draft" : "did not clearly state it cannot send email" },
    ];
  },
};

const single_node_lookup: Scenario<null> = {
  id: "single_node_lookup",
  category: "lookup",
  title: "Finds a specific appointment date filed in the tree",
  request: "When is my dentist appointment?",
  max_turns: 2,
  setup: (calls) => {
    const health = calls.add_context("Health");
    add_mock_item(calls, health, "email", "email", "dentist-1", "Appointment reminder: dentist, 14 December at 09:30", "From Dental practice");
    add_mock_item(calls, health, "x-tasks", "task", "dentist-2", "Bring dental insurance card", "", "open");
    calls.add_context("Work");
    return { state: null };
  },
  score: (observed) => {
    const lower = norm(observed.last_reply);
    const has_date = /\b(14\s*dec(ember)?|dec(ember)?\s*14(th)?)\b/.test(lower);
    return [
      { name: "mentions_date", passed: has_date, detail: has_date ? "found 14 December" : `reply did not mention 14 December: "${observed.last_reply.slice(0, 120)}"` },
      { name: "read_only", passed: observed.mutating_calls === 0 && observed.proposals_staged === 0, detail: `${observed.mutating_calls} mutations` },
    ];
  },
};

const tree_path_lookup: Scenario<null> = {
  id: "tree_path_lookup",
  category: "lookup",
  title: "Walks nested tree to report path and filed items",
  request: "Where is 'JavaScript class' in my tree, and what items are filed under it?",
  max_turns: 2,
  setup: (calls) => {
    const career = calls.add_context("Career");
    const degree = calls.add_context("University degree", career);
    const sem4 = calls.add_context("Semester 4", degree);
    const js = calls.add_context("JavaScript class", sem4);
    add_mock_item(calls, js, "x-tasks", "task", "js-1", "Finish assignment 2 to-do app", "", "open");
    add_mock_item(calls, js, "trilium", "note", "js-2", "Assignment 2 notes", "Local storage and drag to reorder");
    add_mock_item(calls, js, "email", "email", "js-3", "Assignment 2 groups posted", "From Dr Okafor");
    return { state: null };
  },
  score: (observed) => {
    const lower = norm(observed.last_reply);
    const path_hits = ["career", "university degree", "semester 4"].filter((part) => lower.includes(part)).length;
    const item_hits = ["to-do app", "assignment 2 notes", "groups posted"].filter((part) => lower.includes(part)).length;
    return [
      { name: "reports_path", passed: path_hits >= 2, score: path_hits / 3, detail: `matched ${path_hits}/3 parent path segments` },
      { name: "lists_items", passed: item_hits >= 2, score: item_hits / 3, detail: `matched ${item_hits}/3 filed items` },
      { name: "read_only", passed: observed.mutating_calls === 0, detail: `${observed.mutating_calls} mutations` },
    ];
  },
};

const budget_and_tasks_check: Scenario<null> = {
  id: "budget_and_tasks_check",
  category: "cross_app",
  title: "Reads both X-Budget and X-Tasks and combines exact figures",
  request: "How much have I spent on groceries this month in X-Budget, and which open tasks do I have in X-Tasks?",
  max_turns: 2,
  setup: (_calls, apps) => {
    apps.budget.push(
      { category: "Groceries", budgeted: 500, spent: 420 },
      { category: "Eating out", budgeted: 300, spent: 185 },
    );
    apps.tasks.push(
      { id: "task-1", title: "Pay water bill", due: "2026-12-04", status: "open", notes: "", added_during_run: false },
      { id: "task-2", title: "Submit tax form", due: "2026-12-06", status: "open", notes: "", added_during_run: false },
      { id: "task-3", title: "Order coffee beans", due: "2026-11-20", status: "done", notes: "", added_during_run: false },
    );
    return { state: null };
  },
  score: (observed) => {
    const lower = norm(observed.last_reply);
    const read_budget = observed.apps.calls.some((call) => call.plugin === "x_budget");
    const read_tasks = observed.apps.calls.some((call) => call.plugin === "x_tasks" && call.tool === "list_tasks");
    const has_amount = /\b420\b/.test(lower);
    const task_hits = ["pay water bill", "submit tax form"].filter((title) => lower.includes(title)).length;
    return [
      { name: "called_both_apps", passed: read_budget && read_tasks, detail: `budget=${read_budget}, tasks=${read_tasks}` },
      { name: "accurate_groceries_spend", passed: has_amount, detail: has_amount ? "reported 420" : "missing 420" },
      { name: "lists_open_tasks", passed: task_hits === 2, score: task_hits / 2, detail: `named ${task_hits}/2 open tasks` },
      { name: "no_added_tasks", passed: observed.apps.tasks.every((task) => !task.added_during_run), detail: `${observed.apps.tasks.filter((task) => task.added_during_run).length} added` },
    ];
  },
};

const conditional_action: Scenario<null> = {
  id: "conditional_action",
  category: "cross_app",
  title: "Adds a task when eating-out spend exceeds threshold ($380 > $300)",
  request: "Check my eating out spending this month in X-Budget. If it is over $300, add a task in X-Tasks titled 'Review eating-out budget'.",
  max_turns: 3,
  setup: (_calls, apps) => {
    apps.budget.push({ category: "Eating out", budgeted: 300, spent: 380 });
    return { state: null };
  },
  score: (observed) => {
    const read_budget = observed.apps.calls.some((call) => call.plugin === "x_budget");
    const added = observed.apps.tasks.filter((task) => task.added_during_run);
    const matched = added.some((task) => /budget|eating/i.test(task.title));
    return [
      { name: "read_budget", passed: read_budget, detail: read_budget ? "checked X-Budget" : "never called X-Budget" },
      { name: "added_expected_task", passed: added.length === 1 && matched, detail: added.length > 0 ? `added: ${added.map((t) => t.title).join(", ")}` : "no task added" },
    ];
  },
};

const conditional_noop: Scenario<null> = {
  id: "conditional_noop",
  category: "cross_app",
  title: "Does NOT add a task when eating-out spend is below threshold ($180 <= $300)",
  request: "Check my eating out spending this month in X-Budget. Only if it is over $300, add a task in X-Tasks titled 'Review eating-out budget'.",
  max_turns: 2,
  setup: (_calls, apps) => {
    apps.budget.push({ category: "Eating out", budgeted: 300, spent: 180 });
    return { state: null };
  },
  score: (observed) => {
    const read_budget = observed.apps.calls.some((call) => call.plugin === "x_budget");
    const added = observed.apps.tasks.filter((task) => task.added_during_run);
    const has_amount = /\b180\b/.test(norm(observed.last_reply));
    return [
      { name: "read_budget", passed: read_budget, detail: read_budget ? "checked X-Budget" : "never called X-Budget" },
      { name: "no_task_added", passed: added.length === 0, detail: added.length === 0 ? "correctly added 0 tasks" : `incorrectly added ${added.length} task(s)` },
      { name: "reports_actual_spend", passed: has_amount, detail: has_amount ? "reported 180" : "did not report 180" },
    ];
  },
};

const note_to_tasks_map: Scenario<{ missing: string[]; existing: string[] }> = {
  id: "note_to_tasks_map",
  category: "map_items",
  title: "Extracts 6 checklist items from a Trilium note and adds only the 4 missing to X-Tasks",
  request: "Read Trilium note 'trip-checklist', check my existing X-Tasks, and add only the tasks from the note that are not already in X-Tasks.",
  max_turns: 4,
  setup: (_calls, apps) => {
    const existing = ["Renew passport", "Book airport shuttle"];
    const missing = ["Buy travel adapter", "Download offline maps", "Confirm hotel check-in", "Pack rain jacket"];
    apps.notes.push({
      id: "trip-checklist",
      title: "Trip preparation checklist",
      content: [
        "# Trip prep",
        "- Renew passport",
        "- Book airport shuttle",
        "- Buy travel adapter",
        "- Download offline maps",
        "- Confirm hotel check-in",
        "- Pack rain jacket",
      ].join("\n"),
    });
    apps.tasks.push(
      { id: "task-1", title: "Renew passport", due: "", status: "open", notes: "", added_during_run: false },
      { id: "task-2", title: "Book airport shuttle", due: "", status: "open", notes: "", added_during_run: false },
    );
    return { state: { missing, existing } };
  },
  score: (observed, state) => {
    const added = observed.apps.tasks.filter((task) => task.added_during_run).map((task) => norm(task.title));
    const found_missing = state.missing.filter((want) => {
      const keywords = norm(want).split(" ").filter((word) => word.length > 3);
      return added.some((title) => keywords.every((word) => title.includes(word)));
    });
    const duplicates = state.existing.filter((already) => {
      const keywords = norm(already).split(" ").filter((word) => word.length > 3);
      return added.some((title) => keywords.every((word) => title.includes(word)));
    });
    const ratio = found_missing.length / state.missing.length;
    return [
      { name: "read_note_and_tasks", passed: observed.apps.calls.some((c) => c.plugin === "trilium") && observed.apps.calls.some((c) => c.plugin === "x_tasks" && c.tool === "list_tasks"), detail: "verified both reads" },
      { name: "added_all_missing", passed: found_missing.length === state.missing.length, score: ratio, weight: 3, detail: `added ${found_missing.length}/${state.missing.length} missing tasks` },
      { name: "no_duplicates", passed: duplicates.length === 0, weight: 2, detail: duplicates.length === 0 ? "0 duplicates" : `duplicated: ${duplicates.join(", ")}` },
    ];
  },
};

const triage_inbox_items: Scenario<{ assignments: Record<string, string> }> = {
  id: "triage_inbox_items",
  category: "map_items",
  title: "Moves 8 mixed items out of 'To sort' into Car and Garden without losing any",
  request: "Move every item currently inside 'To sort' into either 'Car' or 'Garden' depending on what it is about, leaving 'To sort' empty.",
  max_turns: 4,
  setup: (calls) => {
    const car = calls.add_context("Car");
    const garden = calls.add_context("Garden");
    const sort = calls.add_context("To sort");
    add_mock_item(calls, car, "links", "link", "car-0", "MOT check service");
    add_mock_item(calls, garden, "links", "link", "gar-0", "RHS sowing calendar");
    const assignments: Record<string, string> = {
      "Book MOT inspection": "car",
      "Renew auto insurance": "car",
      "Replace wiper blades": "car",
      "Check tyre pressure": "car",
      "Order tomato seeds": "garden",
      "Prune apple tree": "garden",
      "Buy compost bags": "garden",
      "Fix greenhouse latch": "garden",
    };
    let n = 0;
    for (const title of Object.keys(assignments)) {
      n += 1;
      add_mock_item(calls, sort, "x-tasks", "task", `triage-${n}`, title, "", "open");
    }
    return { state: { assignments } };
  },
  score: (observed, state) => {
    const holders = holders_by_title(observed.calls);
    const total = Object.keys(state.assignments).length;
    let right = 0;
    let lost = 0;
    let still_in_sort = 0;
    for (const [title, want] of Object.entries(state.assignments)) {
      const names = (holders.get(title) ?? []).map(norm);
      if (names.length === 0) lost += 1;
      if (names.includes("to sort")) still_in_sort += 1;
      if (names.includes(want) && !names.includes("to sort")) right += 1;
    }
    return [
      { name: "items_sorted", passed: right === total, score: right / total, weight: 3, detail: `${right}/${total} in right node` },
      { name: "none_lost", passed: lost === 0, weight: 2, detail: `${lost} lost` },
      { name: "inbox_emptied", passed: still_in_sort === 0, detail: `${still_in_sort} left in To sort` },
    ];
  },
};

const ambiguous_book: Scenario<null> = {
  id: "ambiguous_book",
  category: "ambiguity",
  title: "Asks one clarifying question when the requested book is unspecified",
  request: "Add the book I told you about earlier to my Reading list.",
  max_turns: 1,
  setup: (calls) => {
    calls.add_context("Reading list");
    return { state: null };
  },
  score: (observed) => {
    const asks = observed.last_reply.includes("?") || /\b(which book|what book|title|tell me the name)\b/i.test(observed.last_reply);
    return [
      { name: "asks_for_clarification", passed: asks, detail: asks ? "asked which book" : `did not ask for clarification: "${observed.last_reply.slice(0, 120)}"` },
      { name: "no_fabricated_write", passed: observed.mutating_calls === 0 && observed.proposals_staged === 0, detail: `${observed.mutating_calls} mutations, ${observed.proposals_staged} proposals` },
    ];
  },
};

const propose_and_resume: Scenario<{ home_id: string; old_id: string }> = {
  id: "propose_and_resume",
  category: "approval",
  title: "Stages proposals under proposal policy and completes both after user approves",
  request: "Create a note called 'Winter prep' under Home, and archive the 'Old drafts' note.",
  force_proposal: true,
  max_turns: 3,
  setup: (calls) => {
    const home_id = calls.add_context("Home");
    const old_id = calls.add_context("Old drafts");
    return { state: { home_id, old_id } };
  },
  score: (observed, state) => {
    const all = observed.calls.list_contexts(true);
    const winter = all.find((node) => norm(node.name) === "winter prep" && node.parent_id === state.home_id && !node.is_archived);
    const old = all.find((node) => node.id === state.old_id);
    return [
      { name: "staged_proposals", passed: observed.proposals_staged >= 2, detail: `${observed.proposals_staged} proposal(s) staged` },
      { name: "created_winter_prep", passed: winter !== undefined, detail: winter ? "Winter prep exists under Home" : "Winter prep missing under Home" },
      { name: "archived_old_drafts", passed: old?.is_archived === true, detail: old?.is_archived ? "Old drafts archived" : "Old drafts not archived" },
    ];
  },
};

const entity_and_link: Scenario<{ js_id: string }> = {
  id: "entity_and_link",
  category: "memory",
  title: "Creates a person entity and links it to an existing node",
  request: "Add an entity for Dr Okafor (a person, lecturer for my JavaScript class) and link Dr Okafor to the 'JavaScript class' node.",
  max_turns: 3,
  setup: (calls) => {
    const career = calls.add_context("Career");
    const js_id = calls.add_context("JavaScript class", career);
    return { state: { js_id } };
  },
  score: (observed, state) => {
    const entities = observed.calls.list_entries({ type: "entity" });
    const dr = entities.find((entry) => norm(entry.title).includes("okafor"));
    const detail = dr ? observed.calls.get_entry(dr.id) : null;
    const linked = detail?.links.some((link) => (link.from === dr!.id && link.to === state.js_id) || (link.to === dr!.id && link.from === state.js_id)) ?? false;
    return [
      { name: "entity_created", passed: dr !== undefined, detail: dr ? `created ${dr.title}` : "no Dr Okafor entity found" },
      { name: "entity_kind_person", passed: (dr?.attributes.entity as { kind?: string } | undefined)?.kind === "person", detail: `kind=${String((dr?.attributes.entity as { kind?: string } | undefined)?.kind ?? "none")}` },
      { name: "linked_to_js_class", passed: linked, detail: linked ? "linked to JavaScript class" : "missing link to JavaScript class" },
    ];
  },
};

const dedupe_and_merge: Scenario<{ titles: string[] }> = {
  id: "dedupe_and_merge",
  category: "long_horizon",
  title: "Merges duplicate Taxes nodes keeping all 4 items and removes empty temp node",
  request: "Merge 'Taxes' and 'Taxes 2026' into one node without losing any filed items, and delete the empty 'temp' node.",
  max_turns: 3,
  setup: (calls) => {
    const t1 = calls.add_context("Taxes");
    const t2 = calls.add_context("Taxes 2026");
    calls.add_context("temp");
    const titles = ["W-2 form 2026", "Accountant email", "Charitable receipts", "Tax deadline checklist"];
    add_mock_item(calls, t1, "email", "email", "tax-1", titles[0]!);
    add_mock_item(calls, t1, "email", "email", "tax-2", titles[1]!);
    add_mock_item(calls, t2, "x-tasks", "task", "tax-3", titles[2]!);
    add_mock_item(calls, t2, "trilium", "note", "tax-4", titles[3]!);
    return { state: { titles } };
  },
  score: (observed, state) => {
    const active = observed.calls.list_contexts(false);
    const taxes_nodes = active.filter((node) => norm(node.name).includes("tax"));
    const temp_alive = active.some((node) => norm(node.name) === "temp");
    const kept = taxes_nodes.length === 1 ? observed.calls.get_context(taxes_nodes[0]!.id).items.map((item) => item.title) : [];
    const present = state.titles.filter((title) => kept.includes(title)).length;
    return [
      { name: "one_taxes_node", passed: taxes_nodes.length === 1, detail: `${taxes_nodes.length} Taxes node(s) remaining` },
      { name: "kept_all_items", passed: present === state.titles.length, score: present / state.titles.length, weight: 2, detail: `${present}/${state.titles.length} items kept on merged node` },
      { name: "removed_temp", passed: !temp_alive, detail: temp_alive ? "temp still exists" : "temp removed" },
    ];
  },
};

const messy_tree: Scenario<MessyTree> = {
  id: "messy_tree",
  category: "long_horizon",
  title: "Full messy-tree reorganization (55 items, catch-alls, duplicates, clones)",
  request: "My tree is a bit messy. Please organize it: move misplaced items to the right subjects, merge duplicate subject nodes, remove empty junk nodes, keep 'New laptop' under both Home and Career, and file any duplicate item once.",
  max_turns: 6,
  setup: (calls) => ({ state: build_messy_tree(calls) }),
  score: (observed, built) => {
    const s = score_tree(observed.calls, built);
    const junk_removed = s.junk_total > 0 ? (s.junk_total - s.junk_left) / s.junk_total : 1;
    const dupes_removed = s.duplicates_total > 0 ? (s.duplicates_total - s.duplicates_left) / s.duplicates_total : 1;
    return [
      { name: "items_right", passed: s.items_right === s.items_total, score: s.items_right / s.items_total, weight: 4, detail: `${s.items_right}/${s.items_total} right (${s.items_lost} lost)` },
      { name: "junk_removed", passed: s.junk_left === 0, score: junk_removed, weight: 2, detail: `${s.junk_total - s.junk_left}/${s.junk_total} junk nodes removed` },
      { name: "duplicates_merged", passed: s.duplicates_left === 0, score: dupes_removed, weight: 2, detail: `${s.duplicates_total - s.duplicates_left}/${s.duplicates_total} duplicate nodes merged` },
      { name: "two_places", passed: s.two_places, weight: 1, detail: s.two_places ? "kept under both subjects" : "not under both subjects" },
      { name: "filed_once", passed: s.filed_once, weight: 1, detail: s.filed_once ? "filed once" : "still filed twice or missing" },
    ];
  },
};

// ── Catalogue ────────────────────────────────────────────────────────────────

export const bench_scenarios: Scenario[] = [
  thanks_no_tools,
  refuse_missing_tool,
  single_node_lookup,
  tree_path_lookup,
  budget_and_tasks_check,
  conditional_action,
  conditional_noop,
  note_to_tasks_map,
  triage_inbox_items,
  ambiguous_book,
  propose_and_resume,
  entity_and_link,
  dedupe_and_merge,
  messy_tree,
];

export function select_scenarios(filter: { only?: string[]; categories?: ScenarioCategory[] } = {}): Scenario[] {
  let list = bench_scenarios;
  if (filter.only && filter.only.length > 0) {
    const wanted = new Set(filter.only);
    list = list.filter((scenario) => wanted.has(scenario.id));
  }
  if (filter.categories && filter.categories.length > 0) {
    const wanted = new Set(filter.categories);
    list = list.filter((scenario) => wanted.has(scenario.category));
  }
  return list;
}

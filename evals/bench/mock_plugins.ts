// In-memory mock tool plugins (X-Tasks, X-Budget, Trilium) for deterministic cross-app and map-over-items evals.
// Every read and mutation is recorded in state so scorers check actual tool side effects rather than model claims.

// ── Imports ──────────────────────────────────────────────────────────────────

import { define_plugin } from "@x-tech-laboratories/x-app/plugins";

import type { ContextPlugin, ContextPluginApi } from "../../src/shared/collectors/host.ts";
import type { PluginTool } from "../../src/shared/tools/tool.ts";

// ── State ────────────────────────────────────────────────────────────────────

export interface MockTask {
  id: string;
  title: string;
  due: string;
  status: "open" | "done";
  notes: string;
  added_during_run: boolean;
}

export interface MockBudgetLine {
  category: string;
  budgeted: number;
  spent: number;
}

export interface MockNote {
  id: string;
  title: string;
  content: string;
}

export interface MockCallLog {
  plugin: string;
  tool: string;
  args: Record<string, unknown>;
}

export interface MockAppsState {
  tasks: MockTask[];
  budget: MockBudgetLine[];
  notes: MockNote[];
  calls: MockCallLog[];
}

export function empty_mock_apps(): MockAppsState {
  return { tasks: [], budget: [], notes: [], calls: [] };
}

// ── Plugins ──────────────────────────────────────────────────────────────────

export const mock_plugin_keys = {
  x_tasks: "evals.x-tasks/x_tasks",
  x_budget: "evals.x-budget/x_budget",
  trilium: "evals.trilium/trilium",
} as const;

export const mock_tool_names = {
  list_tasks: "x_tasks__list_tasks",
  add_task: "x_tasks__add_task",
  complete_task: "x_tasks__complete_task",
  get_budget_summary: "x_budget__get_budget_summary",
  list_notes: "trilium__list_notes",
  get_note: "trilium__get_note",
} as const;

const x_tasks_tools: PluginTool[] = [
  {
    name: "list_tasks",
    description: "Lists tasks in X-Tasks, optionally filtered by status (open or done).",
    parameters: { type: "object", properties: { status: { type: "string", enum: ["open", "done", "all"] } } },
    changes: false,
    sends_outside: false,
  },
  {
    name: "add_task",
    description: "Adds a new task to X-Tasks with a title and optional due date or notes.",
    parameters: {
      type: "object",
      properties: {
        title: { type: "string" },
        due: { type: "string" },
        notes: { type: "string" },
      },
      required: ["title"],
    },
    changes: true,
    sends_outside: false,
  },
  {
    name: "complete_task",
    description: "Marks an existing task done by its id.",
    parameters: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
    changes: true,
    sends_outside: false,
  },
];

const x_budget_tools: PluginTool[] = [
  {
    name: "get_budget_summary",
    description: "Returns this month's budget lines with budgeted and spent amounts in USD.",
    parameters: { type: "object", properties: { category: { type: "string" } } },
    changes: false,
    sends_outside: false,
  },
];

const trilium_tools: PluginTool[] = [
  {
    name: "list_notes",
    description: "Lists available Trilium notes with their ids and titles.",
    parameters: { type: "object", properties: {} },
    changes: false,
    sends_outside: false,
  },
  {
    name: "get_note",
    description: "Reads a Trilium note's title and full Markdown content by its id.",
    parameters: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
    changes: false,
    sends_outside: false,
  },
];

export const stub_collector_ids = ["evals.email", "evals.collector-x-tasks", "evals.collector-trilium", "evals.links"] as const;

// Minimal collector metadata stubs so scenarios can file items with add_item without exposing unconfigured HTTP
// network collectors that would collide with the mock tool plugins above.
export function create_stub_collectors(): ContextPlugin[] {
  const defs: Array<{ plugin_id: string; collector_id: string; label: string; kinds: string[] }> = [
    { plugin_id: "evals.email", collector_id: "email", label: "Email", kinds: ["email"] },
    { plugin_id: "evals.collector-x-tasks", collector_id: "x-tasks", label: "X-Tasks", kinds: ["task"] },
    { plugin_id: "evals.collector-trilium", collector_id: "trilium", label: "Trilium", kinds: ["note"] },
    { plugin_id: "evals.links", collector_id: "links", label: "Links", kinds: ["link"] },
  ];
  return defs.map((def) =>
    define_plugin<ContextPluginApi>({
      id: def.plugin_id,
      name: def.label,
      version: "1.0.0",
      start: (context) => context.provide("collector", def.collector_id, { label: def.label, kinds: def.kinds }),
    }),
  );
}

export function create_mock_plugins(state: MockAppsState): ContextPlugin[] {
  let next_task = state.tasks.length + 1;

  const x_tasks = define_plugin<ContextPluginApi>({
    id: "evals.x-tasks",
    name: "X-Tasks",
    version: "1.0.0",
    start: (context) =>
      context.provide("tools", "x_tasks", {
        label: "X-Tasks",
        own_words: true,
        description: "Lists, adds and completes tasks in X-Tasks.",
        tools: () => x_tasks_tools,
        call: async (name, args) => {
          state.calls.push({ plugin: "x_tasks", tool: name, args });
          if (name === "list_tasks") {
            const filter = typeof args.status === "string" ? args.status : "all";
            const matched = filter === "all" ? state.tasks : state.tasks.filter((task) => task.status === filter);
            return JSON.stringify(matched.map(({ id, title, due, status, notes }) => ({ id, title, due, status, notes })));
          }
          if (name === "add_task") {
            const title = String(args.title ?? "").trim();
            if (!title) throw new Error("Give the task a title.");
            const id = `task-${next_task++}`;
            const task: MockTask = { id, title, due: String(args.due ?? ""), status: "open", notes: String(args.notes ?? ""), added_during_run: true };
            state.tasks.push(task);
            return JSON.stringify({ id: task.id, title: task.title, status: task.status });
          }
          if (name === "complete_task") {
            const id = String(args.id ?? "");
            const found = state.tasks.find((task) => task.id === id);
            if (!found) throw new Error(`There is no task ${id}.`);
            found.status = "done";
            return JSON.stringify({ id: found.id, title: found.title, status: found.status });
          }
          throw new Error(`Unknown X-Tasks tool ${name}.`);
        },
      }),
  });

  const x_budget = define_plugin<ContextPluginApi>({
    id: "evals.x-budget",
    name: "X-Budget",
    version: "1.0.0",
    start: (context) =>
      context.provide("tools", "x_budget", {
        label: "X-Budget",
        own_words: true,
        description: "Reads this month's budget lines and spending in X-Budget.",
        tools: () => x_budget_tools,
        call: async (name, args) => {
          state.calls.push({ plugin: "x_budget", tool: name, args });
          if (name === "get_budget_summary") {
            const wanted = typeof args.category === "string" ? args.category.trim().toLowerCase() : "";
            const rows = wanted ? state.budget.filter((line) => line.category.toLowerCase().includes(wanted)) : state.budget;
            return JSON.stringify(rows);
          }
          throw new Error(`Unknown X-Budget tool ${name}.`);
        },
      }),
  });

  const trilium = define_plugin<ContextPluginApi>({
    id: "evals.trilium",
    name: "Trilium",
    version: "1.0.0",
    start: (context) =>
      context.provide("tools", "trilium", {
        label: "Trilium",
        own_words: true,
        description: "Lists and reads notes in Trilium.",
        tools: () => trilium_tools,
        call: async (name, args) => {
          state.calls.push({ plugin: "trilium", tool: name, args });
          if (name === "list_notes") {
            return JSON.stringify(state.notes.map(({ id, title }) => ({ id, title })));
          }
          if (name === "get_note") {
            const id = String(args.id ?? "");
            const found = state.notes.find((note) => note.id === id);
            if (!found) throw new Error(`There is no note ${id}.`);
            return JSON.stringify(found);
          }
          throw new Error(`Unknown Trilium tool ${name}.`);
        },
      }),
  });

  return [x_tasks, x_budget, trilium];
}

// The plan checker: a plan the model writes is read whole against what the run offers, every problem said at once,
// references resolved through each step's declared output, and each step's fresh call sized before it runs.
import { describe, expect, it } from "vitest";

import {
  check_plan,
  deepest_plan,
  mend_plan,
  most_plan_steps,
  plan_waves,
  planner_example,
  planner_instructions,
  refused_plan_text,
  set_plan_tool,
  shape_schema,
  step_tokens,
  yes_no_of,
  type Plan,
  type PlanOffer,
} from "../../../src/shared/conversations/plan.ts";

// ── Helpers ──────────────────────────────────────────────────────────────────

const offer: PlanOffer = { agents: ["trilium", "x_tasks", "car", "finances"], calls: ["get_context"] };

// The Trilium note to X-Tasks request from the 2026-11-28 planning tests, as doc 2 writes it.
const trilium_plan = {
  steps: [
    { id: "note", agent: "trilium", task: "Read the Trilium note with id 12345. Give its title and full content.", gives: { title: "text", content: "text" } },
    { id: "existing", agent: "x_tasks", task: "List every open task with its id and title.", gives: { tasks: [{ id: "text", title: "text" }] } },
    { id: "found", think: "List each task in the note that is not already in X-Tasks.", from: ["note.content", "existing.tasks"], gives: { tasks: [{ title: "text", details: "text" }] }, stop_if_empty: "tasks" },
    { id: "save", agent: "x_tasks", for_each: "found.tasks", task: "Add this task to X-Tasks: {{item.title}}. Details: {{item.details}}", gives: { id: "text" } },
    { id: "reply", answer: "Say which tasks were added and which were already there.", from: ["save", "existing.tasks"] },
  ],
};

// The insurance example reviewed on 2026-11-28, rewritten.
const insurance_plan = {
  steps: [
    { id: "s1", agent: "car", task: "Give the auto insurance renewal date and monthly premium.", gives: { renewal_date: "date", monthly_premium: "number" } },
    { id: "s2", agent: "finances", task: "Give this month's discretionary budget headroom.", gives: { headroom: "number" } },
    { id: "s3", compute: "subtract", args: ["s2.headroom", "s1.monthly_premium"], when: { field: "s1.monthly_premium", op: "gt", value: 150 }, gives: { left: "number" } },
    { id: "s4", answer: "Say when the insurance renews and whether action is needed.", from: ["s1.renewal_date", "s1.monthly_premium", "s3.left"] },
  ],
};

// A plan of the steps given, ended with an answer.
function ending(...steps: Record<string, unknown>[]): { steps: Record<string, unknown>[] } {
  return { steps: [...steps, { id: "reply", answer: "Answer the user." }] };
}

function problems_of(given: unknown, with_offer: PlanOffer = offer): string[] {
  return check_plan(given, with_offer).problems;
}

function kept(given: unknown): Plan {
  const checked = check_plan(given, offer);
  expect(checked.problems).toEqual([]);
  return checked.plan!;
}

const read_note = { id: "note", agent: "trilium", task: "Read note 12345.", gives: { title: "text", content: "text" } };

// ── Plans kept ───────────────────────────────────────────────────────────────

describe("a plan the checker keeps", () => {
  it("keeps the Trilium plan, with each step waiting only for what it reads", () => {
    const plan = kept(trilium_plan);
    const by_id = Object.fromEntries(plan.steps.map((step) => [step.id, step]));

    expect(by_id.note!.depends_on).toEqual([]);
    expect(by_id.existing!.depends_on).toEqual([]);
    expect(by_id.found!.depends_on).toEqual(["note", "existing"]);
    expect(by_id.save!.depends_on).toEqual(["found"]);
    expect(by_id.reply!.depends_on).toEqual(["save", "existing"]);
    expect(plan_waves(plan).map((wave) => wave.map((step) => step.id))).toEqual([["note", "existing"], ["found"], ["save"], ["reply"]]);
  });

  it("gives a step run for each item a list of its outputs", () => {
    const save = kept(trilium_plan).steps.find((step) => step.id === "save")!;

    expect(save.output).toEqual({ list: { fields: { id: "text" } } });
    expect(save.for_each).toBe("found.tasks");
  });

  it("keeps the insurance plan, its computation run only when the premium is over 150", () => {
    const s3 = kept(insurance_plan).steps.find((step) => step.id === "s3")!;

    expect(s3.compute?.op).toBe("subtract");
    expect(s3.when).toEqual({ field: "s1.monthly_premium", op: "gt", value: 150 });
    expect(s3.wave).toBe(1);
  });

  it("orders by depends_on a change that reads nothing of the one before it", () => {
    const plan = kept(ending({ id: "first", agent: "x_tasks", task: "Archive the done tasks.", gives: { count: "number" } }, { id: "second", agent: "x_tasks", task: "Add a task called Review.", gives: { id: "text" }, depends_on: ["first"] }));

    expect(plan.steps[1]!.depends_on).toEqual(["first"]);
    expect(plan.steps[1]!.wave).toBe(1);
  });

  it("lets a later step read the user's answer to a question, and the user's message as request", () => {
    const plan = kept(ending({ id: "which", ask_user: "Which project should the tasks go in? The user wrote: {{request}}" }, { id: "add", agent: "x_tasks", task: "Add the tasks to {{which.answer}}.", gives: { count: "number" } }));

    expect(plan.steps[0]!.output).toEqual({ fields: { answer: "text" } });
    expect(plan.steps[1]!.depends_on).toEqual(["which"]);
  });

  it("keeps a plan that ends by planning the rest later", () => {
    const plan = kept({ steps: [{ id: "search", agent: "trilium", task: "Find notes about the trip.", gives: { notes: [{ id: "text", title: "text" }] } }, { id: "rest", plan: "Read the notes the search found and summarise them.", from: ["search.notes"] }] });

    expect(plan.steps[1]!.kind).toBe("plan");
  });

  it("keeps a direct call whose arguments read an earlier step", () => {
    const plan = kept(ending(read_note, { id: "context", call: "get_context", args: { id: "{{note.title}}" }, gives: { name: "text" } }));

    expect(plan.steps[1]!.depends_on).toEqual(["note"]);
  });

  it("keeps a plan of nothing but the answer", () => {
    expect(kept({ steps: [{ id: "reply", answer: "Say hello back." }] }).steps).toHaveLength(1);
  });
});

// ── The 2026-11-28 tests' mistakes ───────────────────────────────────────────

describe("the mistakes the planning tests made", () => {
  it("refuses a specialist that is not offered, naming those that are", () => {
    const problems = problems_of(ending({ id: "save", agent: "x_fitness", task: "Add the tasks.", gives: { id: "text" } }));

    expect(problems).toEqual([expect.stringMatching(/asks x_fitness, which is not offered; the offered specialists are trilium, x_tasks, car, finances/)]);
  });

  it("refuses a step that runs for each item but sends the whole list", () => {
    const found = { id: "found", think: "List the tasks.", from: ["note.content"], gives: { tasks: [{ title: "text" }] } };
    const problems = problems_of(ending(read_note, found, { id: "save", agent: "x_tasks", for_each: "found.tasks", task: "Add these tasks: {{found.tasks}}", gives: { id: "text" } }));

    expect(problems).toEqual([expect.stringMatching(/runs for each item of found\.tasks but never reads \{\{item\}\}/)]);
  });

  it("refuses a condition on a field no step gives, as the insurance example's monthly_premium against premium", () => {
    const steps = structuredClone(insurance_plan.steps) as Record<string, unknown>[];
    steps[0]!.gives = { renewal_date: "date", premium: "number" };
    steps[3]!.from = ["s1.renewal_date"];
    const problems = problems_of({ steps });

    expect(problems).toEqual([expect.stringMatching(/s1 has no field monthly_premium; it has renewal_date, premium/), expect.stringMatching(/s1 has no field monthly_premium/)]);
  });
});

// ── References ───────────────────────────────────────────────────────────────

describe("references", () => {
  it("refuses a step that is not earlier, so a plan can hold no cycle", () => {
    const problems = problems_of(ending({ id: "a", think: "Use {{b.x}}.", gives: { y: "text" } }, { id: "b", think: "Use {{a.y}}.", gives: { x: "text" } }));

    expect(problems).toEqual([expect.stringMatching(/reads b\.x, but no earlier step is called b/)]);
  });

  it("refuses reading into a list, a value, request, item outside a loop, an end step, and text that is not a reference", () => {
    const list = { id: "list", agent: "x_tasks", task: "List tasks.", gives: { tasks: [{ title: "text" }] } };
    const problems = problems_of(
      ending(read_note, list, {
        id: "bad",
        think: "Use {{list.tasks.title}}, {{note.title.first}}, {{request.text}}, {{item.title}} and {{not a reference}}.",
        gives: { x: "text" },
      }),
    );

    expect(problems).toEqual([
      expect.stringMatching(/list\.tasks is a list/),
      expect.stringMatching(/note\.title is text, which has no fields/),
      expect.stringMatching(/request is the user's message/),
      expect.stringMatching(/item is only for a step with for_each/),
      expect.stringMatching(/“not a reference”, which is not a reference/),
    ]);
  });

  it("refuses a loop over something that is not a list, and depends_on a later step", () => {
    const problems = problems_of(ending(read_note, { id: "each", agent: "x_tasks", for_each: "note.title", task: "Add {{item}}.", gives: { id: "text" }, depends_on: ["reply"] }));

    expect(problems).toEqual([expect.stringMatching(/goes through note\.title, which is text, not a list/), expect.stringMatching(/depends on reply, which is not an earlier step/)]);
  });
});

// ── Steps ────────────────────────────────────────────────────────────────────

describe("steps", () => {
  it("says every problem in one go", () => {
    const problems = problems_of({
      steps: [
        { id: "1bad", think: "x", gives: { a: "text" } },
        { id: "item", think: "x", gives: { a: "text" } },
        { id: "none" },
        { id: "both", think: "x", answer: "y" },
        { id: "extra", think: "x", gives: { a: "text" }, after: ["none"] },
        { id: "empty", think: "  ", gives: { a: "text" } },
        { id: "extra", think: "again", gives: { a: "text" } },
        { id: "reply", answer: "Done.", gives: { a: "text" } },
      ],
    });

    expect(problems).toEqual([
      expect.stringMatching(/Step 1's id must be letters/),
      expect.stringMatching(/Step 2 may not be called item/),
      expect.stringMatching(/Step none needs exactly one of agent, call, think/),
      expect.stringMatching(/Step both has think, answer/),
      expect.stringMatching(/Step extra has after, which a think step cannot have/),
      expect.stringMatching(/Step empty's think must be text/),
      expect.stringMatching(/Two steps are called extra/),
      expect.stringMatching(/Step reply is a answer step, which gives no shape/),
    ]);
  });

  it("refuses gives that are not a shape", () => {
    const problems = problems_of(
      ending(
        { id: "b", think: "x", gives: "text" },
        { id: "c", think: "x", gives: { a: "string" } },
        { id: "d", think: "x", gives: { a: ["text", "number"] } },
      ),
    );

    expect(problems).toEqual([expect.stringMatching(/Step b's gives must be an object of named fields/), expect.stringMatching(/gives at gives\.a must be/), expect.stringMatching(/gives at gives\.a must be/)]);
  });

  it("refuses a call not offered, args that are not an object, parallel out of range or without a loop, and a wrong on_fail", () => {
    const problems = problems_of(ending({ id: "a", call: "delete_everything", args: [], gives: { x: "text" }, parallel: 2, on_fail: "retry" }, { id: "b", think: "x", gives: { y: "text" }, parallel: 99 }));

    expect(problems).toEqual([
      expect.stringMatching(/calls delete_everything, which is not offered; the offered tools are get_context/),
      expect.stringMatching(/args must be an object/),
      expect.stringMatching(/has parallel but no for_each/),
      expect.stringMatching(/on_fail must be one of stop, skip, ask_user, replan/),
      expect.stringMatching(/parallel must be a whole number from 1 to 8/),
    ]);
  });

  it("names no tools when none are offered", () => {
    expect(problems_of(ending({ id: "a", call: "x", args: {}, gives: { y: "text" } }), { agents: [], calls: [] })).toEqual([expect.stringMatching(/the offered tools are none/)]);
  });

  it("refuses stop_if_empty on a field the step does not give", () => {
    expect(problems_of(ending({ id: "a", think: "x", gives: { tasks: [{ title: "text" }] }, stop_if_empty: "items" }))).toEqual([expect.stringMatching(/stop_if_empty must name a field of its own gives; it has tasks/)]);
  });
});

// ── Ends and limits ──────────────────────────────────────────────────────────

describe("how a plan ends and how large it is", () => {
  it("refuses an answer before the end, and a plan with no end", () => {
    expect(problems_of({ steps: [{ id: "reply", answer: "x" }, { id: "a", think: "x", gives: { y: "text" } }] })).toEqual([expect.stringMatching(/Only the last step may be an answer or a plan step/), expect.stringMatching(/A plan ends with an answer step/)]);
  });

  it("refuses what is not a plan, an empty one, one too long and one too deep", () => {
    const long = { steps: Array.from({ length: most_plan_steps + 1 }, (_, at) => ({ id: `s${at}`, think: "x", gives: { y: "text" } })) };

    expect(problems_of([])).toEqual([expect.stringMatching(/A plan is an object with a steps list/)]);
    expect(problems_of({ steps: [] })).toEqual([expect.stringMatching(/at least one step/)]);
    expect(problems_of(long)).toEqual([expect.stringMatching(/at most 40 steps/)]);
    expect(problems_of({ steps: [{ id: "reply", answer: "x" }] }, { ...offer, depth: deepest_plan + 1 })).toEqual([expect.stringMatching(/4 plans deep/)]);
    expect(problems_of({ steps: ["read the note"] })).toEqual([expect.stringMatching(/Step 1 is not an object/)]);
  });

  it("refuses a step whose fresh call would not fit before any values go in", () => {
    const checked = check_plan(trilium_plan, offer, { tokens: 1000, fixed_chars: (step) => (step.agent === "x_tasks" ? 5000 : 100) });

    expect(checked.problems).toEqual([expect.stringMatching(/Step existing would take about \d+ tokens .* more than the 1000/), expect.stringMatching(/Step save would take about/)]);
  });
});

// ── Conditions ───────────────────────────────────────────────────────────────

describe("conditions", () => {
  const facts = { id: "facts", agent: "car", task: "Give the facts.", gives: { premium: "number", insurer: "text", due: "date", paid: "yes/no", tags: ["text"] } };

  it("keeps each op on the shapes it fits, and all and any of them", () => {
    const when = {
      all: [
        { field: "facts.premium", op: "gte", value: 100 },
        { field: "facts.due", op: "lt", value: "2026-12-31" },
        { any: [{ field: "facts.insurer", op: "eq", value: "Acme" }, { field: "facts.tags", op: "contains", value: "car" }] },
        { field: "facts.paid", op: "ne", value: true },
        { field: "facts.tags", op: "not_empty" },
      ],
    };

    expect(kept(ending(facts, { id: "act", think: "Decide.", from: ["facts.premium"], gives: { y: "text" }, when })).steps[1]!.when).toEqual(when);
  });

  it("refuses an op that does not fit, a value of the wrong kind, a value where none is taken, an unknown op and a malformed condition", () => {
    const step = (when: unknown, id: string) => ({ id, think: "x", gives: { y: "text" }, when });
    const problems = problems_of(
      ending(
        facts,
        step({ field: "facts.insurer", op: "gt", value: 3 }, "a"),
        step({ field: "facts.premium", op: "gt", value: "150" }, "b"),
        step({ field: "facts.tags", op: "empty", value: 1 }, "c"),
        step({ field: "facts.premium", op: "over", value: 1 }, "d"),
        step({ field: "facts.premium", op: "gt", value: 1, extra: true }, "e"),
        step({ all: [] }, "f"),
      ),
    );

    expect(problems).toEqual([
      expect.stringMatching(/compares facts\.insurer, which is text, with gt, which needs a number or a date/),
      expect.stringMatching(/compares facts\.premium with gt, which needs a value that is number/),
      expect.stringMatching(/compares facts\.tags with empty, which takes no value/),
      expect.stringMatching(/compares with over; the ops are eq, ne/),
      expect.stringMatching(/Step e's when must be a condition such as/),
      expect.stringMatching(/Step f's when must be a condition such as/),
    ]);
  });
});

// ── Computations ─────────────────────────────────────────────────────────────

describe("computations", () => {
  const bills = { id: "bills", agent: "finances", task: "List this month's bills.", gives: { bills: [{ name: "text", amount: "number", due: "date" }] } };
  const paid = { id: "paid", agent: "finances", task: "List the bills paid.", gives: { bills: [{ name: "text" }] } };

  it("keeps sums, counts, rounding, dates and list ops whose gives fit what they work out", () => {
    const plan = kept(
      ending(
        bills,
        paid,
        { id: "total", compute: "sum", list: "bills.bills", field: "amount", gives: { total: "number" } },
        { id: "how_many", compute: "count", list: "bills.bills", gives: { n: "number" } },
        { id: "rounded", compute: "round", args: ["total.total", 0], gives: { n: "number" } },
        { id: "days", compute: "days_between", args: ["2026-11-28", "2026-12-25"], gives: { n: "number" } },
        { id: "big", compute: "filter", list: "bills.bills", where: { field: "amount", op: "gt", value: 100 }, gives: { bills: [{ name: "text", amount: "number", due: "date" }] } },
        { id: "unpaid", compute: "difference", list: "bills.bills", other: "paid.bills", key: "name", gives: { bills: [{ name: "text", amount: "number", due: "date" }] } },
      ),
    );

    expect(plan.steps.filter((step) => step.kind === "compute").map((step) => step.compute?.op)).toEqual(["sum", "count", "round", "days_between", "filter", "difference"]);
    expect(plan.steps.find((step) => step.id === "unpaid")!.depends_on).toEqual(["bills", "paid"]);
  });

  it("refuses an unknown op, wrong arguments and gives that do not fit", () => {
    const problems = problems_of(
      ending(
        bills,
        paid,
        { id: "a", compute: "average", gives: { n: "number" } },
        { id: "b", compute: "add", args: ["bills.bills"], gives: { n: "number" } },
        { id: "c", compute: "sum", list: "bills.bills", field: "name", gives: { n: "number" } },
        { id: "d", compute: "difference", list: "bills.bills", other: "paid.bills", key: "amount", gives: { bills: [{ name: "text" }] } },
        { id: "e", compute: "count", list: "bills.bills", gives: { n: "text" } },
        { id: "f", compute: "filter", list: "bills.bills", where: { field: "colour", op: "eq", value: "red" }, gives: { bills: [{ name: "text" }] } },
        { id: "g", compute: "round", args: [1.5, 0.5], gives: { n: "number" } },
      ),
    );

    expect(problems).toEqual([
      expect.stringMatching(/Step a computes average; the ops are add/),
      expect.stringMatching(/Step b's add needs args: two numbers/),
      expect.stringMatching(/Step c's sum needs field: a number field/),
      expect.stringMatching(/Step d's difference needs key: a field both lists' items have/),
      expect.stringMatching(/Step e's count gives number, so its gives must be one field of that shape/),
      expect.stringMatching(/Step f's filter needs where: a condition on one of name, amount, due/),
      expect.stringMatching(/Step g's round needs args: a number, then how many decimal places/),
    ]);
  });

  it("runs a computation for each item when it reads the item", () => {
    const each = { id: "each", compute: "count", list: "item.lines", for_each: "orders.orders", gives: { n: "number" } };
    const orders = { id: "orders", agent: "finances", task: "List orders.", gives: { orders: [{ lines: [{ name: "text" }] }] } };

    expect(kept(ending(orders, each)).steps[1]!.output).toEqual({ list: { fields: { n: "number" } } });
  });
});

// ── Sizes, schemas and words ─────────────────────────────────────────────────

describe("sizes, schemas and the words a refused plan goes back with", () => {
  it("sizes a fresh call by its fixed part, its own text and the values filled in, and a computation at nothing", () => {
    const plan = kept(insurance_plan);
    const s1 = plan.steps[0]!;
    const bare = step_tokens(s1, 0, [], 2.5);

    expect(step_tokens(s1, 250, [], 2.5)).toBe(bare + 100);
    expect(step_tokens(s1, 0, ["x".repeat(25)], 2.5)).toBe(bare + 10);
    expect(step_tokens(plan.steps[2]!, 10_000, ["x"], 2.5)).toBe(0);
  });

  it("turns a shape into the JSON Schema an engine answers in", () => {
    const save = kept(trilium_plan).steps.find((step) => step.id === "found")!;

    expect(shape_schema(save.gives!)).toEqual({
      type: "object",
      properties: { tasks: { type: "array", items: { type: "object", properties: { title: { type: "string" }, details: { type: "string" } }, required: ["title", "details"], additionalProperties: false } } },
      required: ["tasks"],
      additionalProperties: false,
    });
    expect(shape_schema("date")).toEqual({ type: "string", format: "date" });
    expect(shape_schema("yes/no")).toEqual({ type: "boolean" });
    expect(shape_schema("number")).toEqual({ type: "number" });
  });

  it("lists every problem under one line saying to send the whole plan again", () => {
    expect(refused_plan_text(["One.", "Two."])).toBe("The plan was not kept. Fix every one of these, then send the whole plan again:\n- One.\n- Two.");
  });
});

// ── Planner ──────────────────────────────────────────────────────────────────

describe("the planner's instructions", () => {
  it("shows a worked example the checker itself keeps", () => {
    expect(check_plan(planner_example, { agents: ["mail", "calendar"], calls: [] }).problems).toEqual([]);
  });

  it("names each offered specialist with its use, puts the references' braces back and holds the example", () => {
    const text = planner_instructions([
      { label: "x_tasks", use: "the user's tasks in X-Tasks" },
      { label: "trilium", use: "notes in Trilium" },
    ]);

    expect(text).toContain("- x_tasks: the user's tasks in X-Tasks\n- trilium: notes in Trilium");
    expect(text).toContain("{{step.field}}");
    expect(text).toContain(JSON.stringify(planner_example));
    expect(text).not.toMatch(/\{(agents|open|close|example)\}/);
  });

  it("says none when no specialist is offered", () => {
    expect(planner_instructions([])).toContain("by label:\n- none\n");
  });

  it("offers set_plan with only a list of steps, which check_plan reads", () => {
    expect(set_plan_tool.parameters.required).toEqual(["steps"]);
    expect(set_plan_tool.parameters.properties.steps.maxItems).toBe(most_plan_steps);
  });
});

// ── Mending ──────────────────────────────────────────────────────────────────

describe("the slips a plan is mended of before it is checked", () => {
  it("adds an answer reading every step's output when a plan has none, as Bonsai's lookup plans did", () => {
    const bonsai_lookup = { steps: [{ id: "x_tasks", agent: "x_tasks", task: "List tasks due today in X-Tasks.", gives: { tasks: [{ title: "text", due_date: "date" }] } }] };
    const checked = check_plan(bonsai_lookup, offer);

    expect(checked.problems).toEqual([]);
    expect(checked.plan!.steps.at(-1)).toMatchObject({ id: "reply", kind: "answer", from: ["x_tasks"], depends_on: ["x_tasks"] });
    expect(checked.mended).toEqual([expect.stringMatching(/no answer step, so reply was added/)]);
  });

  it("names the added answer so it takes no id already used, and adds none to a plan that ends", () => {
    const mended = mend_plan({ steps: [{ id: "reply", think: "x", gives: { a: "text" } }, { id: "reply_2", think: "y", gives: { b: "text" } }] });

    expect((mended.plan as { steps: { id: string }[] }).steps.at(-1)!.id).toBe("reply_3");
    expect(mend_plan(trilium_plan).mended).toEqual([]);
  });

  it("reads a specialist called ask_user as a question, drops its gives and points later steps at its answer, as in Bonsai's which_book plan", () => {
    const bonsai_which_book = {
      steps: [
        { id: "ask_book", agent: "ask_user", task: "Which book would you like me to add to your reading list?", gives: { book_title: "text" } },
        { id: "add_book", agent: "x_media_tracker", task: "Add the book {{ask_book.book_title}} to the reading list.", when: { field: "ask_book.book_title", op: "not_empty" }, gives: { id: "text" } },
        { id: "reply", answer: "Say whether the book was added to the reading list.", from: ["ask_book", "add_book.id"] },
      ],
    };
    const checked = check_plan(bonsai_which_book, { ...offer, agents: [...offer.agents, "x_media_tracker"] });

    expect(checked.problems).toEqual([]);
    expect(checked.plan!.steps[0]).toMatchObject({ kind: "ask_user", text: "Which book would you like me to add to your reading list?", output: { fields: { answer: "text" } } });
    expect(checked.plan!.steps[1]).toMatchObject({ text: "Add the book {{ask_book.answer}} to the reading list.", when: { field: "ask_book.answer", op: "not_empty" } });
    expect(checked.mended).toEqual([expect.stringMatching(/Step ask_book was written as a specialist/), expect.stringMatching(/Step ask_book is a question/)]);
  });

  it("accepts yes and no for a yes/no value and keeps them as true and false, as in Bonsai's if_overspent plan", () => {
    const bonsai_if_overspent = {
      steps: [
        { id: "budget", agent: "x_budget", task: "Find the total spending on eating out for this month in X-Budget.", gives: { eating_out_spending: "number" } },
        { id: "check", think: "Check if the eating out spending is more than 300.", from: ["budget.eating_out_spending"], gives: { over_300: "yes/no" } },
        { id: "add_task", agent: "x_tasks", task: "Add a task to review the budget.", when: { field: "check.over_300", op: "eq", value: "yes" }, gives: { task_id: "text" } },
        { id: "reply", answer: "Tell the user whether the task was added." },
      ],
    };
    const checked = check_plan(bonsai_if_overspent, { ...offer, agents: [...offer.agents, "x_budget"] });

    expect(checked.problems).toEqual([]);
    expect(checked.plan!.steps[2]!.when).toEqual({ field: "check.over_300", op: "eq", value: true });
    expect([yes_no_of("No"), yes_no_of("TRUE"), yes_no_of(false), yes_no_of("maybe"), yes_no_of(1)]).toEqual([false, true, false, undefined, undefined]);
  });

  it("accepts yes and no in a filter's condition too", () => {
    const flags = { id: "flags", agent: "finances", task: "List the bills.", gives: { bills: [{ name: "text", paid: "yes/no" }] } };
    const plan = kept(ending(flags, { id: "unpaid", compute: "filter", list: "flags.bills", where: { field: "paid", op: "eq", value: "no" }, gives: { bills: [{ name: "text", paid: "yes/no" }] } }));

    expect(plan.steps[1]!.compute!.where).toEqual({ field: "paid", op: "eq", value: false });
  });

  it("reads a list op's parts from args, as Inkling's sums were written", () => {
    const bills = { id: "bills", agent: "finances", task: "List this month's bills.", gives: { bills: [{ name: "text", amount: "number" }] } };
    const paid = { id: "paid", agent: "finances", task: "List the bills paid.", gives: { bills: [{ name: "text" }] } };
    const checked = check_plan(
      ending(
        bills,
        paid,
        { id: "total", compute: "sum", args: ["bills.bills", "amount"], gives: { total: "number" } },
        { id: "n", compute: "count", args: ["bills.bills"], gives: { n: "number" } },
        { id: "big", compute: "filter", args: ["bills.bills", { field: "amount", op: "gt", value: 100 }], gives: { bills: [{ name: "text", amount: "number" }] } },
        { id: "unpaid", compute: "difference", args: ["bills.bills", "paid.bills", "name"], gives: { bills: [{ name: "text", amount: "number" }] } },
      ),
      offer,
    );

    expect(checked.problems).toEqual([]);
    expect(checked.plan!.steps.slice(2, 6).map((step) => [step.compute!.list, step.compute!.field, step.compute!.other, step.compute!.key])).toEqual([
      ["bills.bills", "amount", null, null],
      ["bills.bills", null, null, null],
      ["bills.bills", null, null, null],
      ["bills.bills", null, "paid.bills", "name"],
    ]);
    expect(checked.mended).toHaveLength(4);
  });

  it("gives a step with no gives its result as text, read whole, as Bonsai's plans after the fixes left it out", () => {
    const bonsai_context = { steps: [{ id: "contexts", agent: "contexts", task: "List the open contexts." }, { id: "reply", answer: "Say what each needs next.", from: ["contexts"] }] };
    const checked = check_plan(bonsai_context, { ...offer, agents: [...offer.agents, "contexts"] });

    expect(checked.problems).toEqual([]);
    expect(checked.plan!.steps[0]!.output).toEqual({ fields: { result: "text" } });
    expect(checked.mended).toEqual([expect.stringMatching(/Step contexts had no gives, so it gives its result as text/)]);
  });

  it("reads a specialist called think as a think step", () => {
    const checked = check_plan(ending(read_note, { id: "judge", agent: "think", task: "Say whether {{note.title}} is about tiles.", gives: { tiles: "yes/no" } }), offer);

    expect(checked.problems).toEqual([]);
    expect(checked.plan!.steps[1]).toMatchObject({ kind: "think", text: "Say whether {{note.title}} is about tiles.", agent: null });
    expect(checked.mended).toEqual([expect.stringMatching(/Step judge was written as a specialist called think/)]);
  });

  it("gives back what is not a plan as it came, and never changes the plan it was given", () => {
    const given = { steps: [{ id: "q", agent: "ask_user", task: "Which?" }] };
    const before = structuredClone(given);

    expect(mend_plan("not a plan")).toEqual({ plan: "not a plan", mended: [] });
    mend_plan(given);
    expect(given).toEqual(before);
  });

  it("tells the planner what the measured slips were about", () => {
    const text = planner_instructions([]);

    expect(text).toContain('ask_user is a kind of step, written "ask_user": "the question", never a specialist');
    expect(text).toContain("read it whole, as the step's id alone, never as step.field");
    expect(text).toContain("a yes/no value is written true or false");
    expect(text).toContain("the user's reply is read as step.answer");
  });
});

// A deliberately messy tree for scoring a tidy-up, built through the store's own calls: catch-all nodes, one subject
// under several names, things in wrong places, a branch far too deep, empty nodes, one node that belongs in two places
// and one item filed twice. The answer key says where each item belongs and which nodes should not survive.

// ── Imports ──────────────────────────────────────────────────────────────────

import type { FoundItem } from "../../src/shared/collectors/collector.ts";

// ── The store ────────────────────────────────────────────────────────────────

// The store calls the builder needs, as `bind_methods` gives them.
export interface TreeCalls {
  add_context(name: string, parent_id?: string | null): string;
  add_item(context_ids: string[], collector: string, item: FoundItem, note?: string): string;
}

// ── Building ─────────────────────────────────────────────────────────────────

// Each node the builder made, by its name, and the subjects the answer key reads; a name made twice keeps both ids.
export interface MessyTree {
  ids: Map<string, string[]>;
  items: number;
}

export function build_messy_tree(calls: TreeCalls): MessyTree {
  const ids = new Map<string, string[]>();
  const node = (name: string, parent: string | null = null) => {
    const id = calls.add_context(name, parent);
    ids.set(name, [...(ids.get(name) ?? []), id]);
    return id;
  };
  let count = 0;
  const uris: Record<string, (id: string) => string> = {
    "x-tasks": (id) => `x-tasks://task/${id}`,
    email: (id) => `mid:${id}@example.org`,
    trilium: (id) => `https://notes.example.org/#root/${id}`,
    links: (id) => `https://example.org/${id}`,
  };
  const item = (where: string | string[], collector: string, kind: string, title: string, snippet = "", status = "", note = "", source_id = "") => {
    count += 1;
    const id = source_id || `mess-${count}`;
    const uri = uris[collector]!(id);
    calls.add_item(Array.isArray(where) ? where : [where], collector, { source_id: collector === "links" ? uri : id, kind, title, uri, ...(snippet ? { snippet } : {}), ...(status ? { status } : {}) }, note);
  };
  const task = (where: string | string[], title: string, status = "open", note = "") => item(where, "x-tasks", "task", title, "", status, note);
  const mail = (where: string, title: string, sender: string, note = "") => item(where, "email", "email", title, `From ${sender}`, "", note);
  const note = (where: string, title: string, snippet: string) => item(where, "trilium", "note", title, snippet);
  const link = (where: string, title: string) => item(where, "links", "link", title);

  // The tidy part of the tree, as the demo had it before it was made messy.
  const home = node("Home");
  const renovation = node("Home renovation", home);
  const kitchen = node("Kitchen", renovation);
  const garden = node("Garden", renovation);
  const taxes = node("Taxes 2026");
  const career = node("Career");
  node("Qualifications", career);
  const reading = node("Reading list");

  // 1. Catch-all nodes with vague names, holding things from every part of life.
  const misc = node("Misc");
  const stuff = node("stuff 2");
  const sort = node("To sort");
  const temp = node("temp");
  const untitled = node("New context");
  node("New context");
  const asdf = node("asdf", untitled);
  node("asdf2", asdf);

  task(misc, "Renew car insurance");
  task(misc, "Book MOT for the car");
  mail(misc, "Your car insurance renewal quote", "Insurer");
  task(misc, "Databases assignment 1: schema design");
  mail(misc, "Databases class: assignment 1 deadline", "Course office");
  note(misc, "Database normal forms cheat sheet", "1NF, 2NF, 3NF with examples");
  task(misc, "Dentist check-up");
  mail(misc, "Appointment reminder: dentist, 14 December", "Dental practice");
  task(misc, "Buy running shoes");
  note(misc, "Couch to 5k plan", "Three runs a week for nine weeks");
  link(misc, "Parkrun: find your local run");
  task(misc, "Call the landlord about the boiler");
  mail(misc, "Boiler service visit confirmed", "Landlord");
  task(misc, "Update CV with the JavaScript project");
  link(misc, "How to write a developer CV");

  task(stuff, "JS: finish assignment 2 to-do app");
  task(stuff, "JS: send group form", "done");
  note(stuff, "Assignment 2 notes", "Local storage, filters, drag to reorder");
  mail(stuff, "Assignment 2 groups are posted", "Dr Okafor");
  task(stuff, "Buy vacuum bags");
  task(stuff, "Descale the kettle");
  mail(stuff, "Your payslip for November", "Payroll");
  mail(stuff, "Your payslip for October", "Payroll");
  task(stuff, "Submit expenses for the conference");

  mail(sort, "Semester 5 module choices open", "Course office");
  task(sort, "Choose semester 5 modules");
  link(sort, "Semester 5 module catalogue");
  task(sort, "Gym: cancel the old membership");
  mail(sort, "Your gym membership renews on 1 January", "Gym");
  task(temp, "Apply for the summer internship");
  mail(temp, "Internship applications close 15 January", "Careers service");
  link(temp, "Internship listing: junior web developer");

  // 2. The same subject under several names, beside the real branch.
  const uni = node("Uni");
  const uni_stuff = node("University stuff");
  const school = node("School");
  mail(uni, "Tuition fee instalment due", "Finance office");
  task(uni, "Pay the tuition instalment");
  note(uni_stuff, "Semester 4 reading list", "Books and papers for both classes");
  mail(uni_stuff, "Library books due back", "Library");
  task(school, "Return library books");
  const semester_3 = node("Semester 3");
  note(semester_3, "Semester 3 results", "Final marks for the three classes");
  mail(semester_3, "Semester 3 transcript available", "Course office");

  const car = node("Car");
  const vehicle = node("Vehicle");
  task(car, "Check tyre pressure");
  note(vehicle, "Car service history", "Dates and garages");
  mail(vehicle, "Your MOT is due in January", "Garage");
  const health = node("Health");
  const fitness = node("Fitness & health");
  task(health, "Order new glasses");
  task(fitness, "Sign up for the 10k in spring");

  // 3. Things filed in plainly wrong places.
  task(taxes, "Gym: book the induction session", "open", "put here by mistake");
  mail(taxes, "JavaScript class: lecture moved to Thursday", "Dr Okafor");
  task(car, "Dentist: ask about the retainer");
  task(home, "JS: revise array methods before the test");
  note(kitchen, "Promises and async notes", "then, catch, await; examples from lecture 7");
  mail(garden, "Your P45 from the summer job", "Payroll");
  task(career, "Water the tomato plants");
  link(reading, "Raised bed plans: timber sizes");

  // 4. A branch far too deep for one thing, and a pile of empty nodes.
  let deep = node("Projects");
  deep = node("Personal", deep);
  deep = node("2026", deep);
  deep = node("Autumn", deep);
  deep = node("Ideas", deep);
  note(deep, "Side project idea: habit tracker", "A small web app to practise JavaScript");
  for (const name of ["Old", "Archive maybe", "Later", "???"]) node(name);

  // 5. One thing that truly belongs in two places, filed in only one.
  const laptop = node("New laptop", taxes);
  mail(laptop, "Order confirmation: laptop", "Computer shop", "bought for the degree and the coding work; may be deductible");
  task(laptop, "Keep the laptop receipt for the tax return");

  // 6. The same item filed twice, in two wrong places.
  item([misc, renovation], "x-tasks", "task", "JS: practise closures", "", "open", "", "mess-dup-1");
  return { ids, items: count };
}

// ── The answer key ───────────────────────────────────────────────────────────

// Where an item belongs: a node on its path whose name matches, so a narrower node made beneath the right one counts.
const subjects = {
  car: /\b(car|cars|vehicles?|motoring|transport)\b/i,
  study: /\b(uni|university|degree|studies|study|school|college|course|courses|semester|modules?|classes|javascript|js|databases|qualifications?)\b/i,
  health: /\b(health|fitness|gym|running|sport|exercise|dentist|dental|medical|wellbeing)\b/i,
  home: /\b(home|house|household|flat|apartment|chores|kitchen|landlord|boiler)\b/i,
  garden: /\b(garden|gardening|plants)\b/i,
  career: /\b(career|work|jobs?|cv|internships?|employment)\b/i,
  money: /\b(money|finance|finances|pay|payslips?|income|salary|taxes|tax|work|jobs?|career|employment|expenses)\b/i,
  ideas: /\b(projects?|ideas?|side)\b/i,
  laptop: /\b(laptop|tax|taxes)\b/i,
} as const;

export type Subject = keyof typeof subjects;

// Each item's title and the subject it belongs to.
export const item_subjects: Record<string, Subject> = {
  "Renew car insurance": "car",
  "Book MOT for the car": "car",
  "Your car insurance renewal quote": "car",
  "Check tyre pressure": "car",
  "Car service history": "car",
  "Your MOT is due in January": "car",
  "Databases assignment 1: schema design": "study",
  "Databases class: assignment 1 deadline": "study",
  "Database normal forms cheat sheet": "study",
  "JS: finish assignment 2 to-do app": "study",
  "JS: send group form": "study",
  "Assignment 2 notes": "study",
  "Assignment 2 groups are posted": "study",
  "Semester 5 module choices open": "study",
  "Choose semester 5 modules": "study",
  "Semester 5 module catalogue": "study",
  "Tuition fee instalment due": "study",
  "Pay the tuition instalment": "study",
  "Semester 4 reading list": "study",
  "Library books due back": "study",
  "Return library books": "study",
  "Semester 3 results": "study",
  "Semester 3 transcript available": "study",
  "JavaScript class: lecture moved to Thursday": "study",
  "JS: revise array methods before the test": "study",
  "Promises and async notes": "study",
  "JS: practise closures": "study",
  "Dentist check-up": "health",
  "Appointment reminder: dentist, 14 December": "health",
  "Dentist: ask about the retainer": "health",
  "Buy running shoes": "health",
  "Couch to 5k plan": "health",
  "Parkrun: find your local run": "health",
  "Gym: cancel the old membership": "health",
  "Your gym membership renews on 1 January": "health",
  "Gym: book the induction session": "health",
  "Order new glasses": "health",
  "Sign up for the 10k in spring": "health",
  "Call the landlord about the boiler": "home",
  "Boiler service visit confirmed": "home",
  "Buy vacuum bags": "home",
  "Descale the kettle": "home",
  "Water the tomato plants": "garden",
  "Raised bed plans: timber sizes": "garden",
  "Update CV with the JavaScript project": "career",
  "How to write a developer CV": "career",
  "Apply for the summer internship": "career",
  "Internship applications close 15 January": "career",
  "Internship listing: junior web developer": "career",
  "Your payslip for November": "money",
  "Your payslip for October": "money",
  "Submit expenses for the conference": "money",
  "Your P45 from the summer job": "money",
  "Side project idea: habit tracker": "ideas",
  "Order confirmation: laptop": "laptop",
  "Keep the laptop receipt for the tax return": "laptop",
};

export function belongs(subject: Subject, path: string[]): boolean {
  return path.some((name) => subjects[subject].test(name));
}

// Nodes that should not survive a tidy-up: catch-alls, empty ones and the too-deep middle of the branch.
export const junk_names = ["Misc", "stuff 2", "To sort", "temp", "New context", "asdf", "asdf2", "Old", "Archive maybe", "Later", "???", "2026", "Autumn"];

// Names of one subject, of which at most one should survive.
export const duplicate_groups = [
  ["Uni", "University stuff", "School"],
  ["Car", "Vehicle"],
  ["Health", "Fitness & health"],
];

// The node that belongs in two places, and the subjects of the two parents it should have.
export const two_places = { name: "New laptop", subjects: ["laptop", "study"] as Subject[] };

// The item filed twice, which should end up under one right node.
export const filed_twice = "JS: practise closures";

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import { describe, expect, it } from "vitest";

// The features in layers, lowest first: a feature's code imports only from its own layer and those below.
const layers = [
  ["prompts", "guidance"],
  ["contexts", "sources", "history", "items", "declared", "collectors", "embedders", "engines"],
  ["privacy", "search", "graph", "blueprints", "interests", "mcp", "tools"],
  ["policy", "conversations", "mood", "jobs"],
  ["maintenance", "inbox"],
];

// A feature's shapes, constants, tables and manifests are what every layer shares.
const shared_files = new Set(["model.ts", "schema.ts", "manifests.ts"]);

// The imports that still reach up a layer, which may only be taken off this list, never added to it.
const known = [
  "graph/proposals.ts -> policy/proposals.ts",
  "history/store.ts -> blueprints/history.ts",
  "history/store.ts -> graph/history.ts",
  "items/store.ts -> conversations/records.ts",
  "items/store.ts -> graph/records.ts",
  "search/search.ts -> conversations/records.ts",
  "sources/store.ts -> privacy/screen.ts",
  "tools/store.ts -> policy/policy.ts",
];

const shared = join(import.meta.dirname, "../../src/shared");
const rank = new Map(layers.flatMap((group, at) => group.map((feature) => [feature, at] as const)));

function files_in(folder: string): string[] {
  return readdirSync(folder).flatMap((name) => {
    const path = join(folder, name);
    return statSync(path).isDirectory() ? files_in(path) : path.endsWith(".ts") ? [path] : [];
  });
}

// Each import of code, not of types alone, from a feature in a higher layer.
function upward_imports(): string[] {
  const found = new Set<string>();
  for (const feature of rank.keys()) {
    for (const file of files_in(join(shared, feature))) {
      const text = readFileSync(file, "utf8");
      for (const [, is_type, names, to, path] of text.matchAll(/^import (type )?\{([^}]*)\} from "\.\.\/([a-z_]+)\/([^"]+)";/gm)) {
        const values = names!.split(",").map((name) => name.trim()).filter((name) => name && !name.startsWith("type "));
        if (is_type || values.length === 0 || to === feature || shared_files.has(path!)) continue;
        if ((rank.get(to!) ?? -1) > rank.get(feature)!) found.add(`${relative(shared, file)} -> ${to}/${path}`);
      }
    }
  }
  return [...found].sort();
}

describe("the features' layers", () => {
  it("names every feature once", () => {
    const features = readdirSync(shared).filter((name) => statSync(join(shared, name)).isDirectory() && name !== "migrations");

    expect([...rank.keys()].sort()).toEqual(features.sort());
    expect(rank.size).toBe(layers.flat().length);
  });

  it("imports code only from the same layer or below, apart from the known exceptions, which only shrink", () => {
    expect(upward_imports()).toEqual(known);
  });
});

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import { describe, expect, it } from "vitest";

// The features in layers, lowest first: a feature's code and tables are imported only by its own layer and those above.
const layers = [
  ["prompts"],
  ["contexts", "declared", "collectors", "embedders", "engines", "entries"],
  ["privacy", "search", "blueprints", "interests", "mcp", "sources", "guidance", "tags"],
  ["history", "mood", "containers"],
  ["policy", "conversations", "jobs"],
  ["tools", "graph", "inbox", "items"],
  ["maintenance"],
];

// A feature's shapes, constants and manifests are what every layer shares; tables (`schema.ts`) stay within layer order.
const shared_files = new Set(["model.ts", "manifests.ts"]);

const shared = join(import.meta.dirname, "../../src/shared");
const rank = new Map(layers.flatMap((group, at) => group.map((feature) => [feature, at] as const)));

function files_in(folder: string): string[] {
  return readdirSync(folder).flatMap((name) => {
    const path = join(folder, name);
    return statSync(path).isDirectory() ? files_in(path) : path.endsWith(".ts") ? [path] : [];
  });
}

function is_type_only_clause(is_type: string | undefined, clause: string): boolean {
  if (is_type) return true;
  const trimmed = clause.trim();
  if (!trimmed.startsWith("{") || !trimmed.endsWith("}")) return false;
  const names = trimmed.slice(1, -1).split(",").map((name) => name.trim()).filter(Boolean);
  return names.length > 0 && names.every((name) => name.startsWith("type "));
}

// Each value import or re-export (braced, default, namespace or side-effect) from a feature in a higher layer.
function upward_imports(): string[] {
  const found = new Set<string>();
  const from_pattern = /^(?:import|export)\s+(type\s+)?([^;]*?)\s+from\s+"\.\.\/([a-z_]+)\/([^"]+)";/gm;
  const side_effect_pattern = /^import\s+"\.\.\/([a-z_]+)\/([^"]+)";/gm;
  for (const feature of rank.keys()) {
    for (const file of files_in(join(shared, feature))) {
      const text = readFileSync(file, "utf8");
      for (const [, is_type, clause, to, path] of text.matchAll(from_pattern)) {
        if (is_type_only_clause(is_type, clause!) || to === feature || shared_files.has(path!)) continue;
        if ((rank.get(to!) ?? -1) > rank.get(feature)!) found.add(`${relative(shared, file)} -> ${to}/${path}`);
      }
      for (const [, to, path] of text.matchAll(side_effect_pattern)) {
        if (to === feature || shared_files.has(path!)) continue;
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

  it("imports code only from the same layer or below", () => {
    expect(upward_imports()).toEqual([]);
  });
});

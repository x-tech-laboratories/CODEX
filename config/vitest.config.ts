// X-App's test preset, with what CODEX adds: the pre-merge assistant left out, two of X-App's modules run through
// Vite, and CODEX's coverage floor, which only rises.

import { configDefaults, defineConfig, mergeConfig } from "vitest/config";
import { vitest_config } from "@x-tech-laboratories/x-app/config/vitest";

export default mergeConfig(
  vitest_config(),
  defineConfig({
    test: {
      // The pre-merge assistant in legacy/ and local agent worktrees are never run.
      exclude: [...configDefaults.exclude, "legacy/**", ".claude/**"],
      // X-App's graph widget is run through Vite, so a test can stand in for force-graph, which needs a real canvas, and
      // so is the base app's page, which imports Halon's stylesheets.
      server: { deps: { inline: [/x-app\/dist\/web\/react\/graph/, /x-app\/dist\/app\/web/] } },
      coverage: {
        exclude: ["legacy/**", ".claude/**"],
        thresholds: {
          // A point under the measure, so run-to-run noise cannot fail a run, and never below the floor already set.
          autoUpdate: (new_threshold, previous_threshold) => Math.max(previous_threshold, Math.floor(new_threshold) - 1),
          lines: 94,
          statements: 92,
          functions: 90,
          branches: 84,
        },
      },
    },
  }),
);

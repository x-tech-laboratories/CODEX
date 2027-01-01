// X-App's test preset, with what CODEX adds: agent worktrees left out and two of X-App's modules run through Vite.

import { configDefaults, defineConfig, mergeConfig } from "vitest/config";
import { vitest_config } from "@x-tech-laboratories/x-app/config/vitest";

export default mergeConfig(
  vitest_config(),
  defineConfig({
    test: {
      // Local agent worktrees are never run.
      exclude: [...configDefaults.exclude, ".claude/**"],
      // X-App's graph widget is run through Vite, so a test can stand in for force-graph, which needs a real canvas, and
      // so is the base app's page, which imports Halon's stylesheets.
      server: { deps: { inline: [/x-app\/dist\/web\/react\/graph/, /x-app\/dist\/app\/web/] } },
    },
  }),
);

// The page for a browser, from X-App's preset, its dev server reaching CODEX's server on 7770.

import { defineConfig } from "vite";
import { web_vite_config } from "@x-tech-laboratories/x-app/config/vite";

export default defineConfig(web_vite_config({ port: 7770 }));

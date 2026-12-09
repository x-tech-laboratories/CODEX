import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "sqlite",
  schema: "./src/shared/containers/schema.ts",
  out: "./src/shared/containers/migrations",
});

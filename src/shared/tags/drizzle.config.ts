// Where drizzle-kit reads the tags schema and writes its migrations; `npm run db:generate` runs it for every feature.
export default { dialect: "sqlite", schema: "./src/shared/tags/schema.ts", out: "./src/shared/tags/migrations" };

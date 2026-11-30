// Where drizzle-kit reads the entries' schema and writes their migrations; `npm run db:generate` runs it for every feature.
export default { dialect: "sqlite", schema: "./src/shared/entries/schema.ts", out: "./src/shared/entries/migrations" };

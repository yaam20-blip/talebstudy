import { defineConfig } from "drizzle-kit";

const connectionString = process.env.SUPABASE_DATABASE_URL ?? process.env.POSTGRES_DATABASE_URL;
if (!connectionString) {
  throw new Error("SUPABASE_DATABASE_URL or POSTGRES_DATABASE_URL is required");
}

export default defineConfig({
  schema: "./drizzle/postgres-schema.ts",
  out: "./drizzle/postgres-migrations",
  dialect: "postgresql",
  dbCredentials: { url: connectionString },
});

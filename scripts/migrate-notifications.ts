import "dotenv/config";
import { readFile } from "node:fs/promises";
import pg from "pg";

const connectionString = process.env.SUPABASE_DATABASE_URL ?? process.env.POSTGRES_DATABASE_URL;
if (!connectionString) throw new Error("SUPABASE_DATABASE_URL or POSTGRES_DATABASE_URL is required");
const databaseUrl: string = connectionString;

async function main() {
  const sql = await readFile(new URL("../drizzle/postgres-migrations/0001_notifications_and_roles.sql", import.meta.url), "utf8");
  const pool = new pg.Pool({ connectionString: databaseUrl, max: 2, ssl: databaseUrl.includes("supabase") ? { rejectUnauthorized: false } : undefined });
  try {
    await pool.query("CREATE EXTENSION IF NOT EXISTS pgcrypto");
    await pool.query(sql);
    console.log("[Database] PostgreSQL notification tables are ready");
  } finally {
    await pool.end();
  }
}

void main().catch((error) => {
  console.error("[Database] PostgreSQL migration failed", error);
  process.exitCode = 1;
});

import "dotenv/config";
import pg from "pg";
import { applyPostgresMigrations } from "./postgres-migrations";

const connectionString =
  process.env.SUPABASE_DATABASE_URL?.trim() ||
  process.env.POSTGRES_DATABASE_URL?.trim() ||
  process.env.DATABASE_URL?.trim() ||
  "";

if (!connectionString) {
  throw new Error("SUPABASE_DATABASE_URL, POSTGRES_DATABASE_URL, or DATABASE_URL is required");
}

async function main() {
  const isInternalPrivateNetwork = /\.railway\.internal\b/i.test(connectionString);
  const useSsl =
    process.env.PG_SSL === "false"
      ? false
      : process.env.PG_SSL === "true"
        ? true
        : !isInternalPrivateNetwork &&
          /supabase|neon|render|railway|rlwy\.net|koyeb|sslmode=require/i.test(connectionString);

  const pool = new pg.Pool({
    connectionString,
    max: 2,
    connectionTimeoutMillis: 10_000,
    ssl: useSsl ? { rejectUnauthorized: process.env.PG_SSL_REJECT_UNAUTHORIZED !== "false" } : undefined,
  });
  try {
    await applyPostgresMigrations(pool);
    console.log("[Database] PostgreSQL migrations are up to date");
  } finally {
    await pool.end();
  }
}

void main().catch((error) => {
  console.error("[Database] PostgreSQL migration failed", error);
  process.exitCode = 1;
});

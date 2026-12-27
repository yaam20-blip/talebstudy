import pg from "pg";
import { TRPCError } from "@trpc/server";

export function readDatabaseConnectionString(): string {
  return (
    process.env.SUPABASE_DATABASE_URL ??
    process.env.POSTGRES_DATABASE_URL ??
    process.env.DATABASE_URL ??
    ""
  );
}

let sharedPool: pg.Pool | null = null;

/**
 * مصدر وحيد لحوض اتصالات PostgreSQL على مستوى الخادم بالكامل.
 * يفعّل التحقق من شهادة TLS تلقائياً لروابط السحابة مع مهلة اتصال واستعلام محكومة.
 */
export function getDbPool(): pg.Pool {
  const connectionString = readDatabaseConnectionString();
  if (!connectionString) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "خادم PostgreSQL غير مهيأ بعد." });
  }
  if (!sharedPool) {
    const useSsl =
      /supabase|neon|render|railway|koyeb|sslmode=require/i.test(connectionString) ||
      process.env.PG_SSL === "true";
    sharedPool = new pg.Pool({
      connectionString,
      max: Number(process.env.PG_POOL_MAX ?? 10),
      connectionTimeoutMillis: 5_000,
      idleTimeoutMillis: 30_000,
      statement_timeout: 15_000,
      ssl: useSsl ? { rejectUnauthorized: process.env.PG_SSL_REJECT_UNAUTHORIZED !== "false" } : undefined,
    });
    sharedPool.on("error", (error) => {
      console.error("[postgres] idle client error", error.message);
    });
  }
  return sharedPool;
}

export async function closeDbPool(): Promise<void> {
  if (!sharedPool) return;
  const current = sharedPool;
  sharedPool = null;
  await current.end().catch(() => undefined);
}

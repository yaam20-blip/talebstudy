import { readdir, readFile } from "node:fs/promises";
import type { Pool } from "pg";

const migrationsDirectory = new URL("../drizzle/postgres-migrations/", import.meta.url);

/**
 * يطبّق ترحيلات PostgreSQL بالترتيب، مرة واحدة لكل ملف، داخل معاملة.
 * يعتمد على جدول schema_migrations لتتبع ما تم تطبيقه.
 */
export async function applyPostgresMigrations(pool: Pool) {
  await pool.query("CREATE EXTENSION IF NOT EXISTS pgcrypto");
  await pool.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      name text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now()
    )
  `);

  const files = (await readdir(migrationsDirectory))
    .filter((file) => file.endsWith(".sql"))
    .sort((a, b) => a.localeCompare(b));

  for (const file of files) {
    const applied = await pool.query("SELECT 1 FROM schema_migrations WHERE name = $1", [file]);
    if (applied.rows[0]) continue;

    const sql = await readFile(new URL(file, migrationsDirectory), "utf8");
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(sql);
      await client.query("INSERT INTO schema_migrations (name) VALUES ($1)", [file]);
      await client.query("COMMIT");
      console.log(`[migrations] applied ${file}`);
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
}

import "dotenv/config";
import { parseArgs } from "node:util";
import pg from "pg";

/**
 * إنشاء أول مدرسة وأول مدير لها بأمان.
 *
 * مثال:
 *   BOOTSTRAP_CONFIRM=YES pnpm bootstrap:school \
 *     --school "مدرسة النور" --code nour-school \
 *     --admin-open-id "manus-open-id" --admin-name "أحمد"
 */
const { values } = parseArgs({
  options: {
    school: { type: "string" },
    code: { type: "string" },
    "admin-open-id": { type: "string" },
    "admin-name": { type: "string" },
    "admin-email": { type: "string" },
  },
});

const connectionString = process.env.SUPABASE_DATABASE_URL ?? process.env.POSTGRES_DATABASE_URL;
if (!connectionString) throw new Error("SUPABASE_DATABASE_URL or POSTGRES_DATABASE_URL is required");
if (process.env.BOOTSTRAP_CONFIRM !== "YES") {
  throw new Error("Refusing to bootstrap without BOOTSTRAP_CONFIRM=YES.");
}

const schoolName = values.school?.trim();
const schoolCode = values.code?.trim();
const adminOpenId = values["admin-open-id"]?.trim();
if (!schoolName || !schoolCode || !adminOpenId) {
  throw new Error("Required: --school, --code, --admin-open-id");
}

const databaseUrl: string = connectionString;

async function main() {
  const pool = new pg.Pool({
    connectionString: databaseUrl,
    max: 2,
    ssl: databaseUrl.includes("supabase") ? { rejectUnauthorized: false } : undefined,
  });
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("CREATE EXTENSION IF NOT EXISTS pgcrypto");

    const admin = await client.query<{ id: string }>(
      `INSERT INTO app_users (open_id, name, email) VALUES ($1, $2, $3)
       ON CONFLICT (open_id) DO UPDATE SET
         name = COALESCE(EXCLUDED.name, app_users.name),
         email = COALESCE(EXCLUDED.email, app_users.email),
         updated_at = now()
       RETURNING id`,
      [adminOpenId, values["admin-name"]?.trim() || null, values["admin-email"]?.trim() || null],
    );
    const adminUserId = admin.rows[0].id;

    const school = await client.query<{ id: string; createdAt: string }>(
      `INSERT INTO schools (name, code) VALUES ($1, $2)
       ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name
       RETURNING id, created_at AS "createdAt"`,
      [schoolName, schoolCode],
    );
    const schoolId = school.rows[0].id;

    const membership = await client.query<{ id: string }>(
      `INSERT INTO school_memberships (school_id, user_id, role, active)
       VALUES ($1, $2, 'school_admin', true)
       ON CONFLICT (school_id, user_id, role) DO UPDATE SET active = true
       RETURNING id`,
      [schoolId, adminUserId],
    );

    await client.query(
      `INSERT INTO audit_logs (school_id, actor_open_id, actor_user_id, action, target_type, target_id, after)
       VALUES ($1, $2, $3, 'school.bootstrap', 'school', $1, $4)`,
      [schoolId, adminOpenId, adminUserId, JSON.stringify({ schoolName, schoolCode, adminOpenId })],
    );

    await client.query("COMMIT");
    console.log(JSON.stringify({ schoolId, schoolCode, adminOpenId, membershipId: membership.rows[0].id }, null, 2));
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

void main().catch((error) => {
  console.error("[bootstrap] failed", error);
  process.exitCode = 1;
});

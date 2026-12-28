import { randomBytes } from "node:crypto";
import { TRPCError } from "@trpc/server";
import {
  defaultMatrixForSchoolAdminRole,
  hasPlatformCapability,
  HIERARCHY_ROLE_DEFINITIONS,
  isPlatformRole,
  isSensitiveAccount,
  mergeDelegatedPermissions,
  PLATFORM_CAPABILITY_MAP,
  SCHOOL_PLAN_META,
  validateDelegationWithinScope,
  type AccessScopeType,
  type PlatformCapability,
  type PlatformRole,
  type SchoolPlanTier,
  type SchoolTenantStatus,
} from "../shared/platform-hierarchy";
import { hasRbacPermission, type RbacAction, type RbacModule, type RbacPermissionMatrix } from "../shared/user-management";
import { hashPassword, normalizeEmail } from "./_core/password";
import {
  buildOtpAuthUri,
  checkMfaLockout,
  clearMfaFailures,
  consumeRecoveryCode,
  decryptMfaSecret,
  encryptMfaSecret,
  generateRecoveryCodes,
  generateTotpSecret,
  hashRecoveryCode,
  recordMfaFailure,
  verifyTotpCode,
  verifyTotpCodeWithReplayGuard,
} from "./_core/totp";
import { writeAuditLog } from "./audit-db";
import type { LearningUser } from "./learning-shared";
import { ensureNotificationUser, getNotificationPool } from "./notifications-db";

function generateSecureTempPassword(): string {
  return `Msr@${randomBytes(4).toString("hex")}!`;
}

export type UserPlatformContext = {
  userId: string;
  platformRole: PlatformRole | null;
  mfaEnabled: boolean;
  mfaEnrolledAt: string | null;
  capabilities: PlatformCapability[];
};

export async function getUserPlatformContext(user: LearningUser): Promise<UserPlatformContext> {
  const userId = await ensureNotificationUser(user);
  const res = await getNotificationPool().query<{
    platformRole: string | null;
    mfaEnabled: boolean;
    mfaEnrolledAt: Date | null;
    accountStatus: string;
  }>(
    `SELECT platform_role AS "platformRole",
            COALESCE(mfa_enabled, false) AS "mfaEnabled",
            mfa_enrolled_at AS "mfaEnrolledAt",
            COALESCE(account_status, 'active') AS "accountStatus"
     FROM app_users
     WHERE id = $1
     LIMIT 1`,
    [userId],
  );
  const row = res.rows[0];
  const platformRole =
    row && row.accountStatus !== "suspended" && isPlatformRole(row.platformRole)
      ? row.platformRole
      : null;

  return {
    userId,
    platformRole,
    mfaEnabled: Boolean(row?.mfaEnabled),
    mfaEnrolledAt: row?.mfaEnrolledAt ? row.mfaEnrolledAt.toISOString() : null,
    capabilities: platformRole ? PLATFORM_CAPABILITY_MAP[platformRole] : [],
  };
}

export async function requirePlatformCapability(
  user: LearningUser,
  capability: PlatformCapability,
): Promise<{ userId: string; platformRole: PlatformRole }> {
  const ctx = await getUserPlatformContext(user);
  if (!ctx.platformRole || !hasPlatformCapability(ctx.platformRole, capability)) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "لا تملك صلاحية على مستوى إدارة المنصة لتنفيذ هذا الإجراء.",
    });
  }
  const securityPolicy = await getRuntimeSecurityPolicy();
  if (securityPolicy.requireMfaForSensitiveRoles && !ctx.mfaEnabled) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "سياسة الأمان تفرض تفعيل المصادقة الثنائية (MFA) قبل تنفيذ إجراءات قيادة المنصة. يرجى تفعيلها من الإعدادات أولاً.",
    });
  }
  return { userId: ctx.userId, platformRole: ctx.platformRole };
}

export async function requireAnyPlatformRole(
  user: LearningUser,
): Promise<{ userId: string; platformRole: PlatformRole }> {
  const ctx = await getUserPlatformContext(user);
  if (!ctx.platformRole) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "هذا القسم مخصص حصرياً لقيادة وإدارة المنصة.",
    });
  }
  return { userId: ctx.userId, platformRole: ctx.platformRole };
}

/* ============================================================================
 * 1. لوحة القيادة لمالك النظام ومدير المنصة (KPIs + المدارس + الإعدادات)
 * ========================================================================== */

export async function getPlatformGovernanceOverview(user: LearningUser) {
  const actor = await requireAnyPlatformRole(user);
  const pool = getNotificationPool();

  const [schoolStatsRes, userStatsRes, mfaStatsRes, settingsRes, recentLogsRes] = await Promise.all([
    pool.query<{
      totalSchools: number;
      activeSchools: number;
      trialSchools: number;
      suspendedSchools: number;
    }>(
      `SELECT count(*)::int AS "totalSchools",
              count(*) FILTER (WHERE COALESCE(status, 'active') = 'active')::int AS "activeSchools",
              count(*) FILTER (WHERE COALESCE(status, 'active') = 'trial')::int AS "trialSchools",
              count(*) FILTER (WHERE COALESCE(status, 'active') = 'suspended')::int AS "suspendedSchools"
       FROM schools`,
    ),
    pool.query<{
      totalUsers: number;
      platformAdmins: number;
      activeUsers: number;
      suspendedUsers: number;
      students: number;
      teachers: number;
      parents: number;
      schoolAdmins: number;
    }>(
      `SELECT
         (SELECT count(*)::int FROM app_users) AS "totalUsers",
         (SELECT count(*)::int FROM app_users WHERE platform_role IS NOT NULL) AS "platformAdmins",
         (SELECT count(*)::int FROM app_users WHERE COALESCE(account_status, 'active') = 'active') AS "activeUsers",
         (SELECT count(*)::int FROM app_users WHERE COALESCE(account_status, 'active') = 'suspended') AS "suspendedUsers",
         (SELECT count(DISTINCT user_id)::int FROM school_memberships WHERE role = 'student' AND active = true) AS "students",
         (SELECT count(DISTINCT user_id)::int FROM school_memberships WHERE role = 'teacher' AND active = true) AS "teachers",
         (SELECT count(DISTINCT user_id)::int FROM school_memberships WHERE role = 'parent' AND active = true) AS "parents",
         (SELECT count(DISTINCT user_id)::int FROM school_memberships WHERE role = 'school_admin' AND active = true) AS "schoolAdmins"`,
    ),
    pool.query<{
      sensitiveTotal: number;
      sensitiveWithMfa: number;
      activeDelegations: number;
    }>(
      `SELECT
         (SELECT count(DISTINCT au.id)::int
          FROM app_users au
          LEFT JOIN school_memberships sm ON sm.user_id = au.id AND sm.active = true AND sm.role = 'school_admin'
          WHERE au.platform_role IS NOT NULL
             OR COALESCE(sm.admin_sub_role, '') IN ('principal', 'vice_principal', 'school_sys_admin')
         ) AS "sensitiveTotal",
         (SELECT count(DISTINCT au.id)::int
          FROM app_users au
          LEFT JOIN school_memberships sm ON sm.user_id = au.id AND sm.active = true AND sm.role = 'school_admin'
          WHERE COALESCE(au.mfa_enabled, false) = true
            AND (au.platform_role IS NOT NULL
                 OR COALESCE(sm.admin_sub_role, '') IN ('principal', 'vice_principal', 'school_sys_admin'))
         ) AS "sensitiveWithMfa",
         (SELECT count(*)::int
          FROM permission_delegations
          WHERE active = true AND (expires_at IS NULL OR expires_at > now())
         ) AS "activeDelegations"`,
    ),
    pool.query<{ key: string; value: Record<string, unknown>; updatedAt: Date }>(
      `SELECT key, value, updated_at AS "updatedAt" FROM platform_settings`,
    ),
    pool.query<{
      id: string;
      schoolId: string | null;
      schoolName: string | null;
      actorName: string | null;
      actorOpenId: string | null;
      action: string;
      targetType: string | null;
      targetId: string | null;
      createdAt: Date;
    }>(
      `SELECT al.id,
              al.school_id AS "schoolId",
              s.name AS "schoolName",
              au.name AS "actorName",
              al.actor_open_id AS "actorOpenId",
              al.action,
              al.target_type AS "targetType",
              al.target_id AS "targetId",
              al.created_at AS "createdAt"
       FROM audit_logs al
       LEFT JOIN schools s ON s.id = al.school_id
       LEFT JOIN app_users au ON au.id = al.actor_user_id
       ORDER BY al.created_at DESC
       LIMIT 15`,
    ),
  ]);

  const settingsMap: Record<string, Record<string, unknown>> = {};
  for (const row of settingsRes.rows) {
    settingsMap[row.key] = row.value ?? {};
  }

  return {
    actorRole: actor.platformRole,
    actorRoleLabel: HIERARCHY_ROLE_DEFINITIONS[actor.platformRole].label,
    capabilities: PLATFORM_CAPABILITY_MAP[actor.platformRole],
    schools: schoolStatsRes.rows[0] ?? {
      totalSchools: 0,
      activeSchools: 0,
      trialSchools: 0,
      suspendedSchools: 0,
    },
    users: userStatsRes.rows[0] ?? {
      totalUsers: 0,
      platformAdmins: 0,
      activeUsers: 0,
      suspendedUsers: 0,
      students: 0,
      teachers: 0,
      parents: 0,
      schoolAdmins: 0,
    },
    security: mfaStatsRes.rows[0] ?? {
      sensitiveTotal: 0,
      sensitiveWithMfa: 0,
      activeDelegations: 0,
    },
    settings: settingsMap,
    recentAuditLogs: recentLogsRes.rows.map((r) => ({
      ...r,
      createdAt: r.createdAt.toISOString(),
    })),
  };
}

/* ============================================================================
 * 2. إدارة مديري المنصة (حصرياً لمالك النظام System Owner)
 * ========================================================================== */

export async function listPlatformAdmins(user: LearningUser) {
  await requireAnyPlatformRole(user);
  const res = await getNotificationPool().query<{
    id: string;
    openId: string;
    name: string | null;
    email: string | null;
    phone: string | null;
    platformRole: PlatformRole;
    accountStatus: string;
    mfaEnabled: boolean;
    lastSignedIn: Date | null;
    createdAt: Date;
  }>(
    `SELECT id,
            open_id AS "openId",
            name,
            email,
            phone,
            platform_role AS "platformRole",
            COALESCE(account_status, 'active') AS "accountStatus",
            COALESCE(mfa_enabled, false) AS "mfaEnabled",
            last_signed_in AS "lastSignedIn",
            created_at AS "createdAt"
     FROM app_users
     WHERE platform_role IS NOT NULL
     ORDER BY
       CASE platform_role
         WHEN 'system_owner' THEN 1
         WHEN 'platform_super_admin' THEN 2
         WHEN 'platform_deputy' THEN 3
         WHEN 'operations_manager' THEN 4
         WHEN 'support_manager' THEN 5
         WHEN 'security_officer' THEN 6
         ELSE 99
       END,
       created_at ASC`,
  );

  return res.rows.map((r) => ({
    ...r,
    roleLabel: HIERARCHY_ROLE_DEFINITIONS[r.platformRole]?.label ?? r.platformRole,
    lastSignedIn: r.lastSignedIn ? r.lastSignedIn.toISOString() : null,
    createdAt: r.createdAt.toISOString(),
  }));
}

export async function upsertPlatformAdmin(
  user: LearningUser,
  input: {
    userId?: string;
    name?: string;
    email?: string;
    phone?: string;
    password?: string;
    platformRole: PlatformRole | null;
  },
) {
  const actor = await requirePlatformCapability(user, "manage_platform_admins");
  const pool = getNotificationPool();

  let targetUserId = input.userId ?? null;
  let generatedPassword: string | null = null;
  let previousRole: string | null = null;

  if (!targetUserId && input.email) {
    const emailNorm = normalizeEmail(input.email);
    const existing = await pool.query<{ id: string; platformRole: string | null }>(
      `SELECT id, platform_role AS "platformRole" FROM app_users WHERE lower(email) = $1 LIMIT 1`,
      [emailNorm],
    );
    if (existing.rows[0]) {
      targetUserId = existing.rows[0].id;
      previousRole = existing.rows[0].platformRole;
    } else {
      if (!input.platformRole) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "لا يمكن إنشاء حساب بدون دور إداري." });
      }
      const rawName = (input.name ?? "").trim();
      if (rawName.length < 2) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "الاسم الكامل مطلوب لإنشاء حساب مدير منصة جديد." });
      }
      const rawPassword = input.password?.trim() || generateSecureTempPassword();
      generatedPassword = input.password?.trim() ? null : rawPassword;
      const passwordHash = await hashPassword(rawPassword);
      const openId = `platform_${Date.now().toString(36)}_${randomBytes(3).toString("hex")}`;

      const created = await pool.query<{ id: string }>(
        `INSERT INTO app_users (open_id, name, email, phone, role, platform_role, login_method, password_hash, account_status, must_change_password)
         VALUES ($1, $2, $3, $4, 'admin', $5, 'password', $6, 'active', $7)
         RETURNING id`,
        [
          openId,
          rawName,
          emailNorm,
          input.phone?.trim() || null,
          input.platformRole,
          passwordHash,
          Boolean(generatedPassword),
        ],
      );
      targetUserId = created.rows[0].id;
    }
  } else if (targetUserId) {
    const existing = await pool.query<{ id: string; platformRole: string | null }>(
      `SELECT id, platform_role AS "platformRole" FROM app_users WHERE id = $1 LIMIT 1`,
      [targetUserId],
    );
    if (!existing.rows[0]) {
      throw new TRPCError({ code: "NOT_FOUND", message: "الحساب المستهدف غير موجود." });
    }
    previousRole = existing.rows[0].platformRole;
  }

  if (!targetUserId) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "يرجى تحديد المستخدم أو إدخال بريده الإلكتروني." });
  }

  // حماية آخر مالك نظام نشط ومنع سحب المالك صلاحيته من نفسه بالخطأ
  if (previousRole === "system_owner" && input.platformRole !== "system_owner") {
    if (targetUserId === actor.userId) {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "لا يمكن لمالك النظام سحب دور مالك النظام من حسابه الشخصي مباشرة.",
      });
    }
    const ownersCount = await pool.query<{ cnt: number }>(
      `SELECT count(*)::int AS cnt
       FROM app_users
       WHERE platform_role = 'system_owner'
         AND COALESCE(account_status, 'active') = 'active'
         AND id <> $1`,
      [targetUserId],
    );
    if ((ownersCount.rows[0]?.cnt ?? 0) === 0) {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "لا يمكن إزالة آخر مالك نظام نشط في المنصة.",
      });
    }
  }

  await pool.query(
    `UPDATE app_users
     SET platform_role = $2::varchar,
         role = CASE WHEN $3::boolean THEN 'admin'::system_user_role ELSE role END,
         updated_at = now()
     WHERE id = $1`,
    [targetUserId, input.platformRole, Boolean(input.platformRole)],
  );

  await writeAuditLog({
    schoolId: null,
    actorOpenId: user.openId,
    actorUserId: actor.userId,
    action: input.platformRole ? "platform.admin_assigned" : "platform.admin_revoked",
    targetType: "app_user",
    targetId: targetUserId,
    before: { platformRole: previousRole },
    after: { platformRole: input.platformRole },
  });

  return {
    userId: targetUserId,
    platformRole: input.platformRole,
    temporaryPassword: generatedPassword,
  };
}

/* ============================================================================
 * 3. الإعدادات العامة للمنصة (System Owner للتحكم والتعديل)
 * ========================================================================== */

export type RuntimeSecurityPolicy = {
  requireMfaForSensitiveRoles: boolean;
  sessionTimeoutHours: number;
  enforceStrongPasswords: boolean;
};

const DEFAULT_RUNTIME_SECURITY_POLICY: RuntimeSecurityPolicy = {
  requireMfaForSensitiveRoles: false,
  sessionTimeoutHours: 168,
  enforceStrongPasswords: false,
};

let cachedSecurityPolicy: { value: RuntimeSecurityPolicy; expiresAtMs: number } | null = null;

export function invalidateRuntimeSecurityPolicyCache(): void {
  cachedSecurityPolicy = null;
}

export async function getRuntimeSecurityPolicy(): Promise<RuntimeSecurityPolicy> {
  const now = Date.now();
  if (cachedSecurityPolicy && cachedSecurityPolicy.expiresAtMs > now) {
    return cachedSecurityPolicy.value;
  }
  try {
    const pool = getNotificationPool();
    const res = await pool.query<{ value: Partial<RuntimeSecurityPolicy> | null }>(
      `SELECT value FROM platform_settings WHERE key = 'security_policy' LIMIT 1`,
    );
    const raw = res.rows[0]?.value ?? {};
    const rawHours = Number(raw.sessionTimeoutHours);
    const sessionTimeoutHours =
      Number.isFinite(rawHours) && rawHours >= 1 && rawHours <= 720
        ? Math.floor(rawHours)
        : DEFAULT_RUNTIME_SECURITY_POLICY.sessionTimeoutHours;
    const resolved: RuntimeSecurityPolicy = {
      requireMfaForSensitiveRoles: Boolean(raw.requireMfaForSensitiveRoles),
      sessionTimeoutHours,
      enforceStrongPasswords: Boolean(raw.enforceStrongPasswords),
    };
    cachedSecurityPolicy = { value: resolved, expiresAtMs: now + 15_000 };
    return resolved;
  } catch {
    return DEFAULT_RUNTIME_SECURITY_POLICY;
  }
}

export function validatePasswordAgainstPolicy(
  password: string,
  enforceStrongPasswords: boolean,
): { ok: boolean; message?: string } {
  if (password.length < 8 || password.length > 128) {
    return { ok: false, message: "كلمة المرور يجب أن تكون بين 8 و128 حرفاً." };
  }
  if (!enforceStrongPasswords) return { ok: true };
  const hasLower = /[a-z]/.test(password);
  const hasUpper = /[A-Z]/.test(password);
  const hasDigit = /\d/.test(password);
  const hasSymbol = /[^A-Za-z0-9]/.test(password);
  if (!hasLower || !hasUpper || !hasDigit || !hasSymbol) {
    return {
      ok: false,
      message: "سياسة الأمان تتطلب كلمة مرور قوية تحتوي على حرف كبير وصغير ورقم ورمز خاص.",
    };
  }
  return { ok: true };
}

export async function isSensitiveRoleUser(userId: string): Promise<boolean> {
  const pool = getNotificationPool();
  const [platRes, adminRes] = await Promise.all([
    pool.query<{ platformRole: string | null }>(
      `SELECT platform_role AS "platformRole" FROM app_users WHERE id = $1 LIMIT 1`,
      [userId],
    ),
    pool.query<{ adminSubRole: string | null }>(
      `SELECT COALESCE(admin_sub_role, 'principal') AS "adminSubRole"
       FROM school_memberships
       WHERE user_id = $1 AND role = 'school_admin' AND active = true
       LIMIT 1`,
      [userId],
    ),
  ]);
  const platformRole = platRes.rows[0]?.platformRole ?? null;
  return isSensitiveAccount({
    platformRole: isPlatformRole(platformRole) ? platformRole : null,
    adminSubRole: adminRes.rows[0]?.adminSubRole ?? null,
  });
}

export async function updatePlatformSettings(
  user: LearningUser,
  input: {
    requireMfaForSensitiveRoles?: boolean;
    sessionTimeoutHours?: number;
    enforceStrongPasswords?: boolean;
    maintenanceMode?: boolean;
    defaultPlanTier?: SchoolPlanTier;
    defaultMaxStudents?: number;
    defaultTrialDays?: number;
    supportEmail?: string;
  },
) {
  const actor = await requirePlatformCapability(user, "manage_platform_settings");
  const pool = getNotificationPool();

  const existingRes = await pool.query<{ key: string; value: Record<string, unknown> }>(
    `SELECT key, value FROM platform_settings WHERE key IN ('security_policy', 'platform_defaults')`,
  );
  const current: Record<string, Record<string, unknown>> = {
    security_policy: {},
    platform_defaults: {},
  };
  for (const r of existingRes.rows) current[r.key] = r.value ?? {};

  const nextSecurity = {
    ...current.security_policy,
    ...(input.requireMfaForSensitiveRoles !== undefined
      ? { requireMfaForSensitiveRoles: input.requireMfaForSensitiveRoles }
      : {}),
    ...(input.sessionTimeoutHours !== undefined ? { sessionTimeoutHours: input.sessionTimeoutHours } : {}),
    ...(input.enforceStrongPasswords !== undefined
      ? { enforceStrongPasswords: input.enforceStrongPasswords }
      : {}),
  };

  const nextDefaults = {
    ...current.platform_defaults,
    ...(input.maintenanceMode !== undefined ? { maintenanceMode: input.maintenanceMode } : {}),
    ...(input.defaultPlanTier !== undefined ? { defaultPlanTier: input.defaultPlanTier } : {}),
    ...(input.defaultMaxStudents !== undefined ? { defaultMaxStudents: input.defaultMaxStudents } : {}),
    ...(input.defaultTrialDays !== undefined ? { defaultTrialDays: input.defaultTrialDays } : {}),
    ...(input.supportEmail !== undefined ? { supportEmail: input.supportEmail } : {}),
  };

  await pool.query(
    `INSERT INTO platform_settings (key, value, updated_by, updated_at)
     VALUES ('security_policy', $1::jsonb, $3, now()),
            ('platform_defaults', $2::jsonb, $3, now())
     ON CONFLICT (key) DO UPDATE
       SET value = EXCLUDED.value,
           updated_by = EXCLUDED.updated_by,
           updated_at = now()`,
    [JSON.stringify(nextSecurity), JSON.stringify(nextDefaults), actor.userId],
  );

  await writeAuditLog({
    schoolId: null,
    actorOpenId: user.openId,
    actorUserId: actor.userId,
    action: "platform.settings_updated",
    targetType: "platform_settings",
    targetId: "global",
    before: current,
    after: { security_policy: nextSecurity, platform_defaults: nextDefaults },
  });

  invalidateRuntimeSecurityPolicyCache();

  return {
    security_policy: nextSecurity,
    platform_defaults: nextDefaults,
  };
}

/* ============================================================================
 * 4. إدارة المدارس المتعددة (Multi-Tenant Schools + تعيين مدير المدرسة)
 * ========================================================================== */

export async function listPlatformSchools(
  user: LearningUser,
  input?: { search?: string; status?: SchoolTenantStatus; planTier?: SchoolPlanTier; limit?: number; offset?: number },
) {
  await requirePlatformCapability(user, "monitor_operations");
  const pool = getNotificationPool();
  const params: unknown[] = [];
  const clauses: string[] = [];

  if (input?.search?.trim()) {
    params.push(`%${input.search.trim().toLowerCase()}%`);
    clauses.push(`(lower(s.name) LIKE $${params.length} OR lower(s.code) LIKE $${params.length})`);
  }
  if (input?.status) {
    params.push(input.status);
    clauses.push(`COALESCE(s.status, 'active') = $${params.length}`);
  }
  if (input?.planTier) {
    params.push(input.planTier);
    clauses.push(`COALESCE(s.plan_tier, 'standard') = $${params.length}`);
  }

  const whereSql = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
  const limit = Math.min(500, Math.max(1, Number(input?.limit ?? 100)));
  const offset = Math.max(0, Number(input?.offset ?? 0));
  params.push(limit, offset);
  const limitParamIdx = params.length - 1;
  const offsetParamIdx = params.length;

  const res = await pool.query<{
    id: string;
    name: string;
    code: string;
    timezone: string;
    status: SchoolTenantStatus;
    planTier: SchoolPlanTier;
    maxStudents: number;
    subscriptionExpiresAt: Date | null;
    platformNotes: string | null;
    createdAt: Date;
    studentsCount: number;
    teachersCount: number;
    parentsCount: number;
    adminsCount: number;
    classesCount: number;
    tasksCount: number;
    principalName: string | null;
    principalEmail: string | null;
  }>(
    `SELECT s.id,
            s.name,
            s.code,
            s.timezone,
            COALESCE(s.status, 'active') AS status,
            COALESCE(s.plan_tier, 'standard') AS "planTier",
            COALESCE(s.max_students, 500)::int AS "maxStudents",
            s.subscription_expires_at AS "subscriptionExpiresAt",
            s.platform_notes AS "platformNotes",
            s.created_at AS "createdAt",
            (SELECT count(DISTINCT user_id)::int FROM school_memberships WHERE school_id = s.id AND role = 'student' AND active = true) AS "studentsCount",
            (SELECT count(DISTINCT user_id)::int FROM school_memberships WHERE school_id = s.id AND role = 'teacher' AND active = true) AS "teachersCount",
            (SELECT count(DISTINCT user_id)::int FROM school_memberships WHERE school_id = s.id AND role = 'parent' AND active = true) AS "parentsCount",
            (SELECT count(DISTINCT user_id)::int FROM school_memberships WHERE school_id = s.id AND role = 'school_admin' AND active = true) AS "adminsCount",
            (SELECT count(*)::int FROM classes WHERE school_id = s.id) AS "classesCount",
            (SELECT count(*)::int FROM study_tasks WHERE school_id = s.id) AS "tasksCount",
            (SELECT au.name
             FROM school_memberships sm
             JOIN app_users au ON au.id = sm.user_id
             WHERE sm.school_id = s.id AND sm.role = 'school_admin' AND sm.active = true
             ORDER BY COALESCE(au.is_primary_principal, false) DESC, sm.created_at ASC
             LIMIT 1) AS "principalName",
            (SELECT au.email
             FROM school_memberships sm
             JOIN app_users au ON au.id = sm.user_id
             WHERE sm.school_id = s.id AND sm.role = 'school_admin' AND sm.active = true
             ORDER BY COALESCE(au.is_primary_principal, false) DESC, sm.created_at ASC
             LIMIT 1) AS "principalEmail"
     FROM schools s
     ${whereSql}
     ORDER BY s.created_at DESC
     LIMIT $${limitParamIdx} OFFSET $${offsetParamIdx}`,
    params,
  );

  return res.rows.map((r) => ({
    ...r,
    subscriptionExpiresAt: r.subscriptionExpiresAt ? r.subscriptionExpiresAt.toISOString() : null,
    createdAt: r.createdAt.toISOString(),
  }));
}

export async function createSchoolWithPrincipal(
  user: LearningUser,
  input: {
    schoolName: string;
    schoolCode: string;
    timezone?: string;
    planTier?: SchoolPlanTier;
    status?: SchoolTenantStatus;
    maxStudents?: number;
    subscriptionExpiresAt?: string | null;
    principalName: string;
    principalEmail: string;
    principalPhone?: string;
    principalPassword?: string;
  },
) {
  const actor = await requirePlatformCapability(user, "create_principals");
  const pool = getNotificationPool();
  const cleanCode = input.schoolCode
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (cleanCode.length < 3) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "رمز المدرسة يجب أن يحتوي على 3 أحرف إنجليزية أو أرقام على الأقل." });
  }

  const codeCheck = await pool.query<{ id: string }>(`SELECT id FROM schools WHERE lower(code) = $1 LIMIT 1`, [cleanCode]);
  if (codeCheck.rows[0]) {
    throw new TRPCError({ code: "CONFLICT", message: "رمز المدرسة مستخدم مسبقاً لمدرسة أخرى." });
  }

  const planTier: SchoolPlanTier = input.planTier ?? "standard";
  const status: SchoolTenantStatus = input.status ?? "active";
  const maxStudents = input.maxStudents ?? SCHOOL_PLAN_META[planTier].defaultMaxStudents;
  const emailNorm = normalizeEmail(input.principalEmail);

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const schoolRes = await client.query<{ id: string; name: string; code: string }>(
      `INSERT INTO schools (name, code, timezone, status, plan_tier, max_students, subscription_expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id, name, code`,
      [
        input.schoolName.trim(),
        cleanCode,
        input.timezone?.trim() || "Asia/Riyadh",
        status,
        planTier,
        maxStudents,
        input.subscriptionExpiresAt ? new Date(input.subscriptionExpiresAt) : null,
      ],
    );
    const school = schoolRes.rows[0];

    // البحث عن حساب المدير أو إنشاؤه تلقائياً
    const existingPrincipal = await client.query<{ id: string }>(
      `SELECT id FROM app_users WHERE lower(email) = $1 LIMIT 1`,
      [emailNorm],
    );
    let principalUserId: string;
    let temporaryPassword: string | null = null;

    if (existingPrincipal.rows[0]) {
      principalUserId = existingPrincipal.rows[0].id;
      await client.query(
        `UPDATE app_users SET is_primary_principal = true, updated_at = now() WHERE id = $1`,
        [principalUserId],
      );
    } else {
      const rawPassword = input.principalPassword?.trim() || generateSecureTempPassword();
      temporaryPassword = input.principalPassword?.trim() ? null : rawPassword;
      const passwordHash = await hashPassword(rawPassword);
      const openId = `principal_${cleanCode}_${randomBytes(3).toString("hex")}`;
      const userRes = await client.query<{ id: string }>(
        `INSERT INTO app_users (open_id, name, email, phone, role, login_method, password_hash, account_status, must_change_password, is_primary_principal)
         VALUES ($1, $2, $3, $4, 'user', 'password', $5, 'active', $6, true)
         RETURNING id`,
        [
          openId,
          input.principalName.trim(),
          emailNorm,
          input.principalPhone?.trim() || null,
          passwordHash,
          Boolean(temporaryPassword),
        ],
      );
      principalUserId = userRes.rows[0].id;
    }

    await client.query(
      `INSERT INTO school_memberships (school_id, user_id, role, active, admin_sub_role, membership_status, access_scope)
       VALUES ($1, $2, 'school_admin', true, 'principal', 'active', 'school')
       ON CONFLICT (school_id, user_id, role) DO UPDATE
         SET active = true,
             admin_sub_role = 'principal',
             membership_status = 'active',
             access_scope = 'school'`,
      [school.id, principalUserId],
    );

    await client.query("COMMIT");

    await writeAuditLog({
      schoolId: school.id,
      actorOpenId: user.openId,
      actorUserId: actor.userId,
      action: "platform.school_created_with_principal",
      targetType: "school",
      targetId: school.id,
      after: {
        schoolName: school.name,
        schoolCode: school.code,
        planTier,
        status,
        maxStudents,
        principalUserId,
        principalEmail: emailNorm,
      },
    });

    return {
      schoolId: school.id,
      schoolName: school.name,
      schoolCode: school.code,
      principalUserId,
      principalEmail: emailNorm,
      temporaryPassword,
    };
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

export async function updateSchoolGovernance(
  user: LearningUser,
  input: {
    schoolId: string;
    status?: SchoolTenantStatus;
    planTier?: SchoolPlanTier;
    maxStudents?: number;
    subscriptionExpiresAt?: string | null;
    platformNotes?: string | null;
  },
) {
  const needsSubscriptionCap =
    input.planTier !== undefined ||
    input.maxStudents !== undefined ||
    input.subscriptionExpiresAt !== undefined;
  const actor = await requirePlatformCapability(
    user,
    needsSubscriptionCap ? "manage_subscriptions" : "manage_schools",
  );
  const pool = getNotificationPool();

  const beforeRes = await pool.query<{
    id: string;
    status: string;
    planTier: string;
    maxStudents: number;
  }>(
    `SELECT id,
            COALESCE(status, 'active') AS status,
            COALESCE(plan_tier, 'standard') AS "planTier",
            COALESCE(max_students, 500)::int AS "maxStudents"
     FROM schools WHERE id = $1 LIMIT 1`,
    [input.schoolId],
  );
  if (!beforeRes.rows[0]) {
    throw new TRPCError({ code: "NOT_FOUND", message: "المدرسة المطلوبة غير موجودة." });
  }

  const updates: string[] = [];
  const params: unknown[] = [input.schoolId];

  if (input.status !== undefined) {
    params.push(input.status);
    updates.push(`status = $${params.length}`);
  }
  if (input.planTier !== undefined) {
    params.push(input.planTier);
    updates.push(`plan_tier = $${params.length}`);
  }
  if (input.maxStudents !== undefined) {
    params.push(input.maxStudents);
    updates.push(`max_students = $${params.length}`);
  }
  if (input.subscriptionExpiresAt !== undefined) {
    params.push(input.subscriptionExpiresAt ? new Date(input.subscriptionExpiresAt) : null);
    updates.push(`subscription_expires_at = $${params.length}`);
  }
  if (input.platformNotes !== undefined) {
    params.push(input.platformNotes);
    updates.push(`platform_notes = $${params.length}`);
  }

  if (updates.length > 0) {
    await pool.query(`UPDATE schools SET ${updates.join(", ")} WHERE id = $1`, params);
  }

  await writeAuditLog({
    schoolId: input.schoolId,
    actorOpenId: user.openId,
    actorUserId: actor.userId,
    action: "platform.school_governance_updated",
    targetType: "school",
    targetId: input.schoolId,
    before: beforeRes.rows[0],
    after: input,
  });

  return { ok: true as const };
}

/* ============================================================================
 * 5. مسار الدعم الفني والأمان المستقل (بحث شامل + إدارة جلسات + سجل العمليات)
 * ========================================================================== */

export async function listPlatformUsers(
  user: LearningUser,
  input?: { search?: string; accountStatus?: string; limit?: number },
) {
  const ctx = await requireAnyPlatformRole(user);
  if (
    !hasPlatformCapability(ctx.platformRole, "support_users") &&
    !hasPlatformCapability(ctx.platformRole, "security_audit")
  ) {
    throw new TRPCError({ code: "FORBIDDEN", message: "دورك لا يتيح عرض دليل المستخدمين الشامل للمنصة." });
  }
  const pool = getNotificationPool();
  const params: unknown[] = [];
  const clauses: string[] = [];

  if (input?.search?.trim()) {
    params.push(`%${input.search.trim().toLowerCase()}%`);
    clauses.push(
      `(lower(COALESCE(au.name, '')) LIKE $${params.length} OR lower(COALESCE(au.email, '')) LIKE $${params.length} OR lower(au.open_id) LIKE $${params.length})`,
    );
  }
  if (input?.accountStatus && input.accountStatus !== "all") {
    params.push(input.accountStatus);
    clauses.push(`COALESCE(au.account_status, 'active') = $${params.length}`);
  }
  params.push(Math.min(Math.max(input?.limit ?? 40, 1), 100));

  const whereSql = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
  const res = await pool.query<{
    id: string;
    openId: string;
    name: string | null;
    email: string | null;
    phone: string | null;
    platformRole: PlatformRole | null;
    accountStatus: string;
    mfaEnabled: boolean;
    lastSignedIn: Date | null;
    schoolSummary: string | null;
  }>(
    `SELECT au.id,
            au.open_id AS "openId",
            au.name,
            au.email,
            au.phone,
            au.platform_role AS "platformRole",
            COALESCE(au.account_status, 'active') AS "accountStatus",
            COALESCE(au.mfa_enabled, false) AS "mfaEnabled",
            au.last_signed_in AS "lastSignedIn",
            (SELECT string_agg(DISTINCT s.name || ' (' || COALESCE(sm.admin_sub_role, sm.staff_sub_role, sm.role::text) || ')', ' • ')
             FROM school_memberships sm
             JOIN schools s ON s.id = sm.school_id
             WHERE sm.user_id = au.id AND sm.active = true) AS "schoolSummary"
     FROM app_users au
     ${whereSql}
     ORDER BY au.last_signed_in DESC NULLS LAST, au.created_at DESC
     LIMIT $${params.length}`,
    params,
  );

  return res.rows.map((r) => ({
    ...r,
    platformRoleLabel: r.platformRole ? HIERARCHY_ROLE_DEFINITIONS[r.platformRole]?.label ?? r.platformRole : null,
    lastSignedIn: r.lastSignedIn ? r.lastSignedIn.toISOString() : null,
  }));
}

export async function platformRevokeUserSessions(user: LearningUser, input: { targetUserId: string; reason?: string }) {
  const actor = await requirePlatformCapability(user, "revoke_any_session");
  const pool = getNotificationPool();

  const targetRes = await pool.query<{ id: string; platformRole: string | null; email: string | null }>(
    `SELECT id, platform_role AS "platformRole", email FROM app_users WHERE id = $1 LIMIT 1`,
    [input.targetUserId],
  );
  const target = targetRes.rows[0];
  if (!target) {
    throw new TRPCError({ code: "NOT_FOUND", message: "الحساب المستهدف غير موجود." });
  }
  if (target.platformRole === "system_owner" && actor.platformRole !== "system_owner") {
    throw new TRPCError({ code: "FORBIDDEN", message: "لا يمكن إلغاء جلسات مالك النظام إلا من قِبل مالك النظام." });
  }

  await pool.query(`UPDATE app_users SET session_valid_after = now(), updated_at = now() WHERE id = $1`, [target.id]);

  await writeAuditLog({
    schoolId: null,
    actorOpenId: user.openId,
    actorUserId: actor.userId,
    action: "platform.sessions_revoked",
    targetType: "app_user",
    targetId: target.id,
    metadata: { reason: input.reason ?? "إجراء أمني من إدارة المنصة" },
  });

  return { ok: true as const };
}

export async function platformSetAccountStatus(
  user: LearningUser,
  input: { targetUserId: string; status: "active" | "suspended"; reason?: string },
) {
  const actor = await requireAnyPlatformRole(user);
  if (
    !hasPlatformCapability(actor.platformRole, "support_users") &&
    !hasPlatformCapability(actor.platformRole, "revoke_any_session")
  ) {
    throw new TRPCError({ code: "FORBIDDEN", message: "لا تملك صلاحية تغيير حالة الحسابات على مستوى المنصة." });
  }
  const pool = getNotificationPool();

  const targetRes = await pool.query<{ id: string; platformRole: string | null; accountStatus: string }>(
    `SELECT id, platform_role AS "platformRole", COALESCE(account_status, 'active') AS "accountStatus"
     FROM app_users WHERE id = $1 LIMIT 1`,
    [input.targetUserId],
  );
  const target = targetRes.rows[0];
  if (!target) {
    throw new TRPCError({ code: "NOT_FOUND", message: "الحساب غير موجود." });
  }
  if (target.platformRole === "system_owner") {
    throw new TRPCError({ code: "FORBIDDEN", message: "لا يمكن إيقاف حساب مالك النظام." });
  }
  if (target.id === actor.userId && input.status === "suspended") {
    throw new TRPCError({ code: "FORBIDDEN", message: "لا يمكنك إيقاف حسابك الشخصي." });
  }

  const isSuspended = input.status === "suspended";
  await pool.query(
    `UPDATE app_users
     SET account_status = $2::varchar,
         session_valid_after = CASE WHEN $3::boolean THEN now() ELSE session_valid_after END,
         updated_at = now()
     WHERE id = $1`,
    [target.id, input.status, isSuspended],
  );

  await writeAuditLog({
    schoolId: null,
    actorOpenId: user.openId,
    actorUserId: actor.userId,
    action: isSuspended ? "platform.user_suspended" : "platform.user_activated",
    targetType: "app_user",
    targetId: target.id,
    before: { accountStatus: target.accountStatus },
    after: { accountStatus: input.status },
    metadata: { reason: input.reason ?? null },
  });

  return { ok: true as const };
}

export async function listPlatformAuditLogs(user: LearningUser, input?: { schoolId?: string; limit?: number }) {
  await requirePlatformCapability(user, "security_audit");
  const pool = getNotificationPool();
  const params: unknown[] = [];
  let whereSql = "";
  if (input?.schoolId) {
    params.push(input.schoolId);
    whereSql = `WHERE al.school_id = $1`;
  }
  params.push(Math.min(Math.max(input?.limit ?? 50, 1), 150));

  const res = await pool.query<{
    id: string;
    schoolId: string | null;
    schoolName: string | null;
    actorName: string | null;
    actorOpenId: string | null;
    action: string;
    targetType: string | null;
    targetId: string | null;
    createdAt: Date;
  }>(
    `SELECT al.id,
            al.school_id AS "schoolId",
            s.name AS "schoolName",
            au.name AS "actorName",
            al.actor_open_id AS "actorOpenId",
            al.action,
            al.target_type AS "targetType",
            al.target_id AS "targetId",
            al.created_at AS "createdAt"
     FROM audit_logs al
     LEFT JOIN schools s ON s.id = al.school_id
     LEFT JOIN app_users au ON au.id = al.actor_user_id
     ${whereSql}
     ORDER BY al.created_at DESC
     LIMIT $${params.length}`,
    params,
  );

  return res.rows.map((r) => ({
    ...r,
    createdAt: r.createdAt.toISOString(),
  }));
}

/* ============================================================================
 * 6. نظام تفويض الصلاحيات المقيد (Bounded Permission Delegation)
 * ========================================================================== */

export async function getEffectiveSchoolPermissions(
  userId: string,
  schoolId: string,
): Promise<{
  matrix: RbacPermissionMatrix;
  scope: AccessScopeType;
  isSchoolAdmin: boolean;
}> {
  const pool = getNotificationPool();
  const [memRes, delRes] = await Promise.all([
    pool.query<{
      role: string;
      adminSubRole: string | null;
      accessScope: string | null;
      customPermissions: RbacPermissionMatrix | null;
    }>(
      `SELECT sm.role,
              sm.admin_sub_role AS "adminSubRole",
              sm.access_scope AS "accessScope",
              scr.permissions AS "customPermissions"
       FROM school_memberships sm
       LEFT JOIN school_custom_roles scr ON scr.id = sm.custom_role_id
       WHERE sm.user_id = $1 AND sm.school_id = $2 AND sm.active = true`,
      [userId, schoolId],
    ),
    pool.query<{ delegatedPermissions: RbacPermissionMatrix }>(
      `SELECT delegated_permissions AS "delegatedPermissions"
       FROM permission_delegations
       WHERE delegate_user_id = $1
         AND (school_id = $2 OR school_id IS NULL)
         AND active = true
         AND (expires_at IS NULL OR expires_at > now())`,
      [userId, schoolId],
    ),
  ]);

  const adminMem = memRes.rows.find((m) => m.role === "school_admin");
  const baseMatrix: RbacPermissionMatrix = adminMem
    ? adminMem.customPermissions && Object.keys(adminMem.customPermissions).length > 0
      ? adminMem.customPermissions
      : defaultMatrixForSchoolAdminRole(adminMem.adminSubRole ?? "principal")
    : {};

  const merged = mergeDelegatedPermissions(
    baseMatrix,
    delRes.rows.map((d) => d.delegatedPermissions ?? {}),
  );

  const scope = (adminMem?.accessScope as AccessScopeType | undefined) ?? "school";
  return {
    matrix: merged,
    scope,
    isSchoolAdmin: Boolean(adminMem),
  };
}

export async function checkSchoolModulePermission(
  userId: string,
  schoolId: string,
  module: RbacModule,
  action: RbacAction,
): Promise<boolean> {
  const eff = await getEffectiveSchoolPermissions(userId, schoolId);
  return hasRbacPermission(eff.matrix, module, action);
}

export async function listPermissionDelegations(user: LearningUser, input: { schoolId: string }) {
  const actorId = await ensureNotificationUser(user);
  const platformCtx = await getUserPlatformContext(user);
  const eff = await getEffectiveSchoolPermissions(actorId, input.schoolId);

  if (!eff.isSchoolAdmin && !platformCtx.platformRole) {
    throw new TRPCError({ code: "FORBIDDEN", message: "لا تملك صلاحية عرض تفويضات هذه المدرسة." });
  }

  const res = await getNotificationPool().query<{
    id: string;
    schoolId: string | null;
    delegatorUserId: string;
    delegatorName: string | null;
    delegateUserId: string;
    delegateName: string | null;
    delegateEmail: string | null;
    scopeType: AccessScopeType;
    scopeRef: string | null;
    delegatedPermissions: RbacPermissionMatrix;
    reason: string | null;
    expiresAt: Date | null;
    active: boolean;
    createdAt: Date;
    revokedAt: Date | null;
  }>(
    `SELECT pd.id,
            pd.school_id AS "schoolId",
            pd.delegator_user_id AS "delegatorUserId",
            u1.name AS "delegatorName",
            pd.delegate_user_id AS "delegateUserId",
            u2.name AS "delegateName",
            u2.email AS "delegateEmail",
            pd.scope_type AS "scopeType",
            pd.scope_ref AS "scopeRef",
            pd.delegated_permissions AS "delegatedPermissions",
            pd.reason,
            pd.expires_at AS "expiresAt",
            pd.active,
            pd.created_at AS "createdAt",
            pd.revoked_at AS "revokedAt"
     FROM permission_delegations pd
     JOIN app_users u1 ON u1.id = pd.delegator_user_id
     JOIN app_users u2 ON u2.id = pd.delegate_user_id
     WHERE pd.school_id = $1
     ORDER BY pd.active DESC, pd.created_at DESC
     LIMIT 60`,
    [input.schoolId],
  );

  return res.rows.map((r) => ({
    ...r,
    expiresAt: r.expiresAt ? r.expiresAt.toISOString() : null,
    createdAt: r.createdAt.toISOString(),
    revokedAt: r.revokedAt ? r.revokedAt.toISOString() : null,
  }));
}

export async function grantPermissionDelegation(
  user: LearningUser,
  input: {
    schoolId: string;
    delegateUserId: string;
    scopeType: AccessScopeType;
    scopeRef?: string;
    delegatedPermissions: RbacPermissionMatrix;
    reason?: string;
    expiresInDays?: number;
  },
) {
  const actorId = await ensureNotificationUser(user);
  if (actorId === input.delegateUserId) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "لا يمكن للمستخدم تفويض الصلاحيات لنفسه." });
  }
  const pool = getNotificationPool();

  // التأكد من عزل المدارس (Multi-Tenant): يجب أن يكون المفوَّض إليه عضواً نشطاً في نفس المدرسة!
  const targetMembership = await pool.query<{ id: string }>(
    `SELECT id FROM school_memberships WHERE school_id = $1 AND user_id = $2 AND active = true LIMIT 1`,
    [input.schoolId, input.delegateUserId],
  );
  if (!targetMembership.rows[0]) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "لا يمكن تفويض صلاحيات لمستخدم خارج نطاق هذه المدرسة.",
    });
  }

  const eff = await getEffectiveSchoolPermissions(actorId, input.schoolId);
  if (!eff.isSchoolAdmin) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "يجب أن تكون ضمن إدارة المدرسة لتفويض صلاحيات داخلها.",
    });
  }

  const validation = validateDelegationWithinScope({
    delegatorScope: eff.scope,
    requestedScope: input.scopeType,
    delegatorMatrix: eff.matrix,
    requestedMatrix: input.delegatedPermissions,
  });
  if (!validation.ok) {
    throw new TRPCError({ code: "FORBIDDEN", message: validation.reason });
  }

  const expiresAt =
    input.expiresInDays && input.expiresInDays > 0
      ? new Date(Date.now() + input.expiresInDays * 24 * 60 * 60 * 1000)
      : null;

  const inserted = await pool.query<{ id: string }>(
    `INSERT INTO permission_delegations
       (school_id, delegator_user_id, delegate_user_id, scope_type, scope_ref, delegated_permissions, reason, expires_at, active)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, true)
     RETURNING id`,
    [
      input.schoolId,
      actorId,
      input.delegateUserId,
      input.scopeType,
      input.scopeRef?.trim() || null,
      JSON.stringify(input.delegatedPermissions),
      input.reason?.trim() || null,
      expiresAt,
    ],
  );

  await writeAuditLog({
    schoolId: input.schoolId,
    actorOpenId: user.openId,
    actorUserId: actorId,
    action: "rbac.permission_delegated",
    targetType: "permission_delegation",
    targetId: inserted.rows[0].id,
    after: {
      delegateUserId: input.delegateUserId,
      scopeType: input.scopeType,
      delegatedPermissions: input.delegatedPermissions,
      expiresAt: expiresAt?.toISOString() ?? null,
    },
  });

  return { id: inserted.rows[0].id };
}

export async function revokePermissionDelegation(user: LearningUser, input: { delegationId: string }) {
  const actorId = await ensureNotificationUser(user);
  const platformCtx = await getUserPlatformContext(user);
  const pool = getNotificationPool();

  const existing = await pool.query<{
    id: string;
    schoolId: string | null;
    delegatorUserId: string;
    active: boolean;
  }>(
    `SELECT id, school_id AS "schoolId", delegator_user_id AS "delegatorUserId", active
     FROM permission_delegations WHERE id = $1 LIMIT 1`,
    [input.delegationId],
  );
  const row = existing.rows[0];
  if (!row) {
    throw new TRPCError({ code: "NOT_FOUND", message: "سجل التفويض غير موجود." });
  }

  let authorized =
    row.delegatorUserId === actorId ||
    hasPlatformCapability(platformCtx.platformRole, "security_audit");

  if (!authorized && row.schoolId) {
    const eff = await getEffectiveSchoolPermissions(actorId, row.schoolId);
    authorized = eff.isSchoolAdmin && hasRbacPermission(eff.matrix, "user_management", "manage");
  }

  if (!authorized) {
    throw new TRPCError({ code: "FORBIDDEN", message: "لا تملك صلاحية إلغاء هذا التفويض." });
  }

  await pool.query(
    `UPDATE permission_delegations SET active = false, revoked_at = now(), revoked_by = $2 WHERE id = $1`,
    [row.id, actorId],
  );

  await writeAuditLog({
    schoolId: row.schoolId,
    actorOpenId: user.openId,
    actorUserId: actorId,
    action: "rbac.permission_delegation_revoked",
    targetType: "permission_delegation",
    targetId: row.id,
  });

  return { ok: true as const };
}

/* ============================================================================
 * 7. المصادقة متعددة العوامل TOTP MFA (للحسابات الحساسة وجميع الحسابات)
 * ========================================================================== */

export async function getMfaStatus(user: LearningUser) {
  const userId = await ensureNotificationUser(user);
  const pool = getNotificationPool();

  const [userRes, adminRes, policyRes] = await Promise.all([
    pool.query<{
      platformRole: string | null;
      mfaEnabled: boolean;
      mfaEnrolledAt: Date | null;
      recoveryCount: number;
    }>(
      `SELECT platform_role AS "platformRole",
              COALESCE(mfa_enabled, false) AS "mfaEnabled",
              mfa_enrolled_at AS "mfaEnrolledAt",
              COALESCE(jsonb_array_length(mfa_recovery_hashes), 0)::int AS "recoveryCount"
       FROM app_users WHERE id = $1 LIMIT 1`,
      [userId],
    ),
    pool.query<{ adminSubRole: string | null }>(
      `SELECT admin_sub_role AS "adminSubRole"
       FROM school_memberships
       WHERE user_id = $1 AND role = 'school_admin' AND active = true
       LIMIT 1`,
      [userId],
    ),
    pool.query<{ value: { requireMfaForSensitiveRoles?: boolean } }>(
      `SELECT value FROM platform_settings WHERE key = 'security_policy' LIMIT 1`,
    ),
  ]);

  const u = userRes.rows[0];
  const platformRole = isPlatformRole(u?.platformRole) ? u.platformRole : null;
  const sensitive = isSensitiveAccount({
    platformRole,
    adminSubRole: adminRes.rows[0]?.adminSubRole ?? null,
  });

  return {
    mfaEnabled: Boolean(u?.mfaEnabled),
    mfaEnrolledAt: u?.mfaEnrolledAt ? u.mfaEnrolledAt.toISOString() : null,
    recoveryCodesRemaining: u?.recoveryCount ?? 0,
    isSensitiveRole: sensitive,
    policyRequiresMfa: Boolean(policyRes.rows[0]?.value?.requireMfaForSensitiveRoles) && sensitive,
  };
}

export async function beginMfaEnrollment(user: LearningUser) {
  const userId = await ensureNotificationUser(user);
  const pool = getNotificationPool();
  const existing = await pool.query<{ mfaEnabled: boolean }>(
    `SELECT COALESCE(mfa_enabled, false) AS "mfaEnabled" FROM app_users WHERE id = $1 LIMIT 1`,
    [userId],
  );
  if (existing.rows[0]?.mfaEnabled) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "المصادقة الثنائية مفعّلة بالفعل. يرجى تعطيلها أولاً برمز تحقق حالي قبل إعادة التفعيل.",
    });
  }
  const secret = generateTotpSecret();
  const encryptedSecret = encryptMfaSecret(secret);
  const accountLabel = user.email || user.openId;

  await pool.query(
    `UPDATE app_users
     SET mfa_secret = $2,
         updated_at = now()
     WHERE id = $1`,
    [userId, encryptedSecret],
  );

  return {
    secret,
    otpAuthUri: buildOtpAuthUri({ secret, accountName: accountLabel, issuer: "MasariEdu" }),
  };
}

export async function confirmMfaEnrollment(user: LearningUser, input: { code: string }) {
  const userId = await ensureNotificationUser(user);
  const pool = getNotificationPool();

  const res = await pool.query<{ mfaSecret: string | null }>(
    `SELECT mfa_secret AS "mfaSecret" FROM app_users WHERE id = $1 LIMIT 1`,
    [userId],
  );
  const storedSecret = res.rows[0]?.mfaSecret;
  if (!storedSecret) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "يرجى بدء إعداد المصادقة الثنائية أولاً لتوليد المفتاح السري." });
  }
  const secret = decryptMfaSecret(storedSecret);
  if (!verifyTotpCode(secret, input.code)) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "رمز التحقق غير صحيح أو منتهي الصلاحية. حاول برمز حديث من التطبيق." });
  }

  const recoveryCodes = generateRecoveryCodes(6);
  const hashed = recoveryCodes.map(hashRecoveryCode);

  await pool.query(
    `UPDATE app_users
     SET mfa_enabled = true,
         mfa_enrolled_at = now(),
         mfa_recovery_hashes = $2::jsonb,
         updated_at = now()
     WHERE id = $1`,
    [userId, JSON.stringify(hashed)],
  );

  await writeAuditLog({
    schoolId: null,
    actorOpenId: user.openId,
    actorUserId: userId,
    action: "security.mfa_enabled",
    targetType: "app_user",
    targetId: userId,
  });

  return {
    enabled: true as const,
    recoveryCodes,
  };
}

export async function disableMfa(user: LearningUser, input: { code: string }) {
  const userId = await ensureNotificationUser(user);
  const pool = getNotificationPool();

  const res = await pool.query<{
    mfaEnabled: boolean;
    mfaSecret: string | null;
    mfaRecoveryHashes: string[] | null;
  }>(
    `SELECT COALESCE(mfa_enabled, false) AS "mfaEnabled",
            mfa_secret AS "mfaSecret",
            mfa_recovery_hashes AS "mfaRecoveryHashes"
     FROM app_users WHERE id = $1 LIMIT 1`,
    [userId],
  );
  const row = res.rows[0];
  if (!row?.mfaEnabled || !row.mfaSecret) {
    return { disabled: true as const };
  }

  const totpOk = verifyTotpCode(decryptMfaSecret(row.mfaSecret), input.code);
  const rc = totpOk
    ? { matched: true, remainingHashes: row.mfaRecoveryHashes ?? [] }
    : consumeRecoveryCode(input.code, Array.isArray(row.mfaRecoveryHashes) ? row.mfaRecoveryHashes : []);

  if (!totpOk && !rc.matched) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "رمز التحقق أو رمز الاستعادة غير صحيح." });
  }

  await pool.query(
    `UPDATE app_users
     SET mfa_enabled = false,
         mfa_secret = NULL,
         mfa_recovery_hashes = '[]'::jsonb,
         mfa_enrolled_at = NULL,
         updated_at = now()
     WHERE id = $1`,
    [userId],
  );

  await writeAuditLog({
    schoolId: null,
    actorOpenId: user.openId,
    actorUserId: userId,
    action: "security.mfa_disabled",
    targetType: "app_user",
    targetId: userId,
  });

  return { disabled: true as const };
}

/**
 * يتحقق من رمز MFA أثناء تسجيل الدخول (يُستخدم داخل server/_core/local-auth.ts).
 */
export async function verifyUserLoginMfa(
  userId: string,
  mfaCode?: string,
): Promise<{
  status: "not_enabled" | "verified" | "required" | "invalid" | "locked";
  retryAfterSec?: number;
  replayed?: boolean;
}> {
  const pool = getNotificationPool();
  const res = await pool.query<{
    mfaEnabled: boolean;
    mfaSecret: string | null;
    mfaRecoveryHashes: string[] | null;
  }>(
    `SELECT COALESCE(mfa_enabled, false) AS "mfaEnabled",
            mfa_secret AS "mfaSecret",
            mfa_recovery_hashes AS "mfaRecoveryHashes"
     FROM app_users WHERE id = $1 LIMIT 1`,
    [userId],
  );
  const row = res.rows[0];
  if (!row || !row.mfaEnabled || !row.mfaSecret) {
    return { status: "not_enabled" };
  }
  const lockout = checkMfaLockout(userId);
  if (lockout.locked) {
    return { status: "locked", retryAfterSec: lockout.retryAfterSec };
  }
  if (!mfaCode || !mfaCode.trim()) {
    return { status: "required" };
  }
  const totpResult = verifyTotpCodeWithReplayGuard(userId, decryptMfaSecret(row.mfaSecret), mfaCode);
  if (totpResult.ok) {
    clearMfaFailures(userId);
    return { status: "verified" };
  }
  const hashes = Array.isArray(row.mfaRecoveryHashes) ? row.mfaRecoveryHashes : [];
  const rc = consumeRecoveryCode(mfaCode, hashes);
  if (rc.matched) {
    clearMfaFailures(userId);
    await pool.query(
      `UPDATE app_users SET mfa_recovery_hashes = $2::jsonb, updated_at = now() WHERE id = $1`,
      [userId, JSON.stringify(rc.remainingHashes)],
    );
    return { status: "verified" };
  }
  const failure = recordMfaFailure(userId);
  if (failure.locked) {
    return { status: "locked", retryAfterSec: failure.retryAfterSec };
  }
  return { status: "invalid", replayed: totpResult.reason === "replayed" };
}

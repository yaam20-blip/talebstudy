import { randomBytes } from "node:crypto";
import { TRPCError } from "@trpc/server";
import { hasAdminCapability, type AdminSubRole } from "../shared/admin-dashboard";
import {
  buildUsersExportCsv,
  hasRbacPermission,
  parseAndValidateBulkUsersCsv,
  USER_CREATION_KINDS,
  type AccountStatus,
  type RbacAction,
  type RbacPermissionMatrix,
  type UserCreationKind,
} from "../shared/user-management";
import { hashPassword, normalizeEmail } from "./_core/password";
import { writeAuditLog } from "./audit-db";
import type { LearningUser } from "./learning-shared";
import { ensureNotificationUser, getNotificationPool } from "./notifications-db";
import { checkSchoolModulePermission } from "./platform-governance-db";
import { assertSchoolActive, assertStudentQuotaAvailable } from "./tenant-guards";

/**
 * يضمن أن كل مستخدم مستهدف عضو في المدرسة المحددة وأنه ليس من قيادة المنصة،
 * لمنع تعديل أو استعادة كلمة مرور أو إيقاف حسابات خارج نطاق المدرسة (IDOR).
 */
async function assertTargetsBelongToSchool(schoolId: string, targetUserIds: string[]) {
  const ids = Array.from(new Set(targetUserIds));
  if (ids.length === 0) return;
  const res = await getNotificationPool().query<{ id: string; platformRole: string | null; inSchool: boolean }>(
    `SELECT au.id,
            au.platform_role AS "platformRole",
            EXISTS (
              SELECT 1 FROM school_memberships sm
              WHERE sm.school_id = $1 AND sm.user_id = au.id
            ) AS "inSchool"
     FROM app_users au
     WHERE au.id = ANY($2::uuid[])`,
    [schoolId, ids],
  );
  if (res.rows.length !== ids.length || res.rows.some((r) => !r.inSchool)) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "لا يمكن إدارة حساب لا ينتمي إلى هذه المدرسة.",
    });
  }
  if (res.rows.some((r) => r.platformRole)) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "لا تملك إدارة المدرسة صلاحية تعديل حسابات قيادة المنصة.",
    });
  }
}

function generateInitialPassword(): string {
  const bytes = randomBytes(5).toString("hex");
  return `Msr@${bytes.slice(0, 6)}!`;
}

async function requireUserManager(
  user: LearningUser,
  schoolId: string,
  action: RbacAction,
): Promise<{ actorId: string; subRole: AdminSubRole; isPrimaryPrincipal: boolean }> {
  const actorId = await ensureNotificationUser(user);
  const res = await getNotificationPool().query<{
    adminSubRole: string;
    customPermissions: RbacPermissionMatrix | null;
    isPrimaryPrincipal: boolean;
  }>(
    `SELECT COALESCE(sm.admin_sub_role, 'principal') AS "adminSubRole",
            scr.permissions AS "customPermissions",
            COALESCE(au.is_primary_principal, false) AS "isPrimaryPrincipal"
     FROM school_memberships sm
     JOIN app_users au ON au.id = sm.user_id
     LEFT JOIN school_custom_roles scr ON scr.id = sm.custom_role_id
     WHERE sm.user_id = $1 AND sm.school_id = $2 AND sm.role = 'school_admin' AND sm.active = true
     LIMIT 1`,
    [actorId, schoolId],
  );
  const row = res.rows[0];
  if (!row) {
    // السماح بالتحقق من الصلاحيات المفوضة مؤقتاً ضمن نفس المدرسة فقط (Bounded Delegation)
    const delegatedAllowed = await checkSchoolModulePermission(actorId, schoolId, "user_management", action);
    if (delegatedAllowed) {
      return { actorId, subRole: "student_affairs", isPrimaryPrincipal: false };
    }
    throw new TRPCError({ code: "FORBIDDEN", message: "لا تملك صلاحية إدارة المستخدمين في هذه المدرسة." });
  }
  const subRole = (row.adminSubRole || "principal") as AdminSubRole;
  // إذا كان للمشرف دور مخصص، نفحص مصفوفة الصلاحيات المخصصة؛ وإلا نعود لصلاحيات الدور الإداري الفرعي أو الصلاحيات المفوّضة.
  if (row.customPermissions && Object.keys(row.customPermissions).length > 0) {
    if (!hasRbacPermission(row.customPermissions, "user_management", action)) {
      const delegatedAllowed = await checkSchoolModulePermission(actorId, schoolId, "user_management", action);
      if (!delegatedAllowed) {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "دورك المخصص لا يمنحك صلاحية تنفيذ هذه العملية في إدارة المستخدمين.",
        });
      }
    }
  } else {
    const allowedBySubRole =
      subRole === "principal" ||
      subRole === "vice_principal" ||
      (subRole as string) === "school_sys_admin" ||
      (subRole === "student_affairs" && (action === "view" || action === "create" || action === "edit")) ||
      (action === "view" && hasAdminCapability(subRole, "view_command_center"));
    if (!allowedBySubRole) {
      const delegatedAllowed = await checkSchoolModulePermission(actorId, schoolId, "user_management", action);
      if (!delegatedAllowed) {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "صلاحيتك الإدارية الفرعية لا تشمل تعديل أو إدارة المستخدمين.",
        });
      }
    }
  }
  return { actorId, subRole, isPrimaryPrincipal: row.isPrimaryPrincipal };
}

async function assertNotLastActiveAdmin(schoolId: string, targetUserId: string) {
  const res = await getNotificationPool().query<{ cnt: number }>(
    `SELECT count(DISTINCT user_id)::int AS cnt
     FROM school_memberships sm
     JOIN app_users au ON au.id = sm.user_id
     WHERE sm.school_id = $1
       AND sm.role = 'school_admin'
       AND sm.active = true
       AND COALESCE(au.account_status, 'active') = 'active'
       AND sm.user_id <> $2`,
    [schoolId, targetUserId],
  );
  if ((res.rows[0]?.cnt ?? 0) === 0) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "لا يمكن إيقاف أو سحب صلاحية آخر مدير نشط في المدرسة حمايةً لاستمرارية النظام.",
    });
  }
}

/* ============================================================================
 * 1. إحصائيات المستخدمين + القائمة الموحدة (بحث + تصفية + ترتيب + صفحات)
 * ========================================================================== */

export async function getUserManagementStats(user: LearningUser, input: { schoolId: string }) {
  await requireUserManager(user, input.schoolId, "view");
  const res = await getNotificationPool().query<{
    totalUsers: number;
    studentsCount: number;
    teachersCount: number;
    parentsCount: number;
    adminsCount: number;
    activeCount: number;
    suspendedCount: number;
    pendingCount: number;
  }>(
    `WITH school_users AS (
       SELECT au.id,
              COALESCE(au.account_status, CASE WHEN bool_or(sm.active) THEN 'active' ELSE 'suspended' END) AS acc_status,
              ARRAY_AGG(DISTINCT sm.role::text) AS roles
       FROM school_memberships sm
       JOIN app_users au ON au.id = sm.user_id
       WHERE sm.school_id = $1
       GROUP BY au.id, au.account_status
     )
     SELECT count(*)::int AS "totalUsers",
            count(*) FILTER (WHERE 'student' = ANY(roles))::int AS "studentsCount",
            count(*) FILTER (WHERE 'teacher' = ANY(roles))::int AS "teachersCount",
            count(*) FILTER (WHERE 'parent' = ANY(roles))::int AS "parentsCount",
            count(*) FILTER (WHERE 'school_admin' = ANY(roles))::int AS "adminsCount",
            count(*) FILTER (WHERE acc_status = 'active')::int AS "activeCount",
            count(*) FILTER (WHERE acc_status = 'suspended')::int AS "suspendedCount",
            count(*) FILTER (WHERE acc_status = 'pending_activation')::int AS "pendingCount"
     FROM school_users`,
    [input.schoolId],
  );
  return (
    res.rows[0] ?? {
      totalUsers: 0,
      studentsCount: 0,
      teachersCount: 0,
      parentsCount: 0,
      adminsCount: 0,
      activeCount: 0,
      suspendedCount: 0,
      pendingCount: 0,
    }
  );
}

export async function listSchoolUsersDirectory(
  user: LearningUser,
  input: {
    schoolId: string;
    search?: string;
    role?: "student" | "teacher" | "parent" | "school_admin";
    status?: AccountStatus;
    classId?: string;
    sortBy?: "name" | "createdAt" | "lastSignedIn";
    sortDir?: "asc" | "desc";
    limit?: number;
    offset?: number;
  },
) {
  await requireUserManager(user, input.schoolId, "view");
  const pool = getNotificationPool();
  const limit = Math.min(Math.max(input.limit ?? 25, 1), 200);
  const offset = Math.max(input.offset ?? 0, 0);
  const searchPattern = input.search?.trim() ? `%${input.search.trim().toLowerCase()}%` : null;

  const orderCol =
    input.sortBy === "createdAt"
      ? "u.created_at"
      : input.sortBy === "lastSignedIn"
        ? "u.last_signed_in"
        : "u.display_name";
  const orderDir = input.sortDir === "desc" ? "DESC NULLS LAST" : "ASC NULLS LAST";

  const baseCte = `
    WITH base_users AS (
      SELECT au.id AS "userId",
             au.open_id AS "openId",
             COALESCE(au.name, au.open_id) AS display_name,
             au.email,
             au.avatar_url AS "avatarUrl",
             au.phone,
             au.identity_number AS "identityNumber",
             au.specialization,
             COALESCE(au.account_status, CASE WHEN bool_or(sm.active) THEN 'active' ELSE 'suspended' END) AS "accountStatus",
             COALESCE(au.must_change_password, false) AS "mustChangePassword",
             COALESCE(au.is_primary_principal, false) AS "isPrimaryPrincipal",
             au.created_at,
             au.last_signed_in,
             ARRAY_AGG(DISTINCT sm.role::text) AS roles,
             MAX(CASE WHEN sm.role = 'school_admin' THEN COALESCE(sm.admin_sub_role, 'principal') END) AS "adminSubRole",
             MAX(sm.custom_role_id::text) AS "customRoleId",
             MAX(scr.name) AS "customRoleName",
             COALESCE(
               (SELECT ARRAY_AGG(DISTINCT c.name) FROM class_members cm JOIN classes c ON c.id = cm.class_id AND c.school_id = $1 WHERE cm.student_id = au.id),
               '{}'
             ) AS "classNames",
             COALESCE(
               (SELECT ARRAY_AGG(DISTINCT cm.class_id::text) FROM class_members cm JOIN classes c ON c.id = cm.class_id AND c.school_id = $1 WHERE cm.student_id = au.id),
               '{}'
             ) AS "classIds"
      FROM school_memberships sm
      JOIN app_users au ON au.id = sm.user_id
      LEFT JOIN school_custom_roles scr ON scr.id = sm.custom_role_id
      WHERE sm.school_id = $1
      GROUP BY au.id
    )
  `;

  const whereClause = `
    WHERE ($2::text IS NULL OR
           LOWER(u.display_name) LIKE $2 OR
           LOWER(u."openId") LIKE $2 OR
           LOWER(COALESCE(u.email, '')) LIKE $2 OR
           LOWER(COALESCE(u."identityNumber", '')) LIKE $2 OR
           LOWER(COALESCE(u.phone, '')) LIKE $2)
      AND ($3::text IS NULL OR $3 = ANY(u.roles))
      AND ($4::text IS NULL OR u."accountStatus" = $4)
      AND ($5::text IS NULL OR $5 = ANY(u."classIds"))
  `;

  const [countRes, rowsRes] = await Promise.all([
    pool.query<{ total: number }>(
      `${baseCte} SELECT count(*)::int AS total FROM base_users u ${whereClause}`,
      [input.schoolId, searchPattern, input.role ?? null, input.status ?? null, input.classId ?? null],
    ),
    pool.query(
      `${baseCte}
       SELECT u."userId", u."openId", u.display_name AS name, u.email, u."avatarUrl",
              u.phone, u."identityNumber", u.specialization, u."accountStatus",
              u."mustChangePassword", u."isPrimaryPrincipal",
              u.created_at AS "createdAt", u.last_signed_in AS "lastSignedIn",
              u.roles, u."adminSubRole", u."customRoleId", u."customRoleName",
              u."classNames", u."classIds"
       FROM base_users u
       ${whereClause}
       ORDER BY ${orderCol} ${orderDir}
       LIMIT $6 OFFSET $7`,
      [
        input.schoolId,
        searchPattern,
        input.role ?? null,
        input.status ?? null,
        input.classId ?? null,
        limit,
        offset,
      ],
    ),
  ]);

  return {
    total: countRes.rows[0]?.total ?? 0,
    items: rowsRes.rows.map((r) => ({
      ...r,
      createdAt: r.createdAt ? new Date(r.createdAt).toISOString() : null,
      lastSignedIn: r.lastSignedIn ? new Date(r.lastSignedIn).toISOString() : null,
    })),
  };
}

/* ============================================================================
 * 2. الملف الشخصي المتكامل للمستخدم (البيانات + العلاقات + الأنشطة + السجل)
 * ========================================================================== */

export async function getManagedUserProfile(
  user: LearningUser,
  input: { schoolId: string; userId: string },
) {
  await requireUserManager(user, input.schoolId, "view");
  const pool = getNotificationPool();

  const [userRes, membershipsRes, classesRes, teachingRes, parentsRes, childrenRes, activityRes] =
    await Promise.all([
      pool.query(
        `SELECT id AS "userId", open_id AS "openId", COALESCE(name, open_id) AS name, email,
                avatar_url AS "avatarUrl", phone, identity_number AS "identityNumber",
                specialization, COALESCE(account_status, 'active') AS "accountStatus",
                COALESCE(must_change_password, false) AS "mustChangePassword",
                COALESCE(is_primary_principal, false) AS "isPrimaryPrincipal",
                created_at AS "createdAt", last_signed_in AS "lastSignedIn"
         FROM app_users WHERE id = $1 LIMIT 1`,
        [input.userId],
      ),
      pool.query(
        `SELECT sm.id AS "membershipId", sm.role, sm.active,
                COALESCE(sm.admin_sub_role, 'principal') AS "adminSubRole",
                sm.custom_role_id AS "customRoleId", scr.name AS "customRoleName",
                scr.permissions AS "customPermissions"
         FROM school_memberships sm
         LEFT JOIN school_custom_roles scr ON scr.id = sm.custom_role_id
         WHERE sm.school_id = $1 AND sm.user_id = $2`,
        [input.schoolId, input.userId],
      ),
      pool.query(
        `SELECT c.id AS "classId", c.name AS "className", c.section
         FROM class_members cm JOIN classes c ON c.id = cm.class_id
         WHERE c.school_id = $1 AND cm.student_id = $2`,
        [input.schoolId, input.userId],
      ),
      pool.query(
        `SELECT ta.id, c.id AS "classId", c.name AS "className", c.section,
                s.id AS "subjectId", s.name AS "subjectName"
         FROM teaching_assignments ta
         JOIN classes c ON c.id = ta.class_id AND c.school_id = $1
         JOIN subjects s ON s.id = ta.subject_id
         WHERE ta.teacher_id = $2 AND ta.active = true`,
        [input.schoolId, input.userId],
      ),
      pool.query(
        `SELECT p.id AS "parentId", COALESCE(p.name, p.open_id) AS "parentName",
                p.email, p.phone, psl.relationship, psl.is_primary AS "isPrimary"
         FROM parent_student_links psl JOIN app_users p ON p.id = psl.parent_id
         WHERE psl.student_id = $1`,
        [input.userId],
      ),
      pool.query(
        `SELECT s.id AS "studentId", COALESCE(s.name, s.open_id) AS "studentName",
                psl.relationship, c.name AS "className", c.section
         FROM parent_student_links psl
         JOIN app_users s ON s.id = psl.student_id
         LEFT JOIN class_members cm ON cm.student_id = s.id
         LEFT JOIN classes c ON c.id = cm.class_id AND c.school_id = $1
         WHERE psl.parent_id = $2`,
        [input.schoolId, input.userId],
      ),
      pool.query(
        `SELECT id, actor_open_id AS "actorOpenId", action, target_type AS "targetType",
                target_id AS "targetId", created_at AS "createdAt"
         FROM audit_logs
         WHERE school_id = $1 AND (target_id = $2 OR actor_user_id = $3::uuid)
         ORDER BY created_at DESC LIMIT 25`,
        [input.schoolId, input.userId, input.userId],
      ),
    ]);

  const u = userRes.rows[0];
  if (!u || !membershipsRes.rows.length) {
    throw new TRPCError({ code: "NOT_FOUND", message: "المستخدم غير موجود ضمن هذه المدرسة." });
  }

  return {
    user: {
      ...u,
      createdAt: u.createdAt ? new Date(u.createdAt).toISOString() : null,
      lastSignedIn: u.lastSignedIn ? new Date(u.lastSignedIn).toISOString() : null,
    },
    memberships: membershipsRes.rows,
    classes: classesRes.rows,
    teachingAssignments: teachingRes.rows,
    linkedParents: parentsRes.rows,
    linkedChildren: childrenRes.rows,
    activityLog: activityRes.rows.map((a) => ({
      ...a,
      createdAt: new Date(a.createdAt).toISOString(),
    })),
  };
}

/* ============================================================================
 * 3. إنشاء مستخدم موحّد (يدعم تعدد الأدوار + ربط الصف/المادة/ولي الأمر)
 * ========================================================================== */

export async function createManagedUser(
  user: LearningUser,
  input: {
    schoolId: string;
    kind: UserCreationKind;
    extraRoles?: ("student" | "teacher" | "parent" | "school_admin")[];
    name: string;
    email: string;
    openId?: string | null;
    identityNumber?: string | null;
    phone?: string | null;
    specialization?: string | null;
    initialPassword?: string | null;
    mustChangePassword?: boolean;
    accountStatus?: AccountStatus;
    customRoleId?: string | null;
    classId?: string | null;
    subjectId?: string | null;
    parentUserId?: string | null;
    relationship?: string | null;
  },
) {
  const { actorId } = await requireUserManager(user, input.schoolId, "create");
  const kindMeta = USER_CREATION_KINDS.find((k) => k.id === input.kind) ?? USER_CREATION_KINDS[0];
  const allRoles = Array.from(new Set([kindMeta.schoolRole, ...(input.extraRoles ?? [])]));
  if (allRoles.includes("student")) {
    await assertStudentQuotaAvailable(input.schoolId, 1);
  } else {
    await assertSchoolActive(input.schoolId);
  }
  const email = normalizeEmail(input.email);
  const openId =
    input.openId?.trim() ||
    `${kindMeta.id}.${Date.now().toString(36)}.${randomBytes(2).toString("hex")}`;
  const rawPassword = input.initialPassword?.trim() || generateInitialPassword();
  if (rawPassword.length < 8) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "كلمة المرور يجب أن لا تقل عن 8 أحرف." });
  }
  const passwordHash = await hashPassword(rawPassword);
  const accountStatus: AccountStatus = input.accountStatus ?? "active";

  const pool = getNotificationPool();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    // فحص عدم تكرار البريد الإلكتروني أو اسم المستخدم أو الرقم التعريفي
    const dupCheck = await client.query<{ id: string; email: string | null; openId: string; identityNumber: string | null }>(
      `SELECT id, email, open_id AS "openId", identity_number AS "identityNumber"
       FROM app_users
       WHERE LOWER(email) = $1 OR LOWER(open_id) = LOWER($2)
          OR ($3::text IS NOT NULL AND $3 <> '' AND identity_number = $3)
       LIMIT 1`,
      [email, openId, input.identityNumber?.trim() || null],
    );
    if (dupCheck.rows[0]) {
      const d = dupCheck.rows[0];
      if (d.email?.toLowerCase() === email) {
        throw new TRPCError({ code: "CONFLICT", message: "البريد الإلكتروني مستخدم مسبقاً لحساب آخر." });
      }
      if (d.openId.toLowerCase() === openId.toLowerCase()) {
        throw new TRPCError({ code: "CONFLICT", message: "اسم المستخدم (openId) مستخدم مسبقاً." });
      }
      throw new TRPCError({ code: "CONFLICT", message: "الرقم التعريفي مستخدم مسبقاً لحساب آخر." });
    }

    const insertedUser = await client.query<{ id: string }>(
      `INSERT INTO app_users (
         open_id, name, email, password_hash, login_method,
         phone, identity_number, specialization, account_status, must_change_password
       )
       VALUES ($1, $2, $3, $4, 'password', $5, $6, $7, $8, $9)
       RETURNING id`,
      [
        openId,
        input.name.trim(),
        email,
        passwordHash,
        input.phone?.trim() || null,
        input.identityNumber?.trim() || null,
        input.specialization?.trim() || null,
        accountStatus,
        input.mustChangePassword ?? true,
      ],
    );
    const newUserId = insertedUser.rows[0].id;

    for (const r of allRoles) {
      await client.query(
        `INSERT INTO school_memberships (
           school_id, user_id, role, active, admin_sub_role, staff_sub_role, access_scope, custom_role_id, membership_status
         )
         VALUES ($1, $2, $3::app_role, $4, $5, $6, $7, $8, $9)
         ON CONFLICT (school_id, user_id, role) DO UPDATE SET
           active = EXCLUDED.active,
           admin_sub_role = EXCLUDED.admin_sub_role,
           staff_sub_role = EXCLUDED.staff_sub_role,
           access_scope = EXCLUDED.access_scope,
           custom_role_id = EXCLUDED.custom_role_id,
           membership_status = EXCLUDED.membership_status`,
        [
          input.schoolId,
          newUserId,
          r,
          accountStatus === "active",
          r === "school_admin" ? kindMeta.adminSubRole ?? "principal" : "principal",
          r === "teacher" ? kindMeta.staffSubRole ?? "teacher" : null,
          kindMeta.defaultScope ?? "school",
          input.customRoleId ?? null,
          accountStatus,
        ],
      );
    }

    // ربط الطالب بالصف والشعبة
    if (allRoles.includes("student") && input.classId) {
      await client.query(
        `INSERT INTO class_members (class_id, student_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
        [input.classId, newUserId],
      );
    }

    // ربط الطالب بولي الأمر (إن حُدد)
    if (allRoles.includes("student") && input.parentUserId) {
      await client.query(
        `INSERT INTO parent_student_links (parent_id, student_id, relationship, is_primary)
         VALUES ($1, $2, $3, false) ON CONFLICT DO NOTHING`,
        [input.parentUserId, newUserId, input.relationship?.trim() || "ولي أمر"],
      );
    }

    // ربط المعلم بالصف والمادة (إن حُددا)
    if (allRoles.includes("teacher") && input.classId && input.subjectId) {
      await client.query(
        `INSERT INTO teaching_assignments (teacher_id, class_id, subject_id, active)
         VALUES ($1, $2, $3, true) ON CONFLICT (teacher_id, class_id, subject_id) DO UPDATE SET active = true`,
        [newUserId, input.classId, input.subjectId],
      );
    }

    // لا نسجل كلمة المرور أبداً في سجل النشاطات!
    await writeAuditLog(
      {
        schoolId: input.schoolId,
        actorOpenId: user.openId,
        actorUserId: actorId,
        action: "user.create",
        targetType: "user",
        targetId: newUserId,
        after: {
          name: input.name.trim(),
          email,
          openId,
          roles: allRoles,
          accountStatus,
          classId: input.classId ?? null,
        },
      },
      client,
    );

    await client.query("COMMIT");
    return {
      userId: newUserId,
      openId,
      email,
      roles: allRoles,
      initialPassword: rawPassword,
    };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

/* ============================================================================
 * 4. تعديل المستخدم + الأدوار المتعددة + حالة الحساب + كلمة المرور + الجلسات
 * ========================================================================== */

export async function updateManagedUser(
  user: LearningUser,
  input: {
    schoolId: string;
    userId: string;
    name?: string;
    email?: string;
    phone?: string | null;
    identityNumber?: string | null;
    specialization?: string | null;
    roles?: ("student" | "teacher" | "parent" | "school_admin")[];
    adminSubRole?: AdminSubRole;
    customRoleId?: string | null;
    mustChangePassword?: boolean;
  },
) {
  const { actorId } = await requireUserManager(user, input.schoolId, "edit");
  await assertTargetsBelongToSchool(input.schoolId, [input.userId]);
  const pool = getNotificationPool();

  // منع المستخدم من تعديل أدواره أو صلاحياته بنفسه (Security Guard #1)
  const touchesPrivileges =
    input.roles !== undefined || input.adminSubRole !== undefined || input.customRoleId !== undefined;
  if (input.userId === actorId && touchesPrivileges) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "لا يُسمح للمستخدم بتعديل أدواره أو صلاحياته بنفسه.",
    });
  }

  const targetRes = await pool.query<{ isPrimaryPrincipal: boolean; name: string | null }>(
    `SELECT COALESCE(is_primary_principal, false) AS "isPrimaryPrincipal", name
     FROM app_users WHERE id = $1 LIMIT 1`,
    [input.userId],
  );
  if (!targetRes.rows[0]) {
    throw new TRPCError({ code: "NOT_FOUND", message: "المستخدم غير موجود." });
  }
  if (targetRes.rows[0].isPrimaryPrincipal && touchesPrivileges) {
    throw new TRPCError({ code: "FORBIDDEN", message: "لا يمكن تقليص صلاحيات حساب المدير الرئيسي للمدرسة." });
  }

  if (input.roles && !input.roles.includes("school_admin")) {
    await assertNotLastActiveAdmin(input.schoolId, input.userId);
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `UPDATE app_users
       SET name = COALESCE($2, name),
           email = COALESCE($3, email),
           phone = CASE WHEN $4::boolean THEN $5 ELSE phone END,
           identity_number = CASE WHEN $6::boolean THEN $7 ELSE identity_number END,
           specialization = CASE WHEN $8::boolean THEN $9 ELSE specialization END,
           must_change_password = COALESCE($10, must_change_password),
           updated_at = now()
       WHERE id = $1`,
      [
        input.userId,
        input.name?.trim() ?? null,
        input.email ? normalizeEmail(input.email) : null,
        input.phone !== undefined,
        input.phone?.trim() || null,
        input.identityNumber !== undefined,
        input.identityNumber?.trim() || null,
        input.specialization !== undefined,
        input.specialization?.trim() || null,
        input.mustChangePassword ?? null,
      ],
    );

    if (input.roles && input.roles.length > 0) {
      const uniqueRoles = Array.from(new Set(input.roles));
      await client.query(
        `UPDATE school_memberships SET active = false
         WHERE school_id = $1 AND user_id = $2 AND NOT (role::text = ANY($3::text[]))`,
        [input.schoolId, input.userId, uniqueRoles],
      );
      for (const r of uniqueRoles) {
        await client.query(
          `INSERT INTO school_memberships (school_id, user_id, role, active, admin_sub_role, custom_role_id)
           VALUES ($1, $2, $3::app_role, true, $4, $5)
           ON CONFLICT (school_id, user_id, role) DO UPDATE SET
             active = true,
             admin_sub_role = COALESCE($4, school_memberships.admin_sub_role),
             custom_role_id = CASE WHEN $6::boolean THEN $5 ELSE school_memberships.custom_role_id END`,
          [
            input.schoolId,
            input.userId,
            r,
            r === "school_admin" ? input.adminSubRole ?? "principal" : "principal",
            input.customRoleId ?? null,
            input.customRoleId !== undefined,
          ],
        );
      }
    } else if (input.adminSubRole !== undefined || input.customRoleId !== undefined) {
      await client.query(
        `UPDATE school_memberships
         SET admin_sub_role = COALESCE($3, admin_sub_role),
             custom_role_id = CASE WHEN $4::boolean THEN $5 ELSE custom_role_id END
         WHERE school_id = $1 AND user_id = $2`,
        [
          input.schoolId,
          input.userId,
          input.adminSubRole ?? null,
          input.customRoleId !== undefined,
          input.customRoleId ?? null,
        ],
      );
    }

    await writeAuditLog(
      {
        schoolId: input.schoolId,
        actorOpenId: user.openId,
        actorUserId: actorId,
        action: touchesPrivileges ? "user.role_update" : "user.update",
        targetType: "user",
        targetId: input.userId,
        after: {
          name: input.name,
          roles: input.roles,
          adminSubRole: input.adminSubRole,
          customRoleId: input.customRoleId,
        },
      },
      client,
    );

    await client.query("COMMIT");
    return { updated: true as const };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function setManagedAccountsStatus(
  user: LearningUser,
  input: { schoolId: string; userIds: string[]; status: AccountStatus },
) {
  const { actorId } = await requireUserManager(user, input.schoolId, "manage");
  const pool = getNotificationPool();
  const uniqueIds = Array.from(new Set(input.userIds));
  await assertTargetsBelongToSchool(input.schoolId, uniqueIds);

  for (const targetId of uniqueIds) {
    if (input.status !== "active") {
      if (targetId === actorId) {
        throw new TRPCError({ code: "FORBIDDEN", message: "لا يمكنك إيقاف حسابك الشخصي." });
      }
      const pRes = await pool.query<{ isPrimaryPrincipal: boolean }>(
        `SELECT COALESCE(is_primary_principal, false) AS "isPrimaryPrincipal" FROM app_users WHERE id = $1`,
        [targetId],
      );
      if (pRes.rows[0]?.isPrimaryPrincipal) {
        throw new TRPCError({ code: "FORBIDDEN", message: "لا يمكن إيقاف حساب المدير الرئيسي للمدرسة." });
      }
      await assertNotLastActiveAdmin(input.schoolId, targetId);
    }
  }

  const isActive = input.status === "active";
  const isSuspended = input.status === "suspended";
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `UPDATE app_users
       SET account_status = $2::varchar,
           session_valid_after = CASE WHEN $3::boolean THEN now() ELSE session_valid_after END,
           updated_at = now()
       WHERE id = ANY($1::uuid[])`,
      [uniqueIds, input.status, isSuspended],
    );
    await client.query(
      `UPDATE school_memberships
       SET active = $3, membership_status = $4
       WHERE school_id = $1 AND user_id = ANY($2::uuid[])`,
      [input.schoolId, uniqueIds, isActive, input.status],
    );

    await writeAuditLog(
      {
        schoolId: input.schoolId,
        actorOpenId: user.openId,
        actorUserId: actorId,
        action: input.status === "suspended" ? "user.suspend" : "user.activate",
        targetType: "user",
        targetId: uniqueIds[0] ?? null,
        after: { count: uniqueIds.length, status: input.status },
      },
      client,
    );
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }

  return { updatedCount: uniqueIds.length, status: input.status };
}

export async function resetManagedUserPassword(
  user: LearningUser,
  input: { schoolId: string; userId: string; newPassword?: string | null; forceChangeOnLogin?: boolean },
) {
  const { actorId } = await requireUserManager(user, input.schoolId, "manage");
  await assertTargetsBelongToSchool(input.schoolId, [input.userId]);
  const rawPassword = input.newPassword?.trim() || generateInitialPassword();
  if (rawPassword.length < 8) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "كلمة المرور يجب أن لا تقل عن 8 أحرف." });
  }
  const passwordHash = await hashPassword(rawPassword);

  const res = await getNotificationPool().query<{ id: string }>(
    `UPDATE app_users
     SET password_hash = $2,
         must_change_password = $3,
         session_valid_after = now(),
         updated_at = now()
     WHERE id = $1
     RETURNING id`,
    [input.userId, passwordHash, input.forceChangeOnLogin ?? true],
  );
  if (!res.rows[0]) {
    throw new TRPCError({ code: "NOT_FOUND", message: "المستخدم غير موجود." });
  }

  // لا تُسجَّل كلمة المرور أبداً في السجل
  await writeAuditLog({
    schoolId: input.schoolId,
    actorOpenId: user.openId,
    actorUserId: actorId,
    action: "user.password_reset",
    targetType: "user",
    targetId: input.userId,
    after: { forceChangeOnLogin: input.forceChangeOnLogin ?? true, sessionsRevoked: true },
  });

  return { userId: input.userId, temporaryPassword: rawPassword };
}

export async function resetManagedUserMfa(
  user: LearningUser,
  input: { schoolId: string; userId: string },
) {
  const { actorId } = await requireUserManager(user, input.schoolId, "manage");
  await assertTargetsBelongToSchool(input.schoolId, [input.userId]);
  const res = await getNotificationPool().query<{ id: string }>(
    `UPDATE app_users
     SET mfa_enabled = false,
         mfa_secret = NULL,
         mfa_recovery_hashes = '[]'::jsonb,
         updated_at = now()
     WHERE id = $1
     RETURNING id`,
    [input.userId],
  );
  if (!res.rows[0]) {
    throw new TRPCError({ code: "NOT_FOUND", message: "المستخدم غير موجود." });
  }
  await writeAuditLog({
    schoolId: input.schoolId,
    actorOpenId: user.openId,
    actorUserId: actorId,
    action: "user.mfa_reset",
    targetType: "user",
    targetId: input.userId,
    after: { mfaEnabled: false },
  });
  return { userId: input.userId, mfaReset: true };
}

export async function revokeManagedUserSessions(
  user: LearningUser,
  input: { schoolId: string; userId: string },
) {
  const { actorId } = await requireUserManager(user, input.schoolId, "manage");
  await assertTargetsBelongToSchool(input.schoolId, [input.userId]);
  await getNotificationPool().query(
    `UPDATE app_users SET session_valid_after = now(), updated_at = now() WHERE id = $1`,
    [input.userId],
  );
  await writeAuditLog({
    schoolId: input.schoolId,
    actorOpenId: user.openId,
    actorUserId: actorId,
    action: "user.sessions_revoked",
    targetType: "user",
    targetId: input.userId,
  });
  return { revoked: true as const };
}

/* ============================================================================
 * 5. نقل طالب بين الشعب + ربط/فك ربط أولياء الأمور
 * ========================================================================== */

export async function transferStudentClass(
  user: LearningUser,
  input: { schoolId: string; studentId: string; toClassId: string },
) {
  const { actorId } = await requireUserManager(user, input.schoolId, "edit");
  await assertTargetsBelongToSchool(input.schoolId, [input.studentId]);
  const pool = getNotificationPool();
  const validClass = await pool.query<{ name: string }>(
    `SELECT name FROM classes WHERE id = $1 AND school_id = $2 LIMIT 1`,
    [input.toClassId, input.schoolId],
  );
  if (!validClass.rows[0]) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "الصف المستهدف لا يتبع هذه المدرسة." });
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `DELETE FROM class_members cm USING classes c
       WHERE cm.class_id = c.id AND c.school_id = $1 AND cm.student_id = $2`,
      [input.schoolId, input.studentId],
    );
    await client.query(
      `INSERT INTO class_members (class_id, student_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
      [input.toClassId, input.studentId],
    );
    await writeAuditLog(
      {
        schoolId: input.schoolId,
        actorOpenId: user.openId,
        actorUserId: actorId,
        action: "student.class_transfer",
        targetType: "user",
        targetId: input.studentId,
        after: { toClassId: input.toClassId, toClassName: validClass.rows[0].name },
      },
      client,
    );
    await client.query("COMMIT");
    return { transferred: true as const, toClassName: validClass.rows[0].name };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function manageParentStudentRelation(
  user: LearningUser,
  input: {
    schoolId: string;
    parentId: string;
    studentId: string;
    relationship?: string | null;
    action: "link" | "unlink";
  },
) {
  const { actorId } = await requireUserManager(user, input.schoolId, "edit");
  await assertTargetsBelongToSchool(input.schoolId, [input.parentId, input.studentId]);
  const pool = getNotificationPool();

  if (input.action === "link") {
    await pool.query(
      `INSERT INTO parent_student_links (parent_id, student_id, relationship, is_primary)
       VALUES ($1, $2, $3, false)
       ON CONFLICT (parent_id, student_id) DO UPDATE SET relationship = EXCLUDED.relationship`,
      [input.parentId, input.studentId, input.relationship?.trim() || "ولي أمر"],
    );
  } else {
    await pool.query(
      `DELETE FROM parent_student_links WHERE parent_id = $1 AND student_id = $2`,
      [input.parentId, input.studentId],
    );
  }

  await writeAuditLog({
    schoolId: input.schoolId,
    actorOpenId: user.openId,
    actorUserId: actorId,
    action: input.action === "link" ? "parent_link.create" : "parent_link.delete",
    targetType: "user",
    targetId: input.studentId,
    after: { parentId: input.parentId, studentId: input.studentId, relationship: input.relationship ?? null },
  });

  return { ok: true as const };
}

/* ============================================================================
 * 6. مركز إدارة الأدوار المخصصة والصلاحيات (RBAC CRUD + Clone)
 * ========================================================================== */

export async function listCustomRoles(user: LearningUser, input: { schoolId: string }) {
  await requireUserManager(user, input.schoolId, "view");
  const res = await getNotificationPool().query(
    `SELECT r.id, r.name, r.description, r.base_role AS "baseRole", r.permissions,
            r.is_system AS "isSystem", r.created_at AS "createdAt",
            (SELECT count(*)::int FROM school_memberships sm WHERE sm.custom_role_id = r.id AND sm.active = true) AS "assignedCount"
     FROM school_custom_roles r
     WHERE r.school_id = $1
     ORDER BY r.is_system DESC, r.name`,
    [input.schoolId],
  );
  return res.rows.map((r) => ({ ...r, createdAt: new Date(r.createdAt).toISOString() }));
}

export async function upsertCustomRole(
  user: LearningUser,
  input: {
    schoolId: string;
    roleId?: string;
    name: string;
    description?: string | null;
    baseRole: "school_admin" | "teacher" | "student" | "parent";
    permissions: RbacPermissionMatrix;
  },
) {
  const { actorId } = await requireUserManager(user, input.schoolId, "manage");
  const pool = getNotificationPool();

  if (input.roleId) {
    const upd = await pool.query<{ id: string }>(
      `UPDATE school_custom_roles
       SET name = $3, description = $4, base_role = $5, permissions = $6::jsonb, updated_at = now()
       WHERE id = $1 AND school_id = $2
       RETURNING id`,
      [
        input.roleId,
        input.schoolId,
        input.name.trim(),
        input.description?.trim() || null,
        input.baseRole,
        JSON.stringify(input.permissions),
      ],
    );
    if (!upd.rows[0]) throw new TRPCError({ code: "NOT_FOUND", message: "الدور المخصص غير موجود." });
    await writeAuditLog({
      schoolId: input.schoolId,
      actorOpenId: user.openId,
      actorUserId: actorId,
      action: "custom_role.update",
      targetType: "custom_role",
      targetId: input.roleId,
      after: { name: input.name, baseRole: input.baseRole },
    });
    return { id: upd.rows[0].id };
  }

  const ins = await pool.query<{ id: string }>(
    `INSERT INTO school_custom_roles (school_id, name, description, base_role, permissions, created_by)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6)
     RETURNING id`,
    [
      input.schoolId,
      input.name.trim(),
      input.description?.trim() || null,
      input.baseRole,
      JSON.stringify(input.permissions),
      actorId,
    ],
  );
  await writeAuditLog({
    schoolId: input.schoolId,
    actorOpenId: user.openId,
    actorUserId: actorId,
    action: "custom_role.create",
    targetType: "custom_role",
    targetId: ins.rows[0].id,
    after: { name: input.name, baseRole: input.baseRole },
  });
  return { id: ins.rows[0].id };
}

export async function cloneCustomRole(
  user: LearningUser,
  input: { schoolId: string; sourceRoleId: string; newName: string },
) {
  const { actorId } = await requireUserManager(user, input.schoolId, "manage");
  const pool = getNotificationPool();
  const src = await pool.query<{ description: string | null; baseRole: string; permissions: RbacPermissionMatrix }>(
    `SELECT description, base_role AS "baseRole", permissions
     FROM school_custom_roles WHERE id = $1 AND school_id = $2 LIMIT 1`,
    [input.sourceRoleId, input.schoolId],
  );
  if (!src.rows[0]) throw new TRPCError({ code: "NOT_FOUND", message: "الدور المصدر غير موجود." });
  const ins = await pool.query<{ id: string }>(
    `INSERT INTO school_custom_roles (school_id, name, description, base_role, permissions, created_by)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6)
     RETURNING id`,
    [
      input.schoolId,
      input.newName.trim(),
      src.rows[0].description,
      src.rows[0].baseRole,
      JSON.stringify(src.rows[0].permissions),
      actorId,
    ],
  );
  return { id: ins.rows[0].id };
}

export async function deleteCustomRole(
  user: LearningUser,
  input: { schoolId: string; roleId: string },
) {
  const { actorId } = await requireUserManager(user, input.schoolId, "delete");
  const pool = getNotificationPool();
  const used = await pool.query<{ cnt: number }>(
    `SELECT count(*)::int AS cnt FROM school_memberships WHERE custom_role_id = $1 AND active = true`,
    [input.roleId],
  );
  if ((used.rows[0]?.cnt ?? 0) > 0) {
    throw new TRPCError({
      code: "CONFLICT",
      message: "لا يمكن حذف هذا الدور لأنه مسند حالياً لمستخدمين نشطين.",
    });
  }
  const del = await pool.query<{ id: string }>(
    `DELETE FROM school_custom_roles WHERE id = $1 AND school_id = $2 AND is_system = false RETURNING id`,
    [input.roleId, input.schoolId],
  );
  if (!del.rows[0]) throw new TRPCError({ code: "NOT_FOUND", message: "الدور غير موجود أو لا يمكن حذفه." });
  await writeAuditLog({
    schoolId: input.schoolId,
    actorOpenId: user.openId,
    actorUserId: actorId,
    action: "custom_role.delete",
    targetType: "custom_role",
    targetId: input.roleId,
  });
  return { deleted: true as const };
}

/* ============================================================================
 * 7. إنشاء المستخدمين بالجملة (Preview + Commit + Export CSV)
 * ========================================================================== */

function extractCandidateIdentifiersFromCsv(csvText: string): {
  emails: string[];
  identities: string[];
} {
  const emails = new Set<string>();
  const identities = new Set<string>();
  for (const rawLine of csvText.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    for (const token of trimmed.split(/[,;\t]/)) {
      const clean = token.trim().replace(/^"|"$/g, "");
      if (!clean) continue;
      if (clean.includes("@")) {
        emails.add(clean.toLowerCase());
      } else if (/^[A-Za-z0-9_-]{4,40}$/.test(clean)) {
        identities.add(clean);
      }
    }
  }
  return {
    emails: Array.from(emails).slice(0, 5_000),
    identities: Array.from(identities).slice(0, 5_000),
  };
}

async function loadExistingIdentifiers(csvText: string) {
  const { emails: candidateEmails, identities: candidateIds } = extractCandidateIdentifiersFromCsv(csvText);
  const emails = new Set<string>();
  const openIds = new Set<string>();
  const identityNumbers = new Set<string>();
  if (candidateEmails.length === 0 && candidateIds.length === 0) {
    return { emails, openIds, identityNumbers };
  }
  const res = await getNotificationPool().query<{
    email: string | null;
    openId: string;
    identityNumber: string | null;
  }>(
    `SELECT LOWER(email) AS email, LOWER(open_id) AS "openId", identity_number AS "identityNumber"
     FROM app_users
     WHERE (array_length($1::text[], 1) IS NOT NULL AND (LOWER(email) = ANY($1::text[]) OR LOWER(open_id) = ANY($1::text[])))
        OR (array_length($2::text[], 1) IS NOT NULL AND identity_number = ANY($2::text[]))`,
    [candidateEmails, candidateIds],
  );
  for (const r of res.rows) {
    if (r.email) emails.add(r.email);
    if (r.openId) openIds.add(r.openId);
    if (r.identityNumber) identityNumbers.add(r.identityNumber);
  }
  return { emails, openIds, identityNumbers };
}

export async function previewBulkUsersImport(
  user: LearningUser,
  input: { schoolId: string; csvText: string; defaultRole: "student" | "teacher" | "parent" },
) {
  await requireUserManager(user, input.schoolId, "create");
  const existing = await loadExistingIdentifiers(input.csvText);
  return parseAndValidateBulkUsersCsv(input.csvText, input.defaultRole, existing);
}

export async function commitBulkUsersImport(
  user: LearningUser,
  input: {
    schoolId: string;
    csvText: string;
    defaultRole: "student" | "teacher" | "parent";
    defaultClassId?: string | null;
  },
) {
  const { actorId } = await requireUserManager(user, input.schoolId, "create");
  await assertSchoolActive(input.schoolId);
  const existing = await loadExistingIdentifiers(input.csvText);
  const preview = parseAndValidateBulkUsersCsv(input.csvText, input.defaultRole, existing);

  if (preview.validRows.length === 0) {
    return {
      createdCount: 0,
      createdParentsCount: 0,
      errorCount: preview.errors.length,
      created: [] as { name: string; email: string; openId: string; initialPassword: string; parentEmail: string | null }[],
      errors: preview.errors,
    };
  }

  const incomingStudents = preview.validRows.filter((r) => r.role === "student").length;
  if (incomingStudents > 0) {
    await assertStudentQuotaAvailable(input.schoolId, incomingStudents);
  }

  const pool = getNotificationPool();
  const classesRes = await pool.query<{ id: string; name: string }>(
    `SELECT id, name FROM classes WHERE school_id = $1`,
    [input.schoolId],
  );
  const classByName = new Map(classesRes.rows.map((c) => [c.name.trim().toLowerCase(), c.id]));

  const created: {
    name: string;
    email: string;
    openId: string;
    initialPassword: string;
    parentEmail: string | null;
  }[] = [];
  let createdParentsCount = 0;

  for (const row of preview.validRows) {
    const initialPassword = generateInitialPassword();
    const passwordHash = await hashPassword(initialPassword);
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const userIns = await client.query<{ id: string }>(
        `INSERT INTO app_users (
           open_id, name, email, password_hash, login_method,
           phone, identity_number, specialization, account_status, must_change_password
         )
         VALUES ($1, $2, $3, $4, 'password', $5, $6, $7, 'active', true)
         RETURNING id`,
        [
          row.openId,
          row.name,
          row.email,
          passwordHash,
          row.phone || null,
          row.identityNumber || null,
          row.specialization || null,
        ],
      );
      const userId = userIns.rows[0].id;

      await client.query(
        `INSERT INTO school_memberships (school_id, user_id, role, active, membership_status)
         VALUES ($1, $2, $3::app_role, true, 'active') ON CONFLICT DO NOTHING`,
        [input.schoolId, userId, row.role],
      );

      // ربط الصف والشعبة تلقائياً بالاسم أو بالصف الافتراضي
      if (row.role === "student") {
        const resolvedClassId =
          (row.className ? classByName.get(row.className.toLowerCase()) : null) ??
          input.defaultClassId ??
          null;
        if (resolvedClassId) {
          await client.query(
            `INSERT INTO class_members (class_id, student_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
            [resolvedClassId, userId],
          );
        }

        // إنشاء أو ربط حساب ولي الأمر تلقائياً إذا ورد في الملف
        if (row.parentEmail) {
          const existingParent = await client.query<{ id: string }>(
            `SELECT id FROM app_users WHERE LOWER(email) = $1 LIMIT 1`,
            [row.parentEmail],
          );
          let parentId = existingParent.rows[0]?.id ?? null;
          if (!parentId) {
            const pOpenId = `par.${Date.now().toString(36)}.${randomBytes(2).toString("hex")}`;
            const pHash = await hashPassword(generateInitialPassword());
            const pIns = await client.query<{ id: string }>(
              `INSERT INTO app_users (open_id, name, email, password_hash, login_method, phone, account_status, must_change_password)
               VALUES ($1, $2, $3, $4, 'password', $5, 'active', true) RETURNING id`,
              [pOpenId, row.parentName || `ولي أمر ${row.name}`, row.parentEmail, pHash, row.parentPhone || null],
            );
            parentId = pIns.rows[0].id;
            createdParentsCount += 1;
          }
          await client.query(
            `INSERT INTO school_memberships (school_id, user_id, role, active, membership_status)
             VALUES ($1, $2, 'parent', true, 'active') ON CONFLICT DO NOTHING`,
            [input.schoolId, parentId],
          );
          await client.query(
            `INSERT INTO parent_student_links (parent_id, student_id, relationship, is_primary)
             VALUES ($1, $2, $3, true) ON CONFLICT DO NOTHING`,
            [parentId, userId, row.relationship || "ولي أمر"],
          );
        }
      }

      await client.query("COMMIT");
      created.push({
        name: row.name,
        email: row.email,
        openId: row.openId,
        initialPassword,
        parentEmail: row.parentEmail || null,
      });
    } catch {
      await client.query("ROLLBACK");
      preview.errors.push({
        rowNumber: row.rowNumber,
        field: "row",
        message: "تعذر إنشاء هذا السجل بسبب تعارض في البيانات.",
        rawName: row.name,
      });
    } finally {
      client.release();
    }
  }

  await writeAuditLog({
    schoolId: input.schoolId,
    actorOpenId: user.openId,
    actorUserId: actorId,
    action: "users.bulk_import",
    targetType: "school",
    targetId: input.schoolId,
    after: {
      defaultRole: input.defaultRole,
      createdCount: created.length,
      createdParentsCount,
      errorCount: preview.errors.length,
    },
  });

  return {
    createdCount: created.length,
    createdParentsCount,
    errorCount: preview.errors.length,
    created,
    errors: preview.errors,
  };
}

export async function exportSchoolUsersCsv(
  user: LearningUser,
  input: {
    schoolId: string;
    role?: "student" | "teacher" | "parent" | "school_admin";
    status?: AccountStatus;
    search?: string;
  },
) {
  await requireUserManager(user, input.schoolId, "export");
  const list = await listSchoolUsersDirectory(user, {
    ...input,
    limit: 200,
    offset: 0,
  });
  return {
    filename: `school-users-${new Date().toISOString().slice(0, 10)}.csv`,
    csv: buildUsersExportCsv(list.items),
    count: list.items.length,
  };
}

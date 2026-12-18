import { TRPCError } from "@trpc/server";
import { writeAuditLog } from "./audit-db";
import { normalizeSafeAttachmentUrl, type LearningUser } from "./learning-shared";
import { ensureNotificationUser, getNotificationPool } from "./notifications-db";
import { getRoleMemberships } from "./roles-db";

export const RESOURCE_TYPES = ["summary", "worksheet", "reference", "file"] as const;
export type ResourceType = (typeof RESOURCE_TYPES)[number];

export async function listSubjectResources(
  user: LearningUser,
  input?: { schoolId?: string; subjectId?: string },
) {
  const actorId = await ensureNotificationUser(user);
  const memberships = await getRoleMemberships(user);
  const allowedSchoolIds = Array.from(new Set(memberships.map((m) => m.schoolId)));

  if (!allowedSchoolIds.length) return [];
  if (input?.schoolId && !allowedSchoolIds.includes(input.schoolId)) {
    throw new TRPCError({ code: "FORBIDDEN", message: "لا تملك صلاحية الوصول إلى مكتبة هذه المدرسة." });
  }

  const scopedSchoolIds = input?.schoolId ? [input.schoolId] : allowedSchoolIds;
  const isStaffInAny = memberships.some(
    (m) => scopedSchoolIds.includes(m.schoolId) && (m.role === "teacher" || m.role === "school_admin"),
  );

  const pool = getNotificationPool();
  const res = await pool.query<{
    id: string;
    schoolId: string;
    subjectId: string;
    subjectName: string;
    subjectColor: string | null;
    classId: string | null;
    className: string | null;
    createdBy: string;
    authorName: string;
    title: string;
    resourceType: ResourceType;
    description: string | null;
    externalUrl: string | null;
    fileId: string | null;
    fileName: string | null;
    mimeType: string | null;
    sizeBytes: number | null;
    createdAt: Date;
  }>(
    `SELECT sr.id,
            sr.school_id AS "schoolId",
            sr.subject_id AS "subjectId",
            s.name AS "subjectName",
            s.color AS "subjectColor",
            sr.class_id AS "classId",
            c.name AS "className",
            sr.created_by AS "createdBy",
            COALESCE(au.name, au.open_id) AS "authorName",
            sr.title,
            sr.resource_type AS "resourceType",
            sr.description,
            sr.external_url AS "externalUrl",
            sr.file_id AS "fileId",
            uf.original_name AS "fileName",
            uf.mime_type AS "mimeType",
            uf.size_bytes AS "sizeBytes",
            sr.created_at AS "createdAt"
     FROM subject_resources sr
     JOIN subjects s ON s.id = sr.subject_id
     LEFT JOIN classes c ON c.id = sr.class_id
     JOIN app_users au ON au.id = sr.created_by
     LEFT JOIN uploaded_files uf ON uf.id = sr.file_id
     WHERE sr.school_id = ANY($1::uuid[])
       AND ($2::uuid IS NULL OR sr.subject_id = $2)
       AND (
         $3::boolean
         OR sr.class_id IS NULL
         OR EXISTS (
           SELECT 1 FROM class_members cm WHERE cm.class_id = sr.class_id AND cm.student_id = $4
         )
         OR EXISTS (
           SELECT 1 FROM parent_student_links psl
           JOIN class_members cm ON cm.student_id = psl.student_id
           WHERE cm.class_id = sr.class_id AND psl.parent_id = $4
         )
       )
     ORDER BY sr.created_at DESC
     LIMIT 100`,
    [scopedSchoolIds, input?.subjectId ?? null, isStaffInAny, actorId],
  );

  return res.rows.map((r) => ({
    ...r,
    url: r.fileId ? `/api/uploads/${r.fileId}` : r.externalUrl,
    createdAt: r.createdAt.toISOString(),
  }));
}

export async function createSubjectResource(
  user: LearningUser,
  input: {
    schoolId: string;
    subjectId: string;
    classId?: string | null;
    title: string;
    resourceType: ResourceType;
    description?: string | null;
    externalUrl?: string | null;
    fileId?: string | null;
  },
) {
  const actorId = await ensureNotificationUser(user);
  const memberships = await getRoleMemberships(user);
  const canManage = memberships.some(
    (m) => m.schoolId === input.schoolId && (m.role === "teacher" || m.role === "school_admin"),
  );
  if (!canManage) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "يمكن للمعلمين وإدارة المدرسة فقط إضافة موارد إلى مكتبة المادة.",
    });
  }

  const safeUrl = normalizeSafeAttachmentUrl(input.externalUrl);
  const pool = getNotificationPool();

  const validSubject = await pool.query(
    `SELECT 1 FROM subjects WHERE id = $1 AND school_id = $2 AND active = true LIMIT 1`,
    [input.subjectId, input.schoolId],
  );
  if (!validSubject.rows[0]) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "المادة غير نشطة أو لا تتبع المدرسة المحددة." });
  }

  if (input.classId) {
    const validClass = await pool.query(
      `SELECT 1 FROM classes WHERE id = $1 AND school_id = $2 LIMIT 1`,
      [input.classId, input.schoolId],
    );
    if (!validClass.rows[0]) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "الصف لا يتبع المدرسة المحددة." });
    }
  }

  if (input.fileId) {
    const validFile = await pool.query(
      `SELECT 1 FROM uploaded_files WHERE id = $1 AND school_id = $2 AND scope = 'library' LIMIT 1`,
      [input.fileId, input.schoolId],
    );
    if (!validFile.rows[0]) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "الملف المرفق غير موجود في مكتبة هذه المدرسة." });
    }
  }

  const inserted = await pool.query<{ id: string }>(
    `INSERT INTO subject_resources (
       school_id, subject_id, class_id, created_by, title, resource_type, description, external_url, file_id
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     RETURNING id`,
    [
      input.schoolId,
      input.subjectId,
      input.classId ?? null,
      actorId,
      input.title.trim(),
      input.resourceType,
      input.description?.trim() || null,
      safeUrl,
      input.fileId ?? null,
    ],
  );

  await writeAuditLog({
    schoolId: input.schoolId,
    actorOpenId: user.openId,
    actorUserId: actorId,
    action: "library.resource.create",
    targetType: "subject_resource",
    targetId: inserted.rows[0].id,
    after: { subjectId: input.subjectId, title: input.title.trim(), resourceType: input.resourceType },
  });

  return {
    id: inserted.rows[0].id,
    url: input.fileId ? `/api/uploads/${input.fileId}` : safeUrl,
  };
}

export async function deleteSubjectResource(user: LearningUser, input: { resourceId: string }) {
  const actorId = await ensureNotificationUser(user);
  const pool = getNotificationPool();

  const existing = await pool.query<{ id: string; schoolId: string; createdBy: string }>(
    `SELECT id, school_id AS "schoolId", created_by AS "createdBy"
     FROM subject_resources WHERE id = $1 LIMIT 1`,
    [input.resourceId],
  );
  const row = existing.rows[0];
  if (!row) {
    throw new TRPCError({ code: "NOT_FOUND", message: "المورد غير موجود في المكتبة." });
  }

  const memberships = await getRoleMemberships(user);
  const isAdmin = memberships.some((m) => m.schoolId === row.schoolId && m.role === "school_admin");
  if (!isAdmin && row.createdBy !== actorId) {
    throw new TRPCError({ code: "FORBIDDEN", message: "لا تملك صلاحية حذف هذا المورد." });
  }

  await pool.query(`DELETE FROM subject_resources WHERE id = $1`, [input.resourceId]);
  await writeAuditLog({
    schoolId: row.schoolId,
    actorOpenId: user.openId,
    actorUserId: actorId,
    action: "library.resource.delete",
    targetType: "subject_resource",
    targetId: input.resourceId,
  });

  return { deleted: true as const };
}

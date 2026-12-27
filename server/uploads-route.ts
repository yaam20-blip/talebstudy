import express, { type Express, type RequestHandler } from "express";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { z } from "zod";
import { ensureNotificationUser, getNotificationPool } from "./notifications-db";
import { getRoleMemberships } from "./roles-db";
import { deleteStoredObject, getStoredObject, putStoredObject } from "./_core/object-storage";
import { sdk } from "./_core/sdk";

export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB
export const DEFAULT_MAX_USER_STORAGE_BYTES = 100 * 1024 * 1024; // 100 MB لكل مستخدم

export function getMaxUserStorageBytes(): number {
  const raw = Number(process.env.MAX_USER_STORAGE_BYTES);
  return Number.isFinite(raw) && raw >= MAX_UPLOAD_BYTES ? raw : DEFAULT_MAX_USER_STORAGE_BYTES;
}

export const ALLOWED_UPLOAD_MIMES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/pdf",
] as const;

export type AllowedUploadMime = (typeof ALLOWED_UPLOAD_MIMES)[number];

const MIME_TO_EXT: Record<AllowedUploadMime, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "application/pdf": "pdf",
};

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const uploadBodySchema = z.object({
  fileName: z.string().trim().min(1).max(200),
  mimeType: z.enum(ALLOWED_UPLOAD_MIMES),
  dataBase64: z.string().min(4).max(7_500_000),
  scope: z.enum(["homework", "library"]).default("homework"),
  schoolId: z.string().uuid().optional().nullable(),
  taskId: z.string().uuid().optional().nullable(),
});

export function getUploadsDir(): string {
  return process.env.UPLOADS_DIR?.trim() || path.join(process.cwd(), "uploads");
}

/**
 * التحقق من البصمة السحرية (Magic Bytes) للملف لمنع انتحال نوع الملف (MIME Spoofing).
 */
export function matchesMagicBytes(buf: Buffer, mimeType: AllowedUploadMime): boolean {
  if (buf.length < 12) return false;
  if (mimeType === "image/jpeg") {
    return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  if (mimeType === "image/png") {
    return (
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47 &&
      buf[4] === 0x0d &&
      buf[5] === 0x0a &&
      buf[6] === 0x1a &&
      buf[7] === 0x0a
    );
  }
  if (mimeType === "image/webp") {
    return (
      buf.subarray(0, 4).toString("ascii") === "RIFF" &&
      buf.subarray(8, 12).toString("ascii") === "WEBP"
    );
  }
  if (mimeType === "application/pdf") {
    return buf.subarray(0, 5).toString("ascii") === "%PDF-";
  }
  return false;
}

export function sanitizeDownloadFilename(name: string): string {
  const cleaned = name.replace(/[^\p{L}\p{N}._-]+/gu, "_").slice(0, 120);
  return cleaned || "attachment";
}

/**
 * يبني ترويسة Content-Disposition صالحة وفق RFC 5987 (ASCII في filename + UTF-8 للأسماء العربية).
 */
export function buildContentDisposition(originalName: string): string {
  const cleanedUtf8 = sanitizeDownloadFilename(originalName);
  const asciiFallback =
    cleanedUtf8
      .replace(/[^a-zA-Z0-9._-]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 80) || "attachment";
  const encodedUtf8 = encodeURIComponent(cleanedUtf8);
  return `inline; filename="${asciiFallback}"; filename*=UTF-8''${encodedUtf8}`;
}

export function registerUploadsRoutes(app: Express, rateLimiter?: RequestHandler) {
  const uploadJsonParser = express.json({ limit: "8mb" });
  const postHandlers: RequestHandler[] = [];
  if (rateLimiter) postHandlers.push(rateLimiter);
  postHandlers.push(uploadJsonParser);

  postHandlers.push(async (req, res, next) => {
    try {
      let user;
      try {
        user = await sdk.authenticateRequest(req);
      } catch {
        res.status(401).json({ error: "unauthorized" });
        return;
      }

      const parsed = uploadBodySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: "invalid_upload_payload", message: "بيانات الملف غير صالحة أو نوعه غير مدعوم." });
        return;
      }

      const { fileName, mimeType, dataBase64, scope } = parsed.data;
      const stripped = dataBase64.includes(",") ? dataBase64.slice(dataBase64.indexOf(",") + 1) : dataBase64;
      const buffer = Buffer.from(stripped.trim(), "base64");

      if (buffer.length === 0 || buffer.length > MAX_UPLOAD_BYTES) {
        res.status(413).json({ error: "file_too_large", message: "الحد الأقصى لحجم الملف هو 5 ميجابايت." });
        return;
      }

      if (!matchesMagicBytes(buffer, mimeType)) {
        res.status(400).json({ error: "mime_mismatch", message: "محتوى الملف لا يطابق صيغته المعلنة (PNG/JPG/WebP/PDF فقط)." });
        return;
      }

      const actorId = await ensureNotificationUser(user);
      const pool = getNotificationPool();
      let schoolId = parsed.data.schoolId ?? null;
      const taskId = parsed.data.taskId ?? null;

      if (scope === "library") {
        if (!schoolId) {
          res.status(400).json({ error: "school_id_required", message: "يجب تحديد المدرسة لرفع ملفات المكتبة." });
          return;
        }
        const memberships = await getRoleMemberships(user);
        const canManageLibrary = memberships.some(
          (m) => m.schoolId === schoolId && (m.role === "teacher" || m.role === "school_admin"),
        );
        if (!canManageLibrary) {
          res.status(403).json({ error: "forbidden", message: "يمكن للمعلمين وإدارة المدرسة فقط رفع ملفات المكتبة." });
          return;
        }
      } else if (taskId) {
        const taskRes = await pool.query<{ schoolId: string }>(
          `SELECT st.school_id AS "schoolId"
           FROM task_assignments ta
           JOIN study_tasks st ON st.id = ta.task_id
           WHERE ta.task_id = $1 AND ta.student_id = $2
           LIMIT 1`,
          [taskId, actorId],
        );
        if (!taskRes.rows[0]) {
          res.status(403).json({ error: "forbidden", message: "لا يمكنك رفع مرفق لمهمة غير مسندة إليك." });
          return;
        }
        schoolId = taskRes.rows[0].schoolId;
      } else if (schoolId) {
        // منع رفع مرفق باسم مدرسة لا ينتمي إليها المستخدم (Multi-Tenant Guard)
        const memberships = await getRoleMemberships(user);
        const belongsToSchool = memberships.some((m) => m.schoolId === schoolId);
        if (!belongsToSchool) {
          res.status(403).json({ error: "forbidden", message: "لا يمكنك رفع ملف إلى مدرسة لا تنتمي إليها." });
          return;
        }
      }

      // سقف تخزين لكل مستخدم لمنع استنزاف القرص (Per-User Storage Quota)
      const maxUserStorageBytes = getMaxUserStorageBytes();
      const quotaRes = await pool.query<{ usedBytes: string }>(
        `SELECT COALESCE(SUM(size_bytes), 0)::text AS "usedBytes"
         FROM uploaded_files
         WHERE owner_user_id = $1`,
        [actorId],
      );
      const usedBytes = Number(quotaRes.rows[0]?.usedBytes ?? "0");
      if (usedBytes + buffer.length > maxUserStorageBytes) {
        res.status(413).json({
          error: "storage_quota_exceeded",
          message: "تجاوزت الحد الأقصى لمساحة التخزين المسموحة لحسابك.",
        });
        return;
      }

      const fileId = randomUUID();
      const ext = MIME_TO_EXT[mimeType];
      const storageKey = `${fileId}.${ext}`;
      const uploadsDir = getUploadsDir();
      await putStoredObject({
        key: storageKey,
        body: buffer,
        contentType: mimeType,
        localDir: uploadsDir,
      });

      try {
        await pool.query(
          `INSERT INTO uploaded_files (id, school_id, owner_user_id, task_id, scope, original_name, mime_type, size_bytes, storage_key)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [fileId, schoolId, actorId, taskId, scope, fileName.slice(0, 240), mimeType, buffer.length, storageKey],
        );
      } catch (err) {
        await deleteStoredObject({ key: storageKey, localDir: uploadsDir });
        throw err;
      }

      res.status(201).json({
        fileId,
        url: `/api/uploads/${fileId}`,
        fileName,
        mimeType,
        sizeBytes: buffer.length,
      });
    } catch (err) {
      next(err);
    }
  });

  app.post("/api/uploads", ...postHandlers);

  const getHandlers: RequestHandler[] = [];
  if (rateLimiter) getHandlers.push(rateLimiter);

  getHandlers.push(async (req, res, next) => {
    try {
      let user;
      try {
        user = await sdk.authenticateRequest(req);
      } catch {
        res.status(401).json({ error: "unauthorized" });
        return;
      }

      const fileId = String(req.params.fileId ?? "");
      if (!UUID_REGEX.test(fileId)) {
        res.status(400).json({ error: "invalid_file_id" });
        return;
      }

      const actorId = await ensureNotificationUser(user);
      const pool = getNotificationPool();
      const fileRes = await pool.query<{
        id: string;
        schoolId: string | null;
        ownerUserId: string;
        scope: "homework" | "library";
        originalName: string;
        mimeType: AllowedUploadMime;
        storageKey: string;
      }>(
        `SELECT id, school_id AS "schoolId", owner_user_id AS "ownerUserId",
                scope, original_name AS "originalName", mime_type AS "mimeType", storage_key AS "storageKey"
         FROM uploaded_files
         WHERE id = $1
         LIMIT 1`,
        [fileId],
      );
      const record = fileRes.rows[0];
      if (!record) {
        res.status(404).json({ error: "not_found" });
        return;
      }

      // التحقق الصارم من العزل بين المدارس والطلاب
      let allowed = record.ownerUserId === actorId;
      if (!allowed && record.scope === "library" && record.schoolId) {
        const memberships = await getRoleMemberships(user);
        allowed = memberships.some((m) => m.schoolId === record.schoolId);
      }
      if (!allowed && record.scope === "homework") {
        // ولي الأمر المرتبط بصاحب الواجب أو معلم/مدير في نفس المدرسة فقط
        const parentCheck = await pool.query(
          `SELECT 1 FROM parent_student_links WHERE parent_id = $1 AND student_id = $2 LIMIT 1`,
          [actorId, record.ownerUserId],
        );
        if (parentCheck.rows[0]) {
          allowed = true;
        } else if (record.schoolId) {
          const memberships = await getRoleMemberships(user);
          allowed = memberships.some(
            (m) => m.schoolId === record.schoolId && (m.role === "teacher" || m.role === "school_admin"),
          );
        }
      }

      if (!allowed) {
        res.status(403).json({ error: "forbidden" });
        return;
      }

      const data = await getStoredObject({
        key: record.storageKey,
        localDir: getUploadsDir(),
      });
      if (!data) {
        res.status(404).json({ error: "file_missing" });
        return;
      }

      res.setHeader("Content-Type", record.mimeType);
      res.setHeader("X-Content-Type-Options", "nosniff");
      if (record.mimeType === "application/pdf") {
        // عزل ملفات PDF لمنع تنفيذ أي نصوص برمجية مضمنة داخلها
        res.setHeader("Content-Security-Policy", "sandbox");
        res.setHeader("X-Frame-Options", "SAMEORIGIN");
      }
      res.setHeader("Cache-Control", "private, max-age=3600");
      res.setHeader("Content-Disposition", buildContentDisposition(record.originalName));
      res.send(data);
    } catch (err) {
      next(err);
    }
  });

  app.get("/api/uploads/:fileId", ...getHandlers);
}

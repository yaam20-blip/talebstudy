import express, { type Express, type RequestHandler } from "express";
import { randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { writeAuditLog } from "./audit-db";
import { verifySessionAccessByUserId } from "./live-classroom-db";
import { ensureNotificationUser, getNotificationPool } from "./notifications-db";
import { getUploadsDir } from "./uploads-route";
import { sdk } from "./_core/sdk";

export const MAX_RECORDING_BYTES = 50 * 1024 * 1024; // 50 MB
const RETENTION_DAYS = Math.max(7, Number(process.env.LIVE_RECORDING_RETENTION_DAYS ?? 90) || 90);
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function detectRecordingMime(buf: Buffer): { mime: "video/webm" | "video/mp4"; ext: "webm" | "mp4" } | null {
  if (buf.length < 12) return null;
  // WebM / Matroska EBML header: 1A 45 DF A3
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) {
    return { mime: "video/webm", ext: "webm" };
  }
  // MP4 ISO Base Media: 'ftyp' at bytes 4..7
  if (buf.subarray(4, 8).toString("ascii") === "ftyp") {
    return { mime: "video/mp4", ext: "mp4" };
  }
  return null;
}

export function registerLiveRecordingsRoutes(app: Express, rateLimiter?: RequestHandler) {
  const rawBinaryParser = express.raw({
    type: ["video/webm", "audio/webm", "video/mp4", "application/octet-stream"],
    limit: "52mb",
  });

  const postHandlers: RequestHandler[] = [];
  if (rateLimiter) postHandlers.push(rateLimiter);
  postHandlers.push(rawBinaryParser);
  postHandlers.push(async (req, res, next) => {
    try {
      const sessionId = String(req.params.sessionId ?? "");
      if (!UUID_REGEX.test(sessionId)) {
        res.status(400).json({ error: "invalid_session_id", message: "معرّف الحصة غير صالح." });
        return;
      }

      let user;
      try {
        user = await sdk.authenticateRequest(req);
      } catch {
        res.status(401).json({ error: "unauthorized", message: "يرجى تسجيل الدخول أولاً." });
        return;
      }

      const actorId = await ensureNotificationUser(user);
      let access;
      try {
        access = await verifySessionAccessByUserId(actorId, sessionId);
      } catch {
        res.status(403).json({ error: "forbidden", message: "غير مصرح برفع تسجيل لهذه الحصة." });
        return;
      }

      if (access.role === "student") {
        res.status(403).json({ error: "forbidden", message: "المعلم فقط يمكنه رفع تسجيل الحصة." });
        return;
      }
      if (!access.session.recordingConsent) {
        res.status(400).json({
          error: "consent_required",
          message: "يجب تأكيد موافقة التسجيل قبل حفظ ملف التسجيل.",
        });
        return;
      }

      const policyRes = await getNotificationPool().query<{ recordingAllowed: boolean }>(
        `SELECT COALESCE(recording_allowed, true) AS "recordingAllowed" FROM live_sessions WHERE id = $1 LIMIT 1`,
        [sessionId],
      );
      if (policyRes.rows[0]?.recordingAllowed === false) {
        res.status(403).json({
          error: "recording_not_allowed",
          message: "إدارة المدرسة منعت تسجيل هذه الحصة.",
        });
        return;
      }

      const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      if (buf.length === 0 || buf.length > MAX_RECORDING_BYTES) {
        res.status(413).json({ error: "recording_too_large", message: "حجم التسجيل غير صالح أو يتجاوز 50 ميجابايت." });
        return;
      }

      const detected = detectRecordingMime(buf);
      if (!detected) {
        res.status(400).json({
          error: "invalid_recording_format",
          message: "صيغة التسجيل غير مدعومة (يجب أن يكون WebM أو MP4 صالحاً).",
        });
        return;
      }

      const recordingsDir = path.join(getUploadsDir(), "recordings");
      await fs.mkdir(recordingsDir, { recursive: true });
      const storageKey = `${sessionId}-${randomUUID()}.${detected.ext}`;
      const fullPath = path.join(recordingsDir, storageKey);
      await fs.writeFile(fullPath, buf);

      const durationSec = Math.max(0, Math.min(36000, Number(req.headers["x-recording-duration-sec"] ?? 0) || 0));
      const expiresAt = new Date(Date.now() + RETENTION_DAYS * 24 * 60 * 60 * 1000).toISOString();
      const streamUrl = `/api/live-recordings/${sessionId}/stream`;

      const pool = getNotificationPool();
      const prevRes = await pool.query<{ prevKey: string | null }>(
        `SELECT settings->>'recordingStorageKey' AS "prevKey" FROM live_sessions WHERE id = $1 LIMIT 1`,
        [sessionId],
      );

      await pool.query(
        `UPDATE live_sessions
         SET recording_status = 'available',
             recording_url = $2,
             recording_duration_sec = GREATEST(recording_duration_sec, $3),
             settings = COALESCE(settings, '{}'::jsonb) || $4::jsonb,
             updated_at = now()
         WHERE id = $1`,
        [
          sessionId,
          streamUrl,
          durationSec,
          JSON.stringify({
            recordingStorageKey: storageKey,
            recordingMimeType: detected.mime,
            recordingSizeBytes: buf.length,
            recordingExpiresAt: expiresAt,
          }),
        ],
      );

      // حذف الملف السابق لنفس الحصة إن وجد لتفادي تراكم ملفات يتيمة
      const prevKey = prevRes.rows[0]?.prevKey;
      if (prevKey && prevKey !== storageKey) {
        await fs.unlink(path.join(recordingsDir, path.basename(prevKey))).catch(() => undefined);
      }

      await writeAuditLog({
        schoolId: access.session.schoolId,
        actorOpenId: user.openId,
        actorUserId: actorId,
        action: "live_classroom.recording_uploaded",
        targetType: "live_session",
        targetId: sessionId,
        after: { sizeBytes: buf.length, mime: detected.mime, expiresAt },
      });

      res.status(201).json({
        ok: true,
        recordingUrl: streamUrl,
        sizeBytes: buf.length,
        mimeType: detected.mime,
        expiresAt,
      });
    } catch (err) {
      next(err);
    }
  });

  app.post("/api/live-recordings/:sessionId", ...postHandlers);

  // تشغيل التسجيل بشكل محمي بصلاحية الشعبة والمدرسة مع دعم HTTP Range (تقديم وترجيع الفيديو)
  app.get("/api/live-recordings/:sessionId/stream", async (req, res, next) => {
    try {
      const sessionId = String(req.params.sessionId ?? "");
      if (!UUID_REGEX.test(sessionId)) {
        res.status(400).json({ error: "invalid_session_id" });
        return;
      }

      let user;
      try {
        user = await sdk.authenticateRequest(req);
      } catch {
        res.status(401).json({ error: "unauthorized" });
        return;
      }

      const actorId = await ensureNotificationUser(user);
      try {
        await verifySessionAccessByUserId(actorId, sessionId);
      } catch {
        res.status(403).json({ error: "forbidden", message: "غير مصرح بمشاهدة تسجيل هذه الحصة." });
        return;
      }

      const rowRes = await getNotificationPool().query<{
        storageKey: string | null;
        mimeType: string | null;
        expiresAt: string | null;
      }>(
        `SELECT settings->>'recordingStorageKey' AS "storageKey",
                settings->>'recordingMimeType' AS "mimeType",
                settings->>'recordingExpiresAt' AS "expiresAt"
         FROM live_sessions WHERE id = $1 LIMIT 1`,
        [sessionId],
      );
      const rec = rowRes.rows[0];
      if (!rec?.storageKey) {
        res.status(404).json({ error: "recording_not_found", message: "لا يوجد تسجيل محفوظ لهذه الحصة." });
        return;
      }
      if (rec.expiresAt && Date.parse(rec.expiresAt) < Date.now()) {
        res.status(410).json({ error: "recording_expired", message: "انتهت مدة الاحتفاظ بهذا التسجيل وفق سياسة المدرسة." });
        return;
      }

      const fullPath = path.join(getUploadsDir(), "recordings", path.basename(rec.storageKey));
      let stat;
      try {
        stat = await fs.stat(fullPath);
      } catch {
        res.status(404).json({ error: "recording_file_missing" });
        return;
      }

      const totalSize = stat.size;
      const contentType = rec.mimeType === "video/mp4" ? "video/mp4" : "video/webm";
      const rangeHeader = req.headers.range;

      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Cache-Control", "private, max-age=3600");
      res.setHeader("Accept-Ranges", "bytes");

      if (rangeHeader && rangeHeader.startsWith("bytes=")) {
        const [startStr, endStr] = rangeHeader.replace(/^bytes=/, "").split("-");
        const start = Math.max(0, Number.parseInt(startStr, 10) || 0);
        const end = endStr ? Math.min(totalSize - 1, Number.parseInt(endStr, 10)) : totalSize - 1;
        if (start >= totalSize || end < start) {
          res.status(416).setHeader("Content-Range", `bytes */${totalSize}`).end();
          return;
        }
        res.status(206);
        res.setHeader("Content-Type", contentType);
        res.setHeader("Content-Range", `bytes ${start}-${end}/${totalSize}`);
        res.setHeader("Content-Length", String(end - start + 1));
        createReadStream(fullPath, { start, end }).pipe(res);
        return;
      }

      res.status(200);
      res.setHeader("Content-Type", contentType);
      res.setHeader("Content-Length", String(totalSize));
      createReadStream(fullPath).pipe(res);
    } catch (err) {
      next(err);
    }
  });

  // حذف تسجيل الحصة (سياسة الخصوصية والاحتفاظ — للمعلم أو مدير المدرسة فقط)
  app.delete("/api/live-recordings/:sessionId", async (req, res, next) => {
    try {
      const sessionId = String(req.params.sessionId ?? "");
      if (!UUID_REGEX.test(sessionId)) {
        res.status(400).json({ error: "invalid_session_id" });
        return;
      }
      let user;
      try {
        user = await sdk.authenticateRequest(req);
      } catch {
        res.status(401).json({ error: "unauthorized" });
        return;
      }
      const actorId = await ensureNotificationUser(user);
      const access = await verifySessionAccessByUserId(actorId, sessionId).catch(() => null);
      if (!access || access.role === "student") {
        res.status(403).json({ error: "forbidden" });
        return;
      }

      const pool = getNotificationPool();
      const prevRes = await pool.query<{ storageKey: string | null }>(
        `SELECT settings->>'recordingStorageKey' AS "storageKey" FROM live_sessions WHERE id = $1 LIMIT 1`,
        [sessionId],
      );
      const storageKey = prevRes.rows[0]?.storageKey;
      if (storageKey) {
        await fs.unlink(path.join(getUploadsDir(), "recordings", path.basename(storageKey))).catch(() => undefined);
      }

      await pool.query(
        `UPDATE live_sessions
         SET recording_status = 'none',
             recording_url = NULL,
             settings = COALESCE(settings, '{}'::jsonb) - 'recordingStorageKey' - 'recordingMimeType' - 'recordingSizeBytes' - 'recordingExpiresAt',
             updated_at = now()
         WHERE id = $1`,
        [sessionId],
      );

      await writeAuditLog({
        schoolId: access.session.schoolId,
        actorOpenId: user.openId,
        actorUserId: actorId,
        action: "live_classroom.recording_deleted",
        targetType: "live_session",
        targetId: sessionId,
      });

      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });
}

import express from "express";
import type { Server } from "node:http";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { sdk } from "../server/_core/sdk";
import {
  normalizeSafeAttachmentUrl,
  recordAndApproveLesson,
  upsertTimetableSlot,
} from "../server/learning-db";
import {
  createSubjectResource,
  deleteSubjectResource,
  listSubjectResources,
} from "../server/library-db";
import { getNotificationPool } from "../server/notifications-db";
import { createSchool, createSchoolClass, createSchoolSubject } from "../server/school-db";
import {
  matchesMagicBytes,
  registerUploadsRoutes,
  sanitizeDownloadFilename,
} from "../server/uploads-route";

const hasTestDb =
  Boolean(process.env.TEST_DATABASE_URL || process.env.POSTGRES_DATABASE_URL) &&
  process.env.PHASE6_TEST_DATABASE_CONFIRM === "I_UNDERSTAND_TEST_DATABASE";

const VALID_PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]);
const VALID_PDF = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n", "ascii");

describe("phase 19 (Audit Phase D3): magic-byte validation & safe internal upload paths", () => {
  it("validates file magic bytes and rejects spoofed MIME types or traversal URLs", () => {
    expect(matchesMagicBytes(VALID_PNG, "image/png")).toBe(true);
    expect(matchesMagicBytes(VALID_PDF, "application/pdf")).toBe(true);
    expect(matchesMagicBytes(Buffer.from("<script>alert(1)</script>"), "image/png")).toBe(false);
    expect(matchesMagicBytes(Buffer.from("not a pdf at all!!"), "application/pdf")).toBe(false);

    expect(sanitizeDownloadFilename("../evil/ملخص الفيزياء.pdf")).toBe(".._evil_ملخص_الفيزياء.pdf");

    const okUploadUrl = "/api/uploads/11111111-2222-3333-4444-555555555555";
    expect(normalizeSafeAttachmentUrl(okUploadUrl)).toBe(okUploadUrl);
    expect(() => normalizeSafeAttachmentUrl("/api/uploads/../../secret")).toThrow();
    expect(() => normalizeSafeAttachmentUrl("javascript:alert(1)")).toThrow();
  });
});

describe.skipIf(!hasTestDb)("phase 19 (Audit Phase D3): authenticated file uploads & subject library (PostgreSQL)", () => {
  const stamp = Date.now();
  const adminUser = { openId: `p19-admin-${stamp}`, name: "مدير P19", email: `p19-a-${stamp}@test.local` };
  const teacherUser = { openId: `p19-teacher-${stamp}`, name: "معلم P19", email: `p19-t-${stamp}@test.local` };
  const studentUser = { openId: `p19-student-${stamp}`, name: "طالب P19", email: `p19-s-${stamp}@test.local` };
  const parentUser = { openId: `p19-parent-${stamp}`, name: "ولي أمر P19", email: `p19-p-${stamp}@test.local` };
  const outsiderUser = { openId: `p19-out-${stamp}`, name: "غريب P19", email: `p19-o-${stamp}@test.local` };

  let schoolId = "";
  let classId = "";
  let subjectId = "";
  let taskId = "";
  let uploadsTmpDir = "";
  let server: Server | null = null;
  let baseUrl = "";

  beforeAll(async () => {
    uploadsTmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "talebstudy-p19-"));
    vi.stubEnv("UPLOADS_DIR", uploadsTmpDir);

    const pool = getNotificationPool();
    const school = await createSchool(adminUser, { name: "مدرسة المكتبة P19", code: `p19-school-${stamp}` });
    schoolId = school.id;

    const addUser = async (
      u: { openId: string; name: string; email: string },
      role?: "teacher" | "student" | "parent",
    ) => {
      const r = await pool.query<{ id: string }>(
        `INSERT INTO app_users (open_id, name, email) VALUES ($1, $2, $3) RETURNING id`,
        [u.openId, u.name, u.email],
      );
      if (role) {
        await pool.query(
          `INSERT INTO school_memberships (school_id, user_id, role, active) VALUES ($1, $2, $3::app_role, true)`,
          [schoolId, r.rows[0].id, role],
        );
      }
      return r.rows[0].id;
    };

    await addUser(teacherUser, "teacher");
    const studentDbId = await addUser(studentUser, "student");
    const parentDbId = await addUser(parentUser, "parent");
    await addUser(outsiderUser);

    const cls = await createSchoolClass(adminUser, { schoolId, name: "ثالث ثانوي أ", grade: "3" });
    classId = cls.id;
    const subj = await createSchoolSubject(adminUser, { schoolId, name: "الأحياء", color: "#16865A" });
    subjectId = subj.id;

    await pool.query(`INSERT INTO class_members (class_id, student_id) VALUES ($1, $2)`, [classId, studentDbId]);
    await pool.query(
      `INSERT INTO parent_student_links (parent_id, student_id, relationship, is_primary) VALUES ($1, $2, 'الأب', true)`,
      [parentDbId, studentDbId],
    );

    const slot = await upsertTimetableSlot(adminUser, {
      schoolId,
      classId,
      subjectId,
      teacherOpenId: teacherUser.openId,
      dayOfWeek: 0,
      periodNumber: 1,
      startTime: "08:00",
      endTime: "08:45",
    });

    const lesson = await recordAndApproveLesson(teacherUser, {
      slotId: slot.id as string,
      lessonDate: "2026-12-13",
      lessonTitle: "انقسام الخلية",
      lessonTopic: "الانقسام المتساوي",
      approve: true,
      enableCumulativeReview: false,
    });
    taskId = lesson.primaryTaskId!;

    const app = express();
    registerUploadsRoutes(app);
    server = app.listen(0);
    await new Promise<void>((resolve) => server?.once("listening", resolve));
    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("missing port");
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    if (server) {
      await new Promise<void>((resolve) => server?.close(() => resolve()));
    }
    if (uploadsTmpDir) {
      await fs.rm(uploadsTmpDir, { recursive: true, force: true }).catch(() => undefined);
    }
    const pool = getNotificationPool();
    if (schoolId) {
      await pool.query(`DELETE FROM schools WHERE id = $1`, [schoolId]);
    }
    await pool.query(`DELETE FROM app_users WHERE open_id = ANY($1::text[])`, [
      [adminUser.openId, teacherUser.openId, studentUser.openId, parentUser.openId, outsiderUser.openId],
    ]);
  });

  it("enforces auth, magic-byte validation, school/owner download isolation, and subject library lifecycle", async () => {
    const teacherToken = await sdk.createSessionToken(teacherUser.openId, { name: teacherUser.name });
    const studentToken = await sdk.createSessionToken(studentUser.openId, { name: studentUser.name });
    const parentToken = await sdk.createSessionToken(parentUser.openId, { name: parentUser.name });
    const outsiderToken = await sdk.createSessionToken(outsiderUser.openId, { name: outsiderUser.name });

    // 1. غير مصادق يُرفض بـ 401
    const unauthRes = await fetch(`${baseUrl}/api/uploads`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        fileName: "hw.png",
        mimeType: "image/png",
        dataBase64: VALID_PNG.toString("base64"),
      }),
    });
    expect(unauthRes.status).toBe(401);

    // 2. ملف منتحل الصيغة يُرفض بـ 400
    const spoofRes = await fetch(`${baseUrl}/api/uploads`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${studentToken}`,
      },
      body: JSON.stringify({
        fileName: "fake.png",
        mimeType: "image/png",
        dataBase64: Buffer.from("<script>alert(1)</script>").toString("base64"),
        scope: "homework",
        taskId,
      }),
    });
    expect(spoofRes.status).toBe(400);

    // 3. الطالب يرفع صورة حل الواجب -> 201؛ المالك وولي الأمر والمعلم يطّلعون، والغريب يُرفض بـ 403
    const hwUp = await fetch(`${baseUrl}/api/uploads`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${studentToken}`,
      },
      body: JSON.stringify({
        fileName: "solution.png",
        mimeType: "image/png",
        dataBase64: VALID_PNG.toString("base64"),
        scope: "homework",
        taskId,
      }),
    });
    expect(hwUp.status).toBe(201);
    const hwData = (await hwUp.json()) as { fileId: string; url: string };
    expect(hwData.url).toBe(`/api/uploads/${hwData.fileId}`);

    const dlStudent = await fetch(`${baseUrl}${hwData.url}`, { headers: { Authorization: `Bearer ${studentToken}` } });
    expect(dlStudent.status).toBe(200);
    expect(dlStudent.headers.get("x-content-type-options")).toBe("nosniff");

    const dlParent = await fetch(`${baseUrl}${hwData.url}`, { headers: { Authorization: `Bearer ${parentToken}` } });
    expect(dlParent.status).toBe(200);

    const dlTeacher = await fetch(`${baseUrl}${hwData.url}`, { headers: { Authorization: `Bearer ${teacherToken}` } });
    expect(dlTeacher.status).toBe(200);

    const dlOutsider = await fetch(`${baseUrl}${hwData.url}`, { headers: { Authorization: `Bearer ${outsiderToken}` } });
    expect(dlOutsider.status).toBe(403);

    // 4. الطالب لا يمكنه الرفع لمكتبة المادة
    const studentLibUp = await fetch(`${baseUrl}/api/uploads`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${studentToken}`,
      },
      body: JSON.stringify({
        fileName: "summary.pdf",
        mimeType: "application/pdf",
        dataBase64: VALID_PDF.toString("base64"),
        scope: "library",
        schoolId,
      }),
    });
    expect(studentLibUp.status).toBe(403);

    // 5. المعلم يرفع PDF لمكتبة المادة وينشئ مورداً في «مكتبتي» -> الطالب يراه والغريب يُرفض
    const libUp = await fetch(`${baseUrl}/api/uploads`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${teacherToken}`,
      },
      body: JSON.stringify({
        fileName: "ملخص-الخلية.pdf",
        mimeType: "application/pdf",
        dataBase64: VALID_PDF.toString("base64"),
        scope: "library",
        schoolId,
      }),
    });
    expect(libUp.status).toBe(201);
    const libFile = (await libUp.json()) as { fileId: string; url: string };

    const created = await createSubjectResource(teacherUser, {
      schoolId,
      subjectId,
      classId,
      title: "ملخص انقسام الخلية",
      resourceType: "file",
      description: "ملخص شامل للوحدة الثالثة",
      fileId: libFile.fileId,
    });
    expect(created.url).toBe(`/api/uploads/${libFile.fileId}`);

    const studentList = await listSubjectResources(studentUser, { subjectId });
    expect(studentList.some((r) => r.id === created.id && r.url === libFile.url)).toBe(true);

    const libDlStudent = await fetch(`${baseUrl}${libFile.url}`, { headers: { Authorization: `Bearer ${studentToken}` } });
    expect(libDlStudent.status).toBe(200);

    const libDlOutsider = await fetch(`${baseUrl}${libFile.url}`, { headers: { Authorization: `Bearer ${outsiderToken}` } });
    expect(libDlOutsider.status).toBe(403);

    const deleted = await deleteSubjectResource(teacherUser, { resourceId: created.id });
    expect(deleted.deleted).toBe(true);
  });
});

import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import {
  buildPinnedServerPackageJson,
  SERVER_BUILD_PACKAGES,
  SERVER_RUNTIME_PACKAGES,
} from "../scripts/extract-server-package.mjs";
import { isAuthorizedStorageKey } from "../server/_core/storageProxy";
import {
  getParentDashboard,
  recordAndApproveLesson,
  recordStudySession,
  upsertTimetableSlot,
} from "../server/learning-db";
import { getNotificationPool } from "../server/notifications-db";
import { createSchool, createSchoolClass, createSchoolSubject } from "../server/school-db";

const hasTestDb =
  Boolean(process.env.TEST_DATABASE_URL || process.env.POSTGRES_DATABASE_URL) &&
  process.env.PHASE6_TEST_DATABASE_CONFIRM === "I_UNDERSTAND_TEST_DATABASE";

describe("phase 16 (Audit P2): deterministic Docker deps, PWA assets & storageProxy scope", () => {
  it("P2-1: resolves exact pinned server dependency versions from pnpm-lock.yaml without ranges", () => {
    const serverPkg = buildPinnedServerPackageJson(process.cwd());
    const deps = serverPkg.dependencies as Record<string, string>;
    const devDeps = serverPkg.devDependencies as Record<string, string>;
    for (const pkgName of SERVER_RUNTIME_PACKAGES) {
      const ver = deps[pkgName];
      expect(ver, `missing runtime package ${pkgName}`).toBeTruthy();
      expect(ver).toMatch(/^\d+\.\d+\.\d+/);
      expect(ver.startsWith("^") || ver.startsWith("~")).toBe(false);
    }
    for (const pkgName of SERVER_BUILD_PACKAGES) {
      const ver = devDeps[pkgName];
      expect(ver, `missing build package ${pkgName}`).toBeTruthy();
      expect(ver).toMatch(/^\d+\.\d+\.\d+/);
      expect(ver.startsWith("^") || ver.startsWith("~")).toBe(false);
    }
  });

  it("P2-3: enforces strict user/school prefix isolation in storageProxy", async () => {
    const user = { openId: "student-alice" };
    expect(await isAuthorizedStorageKey("users/student-alice/hw/page1.png", user)).toBe(true);
    expect(await isAuthorizedStorageKey("users/student-bob/hw/page1.png", user)).toBe(false);
    expect(await isAuthorizedStorageKey("files/unscoped.pdf", user)).toBe(false);
    expect(await isAuthorizedStorageKey("users/student-alice", user)).toBe(false);
  });

  it("P2-4: ships valid PWA manifest icons (192x192 & 512x512) and API-safe Service Worker", () => {
    const manifestPath = path.join(process.cwd(), "public", "manifest.json");
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as {
      id?: string;
      icons?: { src: string; sizes: string; type: string; purpose?: string }[];
    };
    expect(manifest.id).toBe("/");
    expect(Array.isArray(manifest.icons)).toBe(true);
    expect(manifest.icons?.some((i) => i.sizes === "192x192" && i.src === "/icons/icon-192.png")).toBe(true);
    expect(manifest.icons?.some((i) => i.sizes === "512x512" && i.src === "/icons/icon-512.png")).toBe(true);
    expect(manifest.icons?.some((i) => i.purpose === "maskable")).toBe(true);

    // التحقق من وجود الأيقونات الفعلية وبصمة PNG الصالحة (\x89PNG)
    for (const iconFile of ["icon-192.png", "icon-512.png"]) {
      const buf = fs.readFileSync(path.join(process.cwd(), "public", "icons", iconFile));
      expect(buf.length).toBeGreaterThan(500);
      expect(buf.subarray(0, 4).toString("hex")).toBe("89504e47");
    }

    const swSource = fs.readFileSync(path.join(process.cwd(), "public", "sw.js"), "utf8");
    expect(swSource).toContain('url.pathname.startsWith("/api/")');
    expect(swSource).toContain('url.pathname.startsWith("/manus-storage/")');
    expect(swSource).toContain("أنت غير متصل بالإنترنت");
  });
});

describe.skipIf(!hasTestDb)("phase 16 (Audit P2): timetable overlap detection & batched parent dashboard (PostgreSQL)", () => {
  const stamp = Date.now();
  const adminUser = { openId: `p16-admin-${stamp}`, name: "مدير P16", email: `p16-a-${stamp}@test.local` };
  const teacher1 = { openId: `p16-t1-${stamp}`, name: "معلم أول P16", email: `p16-t1-${stamp}@test.local` };
  const teacher2 = { openId: `p16-t2-${stamp}`, name: "معلم ثانٍ P16", email: `p16-t2-${stamp}@test.local` };
  const parentUser = { openId: `p16-parent-${stamp}`, name: "ولي أمر P16", email: `p16-p-${stamp}@test.local` };
  const child1 = { openId: `p16-c1-${stamp}`, name: "الابن الأول P16", email: `p16-c1-${stamp}@test.local` };
  const child2 = { openId: `p16-c2-${stamp}`, name: "الابن الثاني P16", email: `p16-c2-${stamp}@test.local` };

  let schoolId = "";
  let classAId = "";
  let classBId = "";
  let subjectId = "";
  let child1DbId = "";
  let child2DbId = "";
  let parentDbId = "";

  beforeAll(async () => {
    const pool = getNotificationPool();
    const school = await createSchool(adminUser, {
      name: "مدرسة P16",
      code: `p16-school-${stamp}`,
    });
    schoolId = school.id;

    const addRoleUser = async (
      u: { openId: string; name: string; email: string },
      role: "teacher" | "student" | "parent",
    ) => {
      const r = await pool.query<{ id: string }>(
        `INSERT INTO app_users (open_id, name, email) VALUES ($1, $2, $3) RETURNING id`,
        [u.openId, u.name, u.email],
      );
      await pool.query(
        `INSERT INTO school_memberships (school_id, user_id, role, active) VALUES ($1, $2, $3::app_role, true)`,
        [schoolId, r.rows[0].id, role],
      );
      return r.rows[0].id;
    };

    await addRoleUser(teacher1, "teacher");
    await addRoleUser(teacher2, "teacher");
    parentDbId = await addRoleUser(parentUser, "parent");
    child1DbId = await addRoleUser(child1, "student");
    child2DbId = await addRoleUser(child2, "student");

    const clsA = await createSchoolClass(adminUser, { schoolId, name: "ثالث ثانوي أ", grade: "3" });
    const clsB = await createSchoolClass(adminUser, { schoolId, name: "ثالث ثانوي ب", grade: "3" });
    classAId = clsA.id;
    classBId = clsB.id;

    await pool.query(`INSERT INTO class_members (class_id, student_id) VALUES ($1, $2), ($3, $4)`, [
      classAId,
      child1DbId,
      classBId,
      child2DbId,
    ]);
    await pool.query(
      `INSERT INTO parent_student_links (parent_id, student_id, relationship, is_primary)
       VALUES ($1, $2, 'أب', true), ($1, $3, 'أب', false)`,
      [parentDbId, child1DbId, child2DbId],
    );

    const subj = await createSchoolSubject(adminUser, { schoolId, name: "الرياضيات", color: "#1D5FAF" });
    subjectId = subj.id;
  });

  afterAll(async () => {
    const pool = getNotificationPool();
    if (schoolId) {
      await pool.query(`DELETE FROM schools WHERE id = $1`, [schoolId]);
    }
    await pool.query(`DELETE FROM app_users WHERE open_id = ANY($1::text[])`, [
      [adminUser.openId, teacher1.openId, teacher2.openId, parentUser.openId, child1.openId, child2.openId],
    ]);
  });

  it("P2-5: rejects overlapping timetable time windows for same teacher or same class, allows back-to-back", async () => {
    // الحصة الأولى للصف أ: 08:00 - 09:00 للمعلم 1
    const slotA1 = await upsertTimetableSlot(adminUser, {
      schoolId,
      classId: classAId,
      subjectId,
      teacherOpenId: teacher1.openId,
      dayOfWeek: 0,
      periodNumber: 1,
      startTime: "08:00",
      endTime: "09:00",
    });
    expect(slotA1.id).toBeTruthy();

    // تعارض زمني للمعلم 1 في صف آخر برقم حصة مختلف (08:30 - 09:15 تتداخل مع 08:00 - 09:00)
    await expect(
      upsertTimetableSlot(adminUser, {
        schoolId,
        classId: classBId,
        subjectId,
        teacherOpenId: teacher1.openId,
        dayOfWeek: 0,
        periodNumber: 2,
        startTime: "08:30",
        endTime: "09:15",
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });

    // تعارض زمني لنفس الصف أ مع معلم ثانٍ برقم حصة مختلف (08:30 - 09:15)
    await expect(
      upsertTimetableSlot(adminUser, {
        schoolId,
        classId: classAId,
        subjectId,
        teacherOpenId: teacher2.openId,
        dayOfWeek: 0,
        periodNumber: 2,
        startTime: "08:30",
        endTime: "09:15",
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });

    // حصة متتالية تماماً بدون تداخل (09:00 - 09:45) يجب أن تُقبل
    const slotB2 = await upsertTimetableSlot(adminUser, {
      schoolId,
      classId: classBId,
      subjectId,
      teacherOpenId: teacher1.openId,
      dayOfWeek: 0,
      periodNumber: 2,
      startTime: "09:00",
      endTime: "09:45",
    });
    expect(slotB2.id).toBeTruthy();

    // التحقق من صلاحية storageProxy لعزل المدرسة
    expect(await isAuthorizedStorageKey(`schools/${schoolId}/notes/ch1.pdf`, teacher1)).toBe(true);
    expect(await isAuthorizedStorageKey("schools/00000000-0000-0000-0000-000000000000/notes/ch1.pdf", teacher1)).toBe(
      false,
    );
  });

  it("P2-6: loads multi-child parent dashboard with constant batched queries (zero N+1)", async () => {
    const pool = getNotificationPool();
    // إنشاء حصتين في نفس اليوم (الأحد 2026-12-13) للابنين وتسجيل درس وجلسة مذاكرة
    const todaySunday = "2026-12-13";
    const slotRows = await pool.query<{ id: string; classId: string }>(
      `SELECT id, class_id AS "classId" FROM timetable_slots WHERE school_id = $1 AND active = true ORDER BY period_number`,
      [schoolId],
    );
    const slotA = slotRows.rows.find((r) => r.classId === classAId);
    const slotB = slotRows.rows.find((r) => r.classId === classBId);
    expect(slotA && slotB).toBeTruthy();

    const approvedA = await recordAndApproveLesson(teacher1, {
      slotId: slotA!.id,
      lessonDate: todaySunday,
      lessonTitle: "النهايات والاتصال",
      lessonTopic: "حساب النهايات",
      approve: true,
      enableCumulativeReview: false,
    });
    await recordAndApproveLesson(teacher1, {
      slotId: slotB!.id,
      lessonDate: todaySunday,
      lessonTitle: "الاشتقاق",
      lessonTopic: "قواعد المشتقات",
      approve: true,
      enableCumulativeReview: false,
    });

    await recordStudySession(child1, {
      taskId: approvedA.primaryTaskId!,
      startedAt: new Date(`${todaySunday}T12:00:00Z`),
      endedAt: new Date(`${todaySunday}T12:25:00Z`),
      durationSeconds: 1500,
      markCompleted: true,
    });

    // قياس عدد استعلامات SQL الفعلية أثناء استدعاء getParentDashboard لابنين
    const querySpy = vi.spyOn(pool, "query");
    const dashboard = await getParentDashboard(parentUser, { date: todaySunday });
    const queryCount = querySpy.mock.calls.length;
    querySpy.mockRestore();

    expect(dashboard.children).toHaveLength(2);
    const c1Data = dashboard.children.find((c) => c.studentId === child1DbId);
    const c2Data = dashboard.children.find((c) => c.studentId === child2DbId);
    expect(c1Data?.completedTasks).toBeGreaterThanOrEqual(1);
    expect(c1Data?.todayLessons.some((l) => l.lessonTitle === "النهايات والاتصال")).toBe(true);
    expect(c2Data?.totalTasks).toBeGreaterThanOrEqual(1);
    expect(c2Data?.todayLessons.some((l) => l.lessonTitle === "الاشتقاق")).toBe(true);

    // 1 (ensureUser lookup) + 1 (children) + 4 (batched study/tasks/lessons/attendance) <= 7 استعلامات ثابتة مهما زاد عدد الأبناء
    expect(queryCount).toBeLessThanOrEqual(7);
  });
});

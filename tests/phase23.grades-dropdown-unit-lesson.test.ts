import { createSchool } from "../server/school-db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { User } from "../drizzle/postgres-schema";
import { appRouter } from "../server/routers";
import { getNotificationPool } from "../server/notifications-db";
import {
  CLASS_SECTIONS,
  DEFAULT_SCHOOL_SUBJECTS,
  SCHOOL_GRADE_LEVELS,
  formatClassDisplayName,
  formatLessonMetaLabel,
} from "../shared/learning";

const hasTestDb =
  Boolean(process.env.TEST_DATABASE_URL || process.env.POSTGRES_DATABASE_URL) &&
  process.env.PHASE6_TEST_DATABASE_CONFIRM === "I_UNDERSTAND_TEST_DATABASE";

function makeCaller(user: { id: string; openId: string; name: string; email: string }) {
  const now = new Date();
  const fullUser: User = {
    id: user.id,
    openId: user.openId,
    name: user.name,
    email: user.email,
    loginMethod: "password",
    role: "user",
    avatarUrl: null,
    dailyStudyGoalMinutes: 120,
    sessionValidAfter: null,
    createdAt: now,
    updatedAt: now,
    lastSignedIn: now,
  };
  return appRouter.createCaller({
    req: { headers: {}, protocol: "http", hostname: "localhost" } as never,
    res: { clearCookie: () => undefined } as never,
    user: fullUser,
  });
}

describe("phase 23: grades (Basic 1-9, Secondary 1-3), sections (أ-ز), subjects list, and unit/lesson metadata", () => {
  it("defines all 12 school grade levels, 7 sections (أ-ز), default subjects, and formatting helpers", () => {
    expect(SCHOOL_GRADE_LEVELS).toHaveLength(12);
    expect(SCHOOL_GRADE_LEVELS[0].label).toBe("الصف الأول الأساسي");
    expect(SCHOOL_GRADE_LEVELS[8].label).toBe("الصف التاسع الأساسي");
    expect(SCHOOL_GRADE_LEVELS[9].label).toBe("الصف الأول الثانوي");
    expect(SCHOOL_GRADE_LEVELS[11].label).toBe("الصف الثالث الثانوي");

    expect(Array.from(CLASS_SECTIONS)).toEqual(["أ", "ب", "ج", "د", "ه", "و", "ز"]);
    expect(DEFAULT_SCHOOL_SUBJECTS.length).toBeGreaterThanOrEqual(10);

    expect(formatClassDisplayName("الصف التاسع الأساسي", "ز")).toBe("الصف التاسع الأساسي - الشعبة ز");
    expect(
      formatLessonMetaLabel({
        unitNumber: "2",
        unitName: "الميكانيكا",
        lessonNumber: "4",
        lessonTitle: "قوانين الحركة",
      }),
    ).toBe("الوحدة 2: الميكانيكا · الدرس 4: قوانين الحركة");
  });
});

describe.skipIf(!hasTestDb)(
  "phase 23: PostgreSQL persistence of unitNumber, lessonNumber, and lessonTitle across tasks & lessons",
  () => {
    const stamp = Date.now();
    const admin = { id: "", openId: `p23-admin-${stamp}`, name: "مدير P23", email: `p23-a-${stamp}@test.local` };
    const teacher = { id: "", openId: `p23-teacher-${stamp}`, name: "معلم P23", email: `p23-t-${stamp}@test.local` };
    const student = { id: "", openId: `p23-student-${stamp}`, name: "طالب P23", email: `p23-s-${stamp}@test.local` };

    let schoolId = "";
    const lessonDate = new Date().toISOString().slice(0, 10);
    const lessonDayOfWeek = new Date(`${lessonDate}T12:00:00Z`).getUTCDay();

    beforeAll(async () => {
      const pool = getNotificationPool();
      for (const u of [admin, teacher, student]) {
        const res = await pool.query<{ id: string }>(
          `INSERT INTO app_users (open_id, name, email) VALUES ($1, $2, $3) RETURNING id`,
          [u.openId, u.name, u.email],
        );
        u.id = res.rows[0].id;
      }
    });

    afterAll(async () => {
      const pool = getNotificationPool();
      if (schoolId) await pool.query(`DELETE FROM schools WHERE id = $1`, [schoolId]);
      await pool.query(`DELETE FROM app_users WHERE open_id = ANY($1::text[])`, [
        [admin.openId, teacher.openId, student.openId],
      ]);
    });

    it("stores and returns unitNumber, lessonNumber, and lessonTitle on manual tasks, updates, and approved timetable lessons", async () => {
      const pool = getNotificationPool();
      const adminCaller = makeCaller(admin);
      const teacherCaller = makeCaller(teacher);
      const studentCaller = makeCaller(student);

      const school = await createSchool(admin, {
        name: `مدرسة الصفوف الكاملة ${stamp}`,
        code: `p23-${stamp}`,
      });
      schoolId = school.id;

      const cls = await adminCaller.school.createClass({
        schoolId,
        name: formatClassDisplayName("الصف التاسع الأساسي", "ز"),
        grade: "الصف التاسع الأساسي",
        section: "ز",
      });
      const subj = await adminCaller.school.createSubject({
        schoolId,
        name: "الكيمياء",
        color: "#7C3AED",
      });

      await pool.query(
        `INSERT INTO school_memberships (school_id, user_id, role, active)
         VALUES ($1, $2, 'teacher'::app_role, true), ($1, $3, 'student'::app_role, true)`,
        [schoolId, teacher.id, student.id],
      );
      await pool.query(`INSERT INTO class_members (class_id, student_id) VALUES ($1, $2)`, [cls.id, student.id]);
      await pool.query(
        `INSERT INTO teaching_assignments (teacher_id, class_id, subject_id, active) VALUES ($1, $2, $3, true)`,
        [teacher.id, cls.id, subj.id],
      );

      // 1. إنشاء مهمة مباشرة برقم الوحدة ورقم الدرس واسم الدرس
      const createdTask = await teacherCaller.tasks.create({
        schoolId,
        classId: cls.id,
        subjectId: subj.id,
        title: "حل تمارين الروابط الكيميائية",
        type: "واجب",
        unitNumber: "2",
        lessonNumber: "4",
        lessonTitle: "الروابط الأيونية والتساهمية",
        studentIds: [student.openId],
      });
      expect(createdTask.unitNumber).toBe("2");
      expect(createdTask.lessonNumber).toBe("4");
      expect(createdTask.lessonTitle).toBe("الروابط الأيونية والتساهمية");

      // تحديث رقم الدرس واسم الدرس
      const updatedTask = await teacherCaller.tasks.update({
        taskId: createdTask.id,
        lessonNumber: "5",
        lessonTitle: "الرابطة الفلزية",
      });
      expect(updatedTask.lessonNumber).toBe("5");
      expect(updatedTask.lessonTitle).toBe("الرابطة الفلزية");

      // 2. تسجيل واعتماد درس حصة برقم الوحدة ورقم الدرس واسم الدرس → يتوارث تلقائياً للمهام
      const slot = await adminCaller.learning.upsertTimetableSlot({
        schoolId,
        classId: cls.id,
        subjectId: subj.id,
        teacherOpenId: teacher.openId,
        dayOfWeek: lessonDayOfWeek,
        periodNumber: 2,
        startTime: "09:00",
        endTime: "09:45",
      });

      const approved = await teacherCaller.learning.recordAndApproveLesson({
        slotId: slot.id,
        lessonDate,
        unitNumber: "3",
        unitName: "المحاليل",
        lessonNumber: "1",
        lessonTitle: "الذوبانية والتركيز",
        lessonTopic: "حساب المولارية",
        approve: true,
        enableCumulativeReview: true,
      });
      expect(approved.primaryTaskId).toBeTruthy();

      const tt = await studentCaller.learning.todayTimetable({ date: lessonDate, asRole: "student" });
      const ttSlot = tt.slots.find((s) => s.slotId === slot.id);
      expect(ttSlot?.unitNumber).toBe("3");
      expect(ttSlot?.lessonNumber).toBe("1");
      expect(ttSlot?.lessonTitle).toBe("الذوبانية والتركيز");

      const studentTasks = await studentCaller.tasks.myTasks({ schoolId, asRole: "student" });
      const manualRow = studentTasks.find((t) => t.id === createdTask.id);
      const lessonRow = studentTasks.find((t) => t.id === approved.primaryTaskId);
      expect(manualRow?.unitNumber).toBe("2");
      expect(manualRow?.lessonNumber).toBe("5");
      expect(manualRow?.lessonTitle).toBe("الرابطة الفلزية");
      expect(lessonRow?.unitNumber).toBe("3");
      expect(lessonRow?.lessonNumber).toBe("1");
      expect(lessonRow?.lessonTitle).toBe("الذوبانية والتركيز");
    }, 45_000);
  },
);

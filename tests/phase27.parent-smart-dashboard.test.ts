import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { User } from "../drizzle/postgres-schema";
import { getNotificationPool } from "../server/notifications-db";
import { appRouter } from "../server/routers";
import {
  buildParentGuidanceInsights,
  buildParentSubjectReport,
  classifyAchievementLevel,
  summarizeParentWeeklyTrend,
} from "../shared/parent-dashboard";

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
    dailyStudyGoalMinutes: 90,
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

describe("phase 27: Smart Parent Dashboard analytics engine unit checks", () => {
  it("classifies achievement tiers and builds unified subject mastery table", () => {
    expect(classifyAchievementLevel(95).label).toBe("ممتاز");
    expect(classifyAchievementLevel(84).label).toBe("جيد جداً");
    expect(classifyAchievementLevel(74).label).toBe("جيد");
    expect(classifyAchievementLevel(60).label).toBe("يحتاج إلى تحسين");

    const rows = buildParentSubjectReport(
      [
        { subjectName: "الفيزياء", status: "completed", isOverdue: false },
        { subjectName: "الرياضيات", status: "not_started", isOverdue: true },
      ],
      [
        { subjectName: "الفيزياء", percent: 90, status: "graded" },
        { subjectName: "الرياضيات", percent: 65, status: "graded" },
      ],
    );
    expect(rows[0].subjectName).toBe("الفيزياء");
    expect(rows[0].achievement.label).toBe("ممتاز");
    expect(rows[1].subjectName).toBe("الرياضيات");
    expect(rows[1].achievement.label).toBe("يحتاج إلى تحسين");
  });

  it("computes 4-week trend direction and actionable home guidance", () => {
    const trend = summarizeParentWeeklyTrend([
      { weekIndex: 0, label: "الأسبوع الحالي", completedTasks: 8, totalTasks: 10, completionRate: 80, studiedMinutes: 240 },
      { weekIndex: 1, label: "الأسبوع الماضي", completedTasks: 6, totalTasks: 10, completionRate: 60, studiedMinutes: 180 },
      { weekIndex: 2, label: "قبل أسبوعين", completedTasks: 5, totalTasks: 10, completionRate: 50, studiedMinutes: 150 },
      { weekIndex: 3, label: "قبل 3 أسابيع", completedTasks: 4, totalTasks: 10, completionRate: 40, studiedMinutes: 120 },
    ]);
    expect(trend.direction).toBe("up");
    expect(trend.deltaRate).toBe(20);

    const insights = buildParentGuidanceInsights({
      studentName: "أحمد",
      subjectReport: [
        {
          subjectName: "الأحياء",
          totalTasks: 4,
          completedTasks: 4,
          overdueCount: 0,
          taskRate: 100,
          examCount: 1,
          examAvg: 95,
          combinedScore: 97,
          achievement: classifyAchievementLevel(97),
        },
        {
          subjectName: "الرياضيات",
          totalTasks: 4,
          completedTasks: 2,
          overdueCount: 1,
          taskRate: 50,
          examCount: 1,
          examAvg: 65,
          combinedScore: 59,
          achievement: classifyAchievementLevel(59),
        },
      ],
      overdueTasksCount: 1,
      returnedForRevisionCount: 1,
      recentAbsences: 1,
      recentLates: 0,
      studiedMinutesToday: 95,
      dailyStudyGoalMinutes: 90,
      trendDirection: "up",
      trendDelta: 20,
    });
    expect(insights.strengths.length).toBeGreaterThanOrEqual(2);
    expect(insights.attentionItems.length).toBeGreaterThanOrEqual(3);
    expect(insights.homeTips.length).toBeGreaterThanOrEqual(1);
  });
});

describe.runIf(hasTestDb)("phase 27: Smart Parent Dashboard PostgreSQL integration & strict child isolation", () => {
  const stamp = `p27-${Date.now().toString(36)}`;
  let schoolId = "";
  let classId = "";
  let subjectId = "";
  let teacher = { id: "", openId: `t-${stamp}`, name: "أ. معلم الفيزياء", email: `t-${stamp}@test.local` };
  let student = { id: "", openId: `s-${stamp}`, name: "الطالب عمر", email: `s-${stamp}@test.local` };
  let otherStudent = { id: "", openId: `s2-${stamp}`, name: "طالب غير مرتبط", email: `s2-${stamp}@test.local` };
  let parent = { id: "", openId: `p-${stamp}`, name: "ولي أمر عمر", email: `p-${stamp}@test.local` };

  beforeAll(async () => {
    const pool = getNotificationPool();
    const sRes = await pool.query<{ id: string }>(
      `INSERT INTO schools (name, code) VALUES ($1, $2) RETURNING id`,
      [`مدرسة ولي الأمر ${stamp}`, `p27-${stamp}`],
    );
    schoolId = sRes.rows[0].id;

    const addUser = async (u: typeof teacher, role: "teacher" | "student" | "parent") => {
      const r = await pool.query<{ id: string }>(
        `INSERT INTO app_users (open_id, name, email, login_method) VALUES ($1, $2, $3, 'password') RETURNING id`,
        [u.openId, u.name, u.email],
      );
      u.id = r.rows[0].id;
      await pool.query(
        `INSERT INTO school_memberships (school_id, user_id, role, active) VALUES ($1, $2, $3, true)`,
        [schoolId, u.id, role],
      );
    };

    await addUser(teacher, "teacher");
    await addUser(student, "student");
    await addUser(otherStudent, "student");
    await addUser(parent, "parent");

    const clsRes = await pool.query<{ id: string }>(
      `INSERT INTO classes (school_id, name, grade, section) VALUES ($1, 'الصف الثالث الثانوي', 'الصف الثالث الثانوي', 'ب') RETURNING id`,
      [schoolId],
    );
    classId = clsRes.rows[0].id;

    const subRes = await pool.query<{ id: string }>(
      `INSERT INTO subjects (school_id, name, color) VALUES ($1, 'الكيمياء', '#7C3AED') RETURNING id`,
      [schoolId],
    );
    subjectId = subRes.rows[0].id;

    await pool.query(`INSERT INTO class_members (class_id, student_id) VALUES ($1, $2), ($1, $3)`, [
      classId,
      student.id,
      otherStudent.id,
    ]);
    await pool.query(
      `INSERT INTO teaching_assignments (teacher_id, class_id, subject_id, active) VALUES ($1, $2, $3, true)`,
      [teacher.id, classId, subjectId],
    );
    await pool.query(
      `INSERT INTO parent_student_links (parent_id, student_id, relationship, is_primary) VALUES ($1, $2, 'أب', true)`,
      [parent.id, student.id],
    );
  });

  afterAll(async () => {
    const pool = getNotificationPool();
    if (schoolId) await pool.query(`DELETE FROM schools WHERE id = $1`, [schoolId]);
    const ids = [teacher.id, student.id, otherStudent.id, parent.id].filter(Boolean);
    if (ids.length) await pool.query(`DELETE FROM app_users WHERE id = ANY($1::uuid[])`, [ids]);
  });

  it("shows only linked child published tasks, teacher notes, exam scores & weekly trend (zero drafts or unrelated students)", async () => {
    const teacherCaller = makeCaller(teacher);
    const studentCaller = makeCaller(student);
    const parentCaller = makeCaller(parent);

    // مسودة المعلم يجب ألا تظهر لولي الأمر
    await teacherCaller.tasks.create({
      schoolId,
      classId,
      subjectId,
      title: "مسودة سرية لا تظهر",
      type: "واجب",
      publishStatus: "draft",
      studentIds: [student.openId],
    });

    // مهمة منشورة + تقييم وملاحظة من المعلم
    const pubTask = await teacherCaller.tasks.create({
      schoolId,
      classId,
      subjectId,
      title: "واجب الروابط الكيميائية",
      type: "واجب",
      publishStatus: "published",
      executionDate: "2026-12-18",
      maxScore: 10,
      studentIds: [student.openId, otherStudent.openId],
    });
    await studentCaller.tasks.updateProgress({ taskId: pubTask.id, status: "completed", minutesSpent: 25 });
    await teacherCaller.learning.addTeacherFeedback({
      taskId: pubTask.id,
      studentId: student.id,
      feedback: "أداء رائع ومنظم يا عمر!",
      score: 10,
      returnForRevision: false,
    });

    const dash = await parentCaller.learning.parentDashboard({ date: "2026-12-18" });
    expect(dash.children.length).toBe(1);
    const child = dash.children[0];
    expect(child.studentId).toBe(student.id);
    expect(child.tasks.some((t) => t.title === "مسودة سرية لا تظهر")).toBe(false);
    expect(child.tasks.some((t) => t.title === "واجب الروابط الكيميائية")).toBe(true);
    expect(child.teacherNotes.length).toBeGreaterThanOrEqual(1);
    expect(child.teacherNotes[0].feedback).toContain("أداء رائع");
    expect(child.subjectReport.length).toBe(1);
    expect(child.subjectReport[0].subjectName).toBe("الكيمياء");
    expect(child.subjectReport[0].achievement.label).toBe("ممتاز");
    expect(child.weeklyTrend.points.length).toBe(4);
  }, 30_000);
});

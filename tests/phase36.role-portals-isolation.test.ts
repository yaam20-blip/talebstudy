import { describe, expect, it } from "vitest";
import { isValidUserRole, ROLE_PORTALS, ROLE_PORTAL_ORDER } from "../shared/role-portals";

describe("phase 36: Dedicated Independent Portals (Student, Teacher, Parent, School Admin)", () => {
  it("defines 4 distinct portals with unique names, accents, icons, and strictly scoped navigation", () => {
    expect(ROLE_PORTAL_ORDER).toEqual(["student", "teacher", "parent", "admin"]);

    const names = new Set(ROLE_PORTAL_ORDER.map((r) => ROLE_PORTALS[r].portalName));
    const accents = new Set(ROLE_PORTAL_ORDER.map((r) => ROLE_PORTALS[r].accent));
    expect(names.size).toBe(4);
    expect(accents.size).toBe(4);

    // بوابة الطالب تضم 5 تبويبات أساسية مريحة للهاتف وكافة أقسامها في القائمة الجانبية بدون لوحة إدارة المدرسة
    expect(ROLE_PORTALS.student.allowedTabs).toEqual(["index", "subjects", "ai-tutor", "live", "exams"]);
    const studentHrefs = ROLE_PORTALS.student.sidebarGroups.flatMap((g) => g.items.map((i) => i.href));
    expect(studentHrefs).toContain("/planner");
    expect(studentHrefs).toContain("/progress");
    expect(studentHrefs).toContain("/ai-tutor");
    expect(studentHrefs).toContain("/live");
    expect(ROLE_PORTALS.student.allowedTabs).not.toContain("admin");

    // بوابة المعلم مستقلة: تضم الفصول المباشرة والاختبارات والمواد بدون خطة الطالب أو المعلم الذكي للطالب
    expect(ROLE_PORTALS.teacher.allowedTabs).toContain("live");
    expect(ROLE_PORTALS.teacher.allowedTabs).toContain("exams");
    expect(ROLE_PORTALS.teacher.allowedTabs).not.toContain("ai-tutor");
    expect(ROLE_PORTALS.teacher.allowedTabs).not.toContain("planner");
    expect(ROLE_PORTALS.teacher.allowedTabs).not.toContain("admin");

    // بوابة ولي الأمر صافية ومستقلة لمتابعة الأبناء دون تشتيت
    expect(ROLE_PORTALS.parent.allowedTabs).toEqual(["index", "settings"]);
    const parentHrefs = ROLE_PORTALS.parent.sidebarGroups.flatMap((g) => g.items.map((i) => i.href));
    expect(parentHrefs).toEqual(["/", "/notifications", "/settings"]);

    // بوابة إدارة المدرسة مستقلة وتضم لوحة الإدارة والفصول المباشرة بدون أدوات الطالب
    expect(ROLE_PORTALS.admin.allowedTabs).toContain("admin");
    expect(ROLE_PORTALS.admin.allowedTabs).toContain("live");
    expect(ROLE_PORTALS.admin.allowedTabs).not.toContain("ai-tutor");
    expect(ROLE_PORTALS.admin.allowedTabs).not.toContain("planner");

    expect(isValidUserRole("teacher")).toBe(true);
    expect(isValidUserRole("unknown")).toBe(false);
  });
});

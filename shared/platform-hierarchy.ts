import type { RbacAction, RbacModule, RbacPermissionMatrix } from "./user-management";
import { hasRbacPermission, RBAC_MODULES } from "./user-management";

/* ============================================================================
 * الهيكل الإداري الهرمي (4 مستويات × 20 دوراً متكاملاً)
 * التسلسل المعماري المعتمد:
 * مالك النظام ← مدير المنصة ← مدير المدرسة ← الإداريون والمعلمون ← الطلاب وأولياء الأمور
 * مع مسارات إشراف ودعم فني وأمان مستقلة وتفويض صلاحيات لا يتجاوز نطاق المفوِّض.
 * ========================================================================== */

export type HierarchyTier = 1 | 2 | 3 | 4;

export type PlatformRole =
  | "system_owner"
  | "platform_super_admin"
  | "platform_deputy"
  | "operations_manager"
  | "support_manager"
  | "security_officer";

export type SchoolAdminRole =
  | "principal"
  | "vice_principal"
  | "academic_supervisor"
  | "school_sys_admin"
  | "student_affairs"
  | "teacher_affairs"
  | "exams_officer"
  | "reports_officer";

export type EducationalStaffRole =
  | "teacher"
  | "department_head"
  | "student_counselor"
  | "librarian";

export type EndUserRole = "student" | "parent";

export type HierarchicalRoleId =
  | PlatformRole
  | SchoolAdminRole
  | EducationalStaffRole
  | EndUserRole;

export type AccessScopeType = "platform" | "school" | "department" | "class";

export type PlatformCapability =
  | "manage_platform_admins"
  | "manage_platform_settings"
  | "manage_subscriptions"
  | "manage_schools"
  | "create_principals"
  | "monitor_operations"
  | "support_users"
  | "security_audit"
  | "revoke_any_session";

export type RoleDefinition = {
  id: HierarchicalRoleId;
  tier: HierarchyTier;
  tierLabel: string;
  label: string;
  englishName: string;
  description: string;
  defaultScope: AccessScopeType;
  sensitive: boolean;
  independentTrack?: "oversight" | "support" | "security";
};

export const PLATFORM_ROLES: PlatformRole[] = [
  "system_owner",
  "platform_super_admin",
  "platform_deputy",
  "operations_manager",
  "support_manager",
  "security_officer",
];

export const SCHOOL_ADMIN_ROLES: SchoolAdminRole[] = [
  "principal",
  "vice_principal",
  "academic_supervisor",
  "school_sys_admin",
  "student_affairs",
  "teacher_affairs",
  "exams_officer",
  "reports_officer",
];

export const EDUCATIONAL_STAFF_ROLES: EducationalStaffRole[] = [
  "teacher",
  "department_head",
  "student_counselor",
  "librarian",
];

export const END_USER_ROLES: EndUserRole[] = ["student", "parent"];

export const HIERARCHY_ROLE_DEFINITIONS: Record<HierarchicalRoleId, RoleDefinition> = {
  // المستوى الأول: إدارة المنصة
  system_owner: {
    id: "system_owner",
    tier: 1,
    tierLabel: "إدارة المنصة",
    label: "مالك النظام",
    englishName: "System Owner",
    description: "السلطة العليا لإدارة المنصة ومديريها والمدارس والاشتراكات والإعدادات العامة والأمان.",
    defaultScope: "platform",
    sensitive: true,
  },
  platform_super_admin: {
    id: "platform_super_admin",
    tier: 1,
    tierLabel: "إدارة المنصة",
    label: "مدير المنصة",
    englishName: "Platform Super Admin",
    description: "إدارة المدارس وتعيين مديريها ومراقبة الخدمات والمستخدمين والأنشطة التشغيلية.",
    defaultScope: "platform",
    sensitive: true,
  },
  platform_deputy: {
    id: "platform_deputy",
    tier: 1,
    tierLabel: "إدارة المنصة",
    label: "نائب مدير المنصة",
    englishName: "Platform Deputy",
    description: "مساندة مدير المنصة في متابعة المدارس وتعيين مديري المدارس وتشغيل الخدمات.",
    defaultScope: "platform",
    sensitive: true,
  },
  operations_manager: {
    id: "operations_manager",
    tier: 1,
    tierLabel: "إدارة المنصة",
    label: "مدير العمليات",
    englishName: "Operations Manager",
    description: "متابعة التشغيل اليومي للمدارس وحالة التفعيل وسعة الطلاب والخدمات.",
    defaultScope: "platform",
    sensitive: true,
    independentTrack: "oversight",
  },
  support_manager: {
    id: "support_manager",
    tier: 1,
    tierLabel: "إدارة المنصة",
    label: "مدير الدعم الفني",
    englishName: "Support Manager",
    description: "مسار دعم فني مستقل لمساعدة المدارس والمستخدمين وحل مشكلات الحسابات.",
    defaultScope: "platform",
    sensitive: true,
    independentTrack: "support",
  },
  security_officer: {
    id: "security_officer",
    tier: 1,
    tierLabel: "إدارة المنصة",
    label: "مسؤول الأمان",
    englishName: "Security Officer",
    description: "مسار رقابة أمني مستقل لمراجعة سجلات العمليات وإدارة الجلسات والمصادقة متعددة العوامل.",
    defaultScope: "platform",
    sensitive: true,
    independentTrack: "security",
  },

  // المستوى الثاني: إدارة المدارس (مقيدة بمدرستها فقط — Multi-Tenant Isolation)
  principal: {
    id: "principal",
    tier: 2,
    tierLabel: "إدارة المدرسة",
    label: "مدير المدرسة",
    englishName: "School Principal",
    description: "القيادة العليا داخل المدرسة وإدارة الكوادر والطلاب والصلاحيات ضمن مدرسته فقط.",
    defaultScope: "school",
    sensitive: true,
  },
  vice_principal: {
    id: "vice_principal",
    tier: 2,
    tierLabel: "إدارة المدرسة",
    label: "نائب مدير المدرسة",
    englishName: "Vice Principal",
    description: "معاونة مدير المدرسة في الإشراف اليومي ومتابعة المعلمين والطلاب.",
    defaultScope: "school",
    sensitive: true,
  },
  academic_supervisor: {
    id: "academic_supervisor",
    tier: 2,
    tierLabel: "إدارة المدرسة",
    label: "المشرف الأكاديمي",
    englishName: "Academic Supervisor",
    description: "الإشراف على تنفيذ المناهج وجودة الدروس والخطط الدراسية والاختبارات.",
    defaultScope: "school",
    sensitive: false,
    independentTrack: "oversight",
  },
  school_sys_admin: {
    id: "school_sys_admin",
    tier: 2,
    tierLabel: "إدارة المدرسة",
    label: "مسؤول النظام المدرسي",
    englishName: "School System Admin",
    description: "إدارة الحسابات المدرسية والصفوف والجداول التقنية داخل مدرسته فقط.",
    defaultScope: "school",
    sensitive: true,
  },
  student_affairs: {
    id: "student_affairs",
    tier: 2,
    tierLabel: "إدارة المدرسة",
    label: "مسؤول شؤون الطلاب",
    englishName: "Student Affairs Officer",
    description: "تسجيل الطلاب وتوزيعهم على الشعب ومتابعة الحضور والربط بأولياء الأمور.",
    defaultScope: "school",
    sensitive: false,
  },
  teacher_affairs: {
    id: "teacher_affairs",
    tier: 2,
    tierLabel: "إدارة المدرسة",
    label: "مسؤول شؤون المعلمين",
    englishName: "Teacher Affairs Officer",
    description: "إدارة ملفات المعلمين وتوزيع المواد والأنصبة ومتابعة تنفيذ الحصص.",
    defaultScope: "school",
    sensitive: false,
  },
  exams_officer: {
    id: "exams_officer",
    tier: 2,
    tierLabel: "إدارة المدرسة",
    label: "مسؤول الاختبارات",
    englishName: "Exams Officer",
    description: "إدارة جداول الاختبارات ومراجعة الدرجات واعتماد النتائج داخل المدرسة.",
    defaultScope: "school",
    sensitive: false,
  },
  reports_officer: {
    id: "reports_officer",
    tier: 2,
    tierLabel: "إدارة المدرسة",
    label: "مسؤول التقارير",
    englishName: "Reports Officer",
    description: "إعداد وتصدير التقارير الدورية والتحليلية لأداء الفصول والمناهج.",
    defaultScope: "school",
    sensitive: false,
  },

  // المستوى الثالث: الكادر التعليمي
  teacher: {
    id: "teacher",
    tier: 3,
    tierLabel: "الكادر التعليمي",
    label: "المعلم",
    englishName: "Teacher",
    description: "تدريس الحصص وتسجيل الدروس وإنشاء الواجبات والاختبارات وتقييم الطلاب.",
    defaultScope: "class",
    sensitive: false,
  },
  department_head: {
    id: "department_head",
    tier: 3,
    tierLabel: "الكادر التعليمي",
    label: "رئيس القسم",
    englishName: "Department Head",
    description: "الإشراف على معلمي القسم ومراجعة خطط المادة والاختبارات.",
    defaultScope: "department",
    sensitive: false,
  },
  student_counselor: {
    id: "student_counselor",
    tier: 3,
    tierLabel: "الكادر التعليمي",
    label: "المرشد الطلابي",
    englishName: "Student Counselor",
    description: "متابعة الحالات التربوية والغياب والدعم الأكاديمي والتواصل مع أولياء الأمور.",
    defaultScope: "school",
    sensitive: false,
  },
  librarian: {
    id: "librarian",
    tier: 3,
    tierLabel: "الكادر التعليمي",
    label: "أمين المكتبة",
    englishName: "Librarian",
    description: "إدارة المكتبة التعليمية والملخصات والملفات والمراجع الرقمية للمدرسة.",
    defaultScope: "school",
    sensitive: false,
  },

  // المستوى الرابع: المستفيدون
  student: {
    id: "student",
    tier: 4,
    tierLabel: "المستفيدون",
    label: "الطالب",
    englishName: "Student",
    description: "متابعة الجدول اليومي والدروس والواجبات والاختبارات والمعلم الذكي AI.",
    defaultScope: "class",
    sensitive: false,
  },
  parent: {
    id: "parent",
    tier: 4,
    tierLabel: "المستفيدون",
    label: "ولي الأمر",
    englishName: "Parent",
    description: "متابعة إنجاز الأبناء وحضورهم ونتائج اختباراتهم وملاحظات المعلمين.",
    defaultScope: "class",
    sensitive: false,
  },
};

export const PLATFORM_CAPABILITY_MAP: Record<PlatformRole, PlatformCapability[]> = {
  system_owner: [
    "manage_platform_admins",
    "manage_platform_settings",
    "manage_subscriptions",
    "manage_schools",
    "create_principals",
    "monitor_operations",
    "support_users",
    "security_audit",
    "revoke_any_session",
  ],
  platform_super_admin: [
    "manage_subscriptions",
    "manage_schools",
    "create_principals",
    "monitor_operations",
    "support_users",
    "security_audit",
    "revoke_any_session",
  ],
  platform_deputy: [
    "manage_schools",
    "create_principals",
    "monitor_operations",
    "support_users",
  ],
  operations_manager: [
    "manage_schools",
    "monitor_operations",
  ],
  support_manager: [
    "monitor_operations",
    "support_users",
  ],
  security_officer: [
    "monitor_operations",
    "security_audit",
    "revoke_any_session",
  ],
};

export function hasPlatformCapability(
  role: PlatformRole | null | undefined,
  capability: PlatformCapability,
): boolean {
  if (!role) return false;
  return PLATFORM_CAPABILITY_MAP[role]?.includes(capability) ?? false;
}

export function isPlatformRole(value: unknown): value is PlatformRole {
  return typeof value === "string" && PLATFORM_ROLES.includes(value as PlatformRole);
}

export function isSensitiveAccount(input: {
  platformRole?: PlatformRole | null;
  adminSubRole?: string | null;
}): boolean {
  if (input.platformRole && isPlatformRole(input.platformRole)) return true;
  if (
    input.adminSubRole === "principal" ||
    input.adminSubRole === "vice_principal" ||
    input.adminSubRole === "school_sys_admin"
  ) {
    return true;
  }
  return false;
}

/* ============================================================================
 * مصفوفة الصلاحيات الافتراضية لكل دور مدرسي + محرك تفويض الصلاحيات المقيد
 * ========================================================================== */

const ALL_ACTIONS: RbacAction[] = ["view", "create", "edit", "delete", "approve", "export", "manage"];

function fullMatrix(): RbacPermissionMatrix {
  const m: RbacPermissionMatrix = {};
  for (const mod of RBAC_MODULES) m[mod.id] = [...ALL_ACTIONS];
  return m;
}

export function defaultMatrixForSchoolAdminRole(subRole: string | null | undefined): RbacPermissionMatrix {
  switch (subRole) {
    case "principal":
      return fullMatrix();
    case "vice_principal":
      return {
        dashboard: ["view", "export"],
        students: ["view", "create", "edit", "approve", "export"],
        teachers: ["view", "edit", "approve", "export"],
        parents: ["view", "create", "edit"],
        classes: ["view", "create", "edit"],
        subjects: ["view", "create", "edit"],
        timetables: ["view", "create", "edit", "approve"],
        study_plans: ["view", "edit", "approve"],
        homework: ["view", "edit", "approve"],
        exams: ["view", "approve", "export"],
        results: ["view", "approve", "export"],
        reports: ["view", "export"],
        notifications: ["view", "create", "edit"],
        settings: ["view"],
        user_management: ["view", "create", "edit"],
      };
    case "academic_supervisor":
    case "supervisor":
      return {
        dashboard: ["view"],
        students: ["view"],
        teachers: ["view", "export"],
        classes: ["view"],
        subjects: ["view", "edit"],
        timetables: ["view"],
        study_plans: ["view", "edit", "approve", "export"],
        homework: ["view", "approve"],
        exams: ["view", "approve"],
        results: ["view", "export"],
        reports: ["view", "export"],
        notifications: ["view", "create"],
      };
    case "school_sys_admin":
      return {
        dashboard: ["view"],
        students: ["view", "create", "edit", "export"],
        teachers: ["view", "create", "edit", "export"],
        parents: ["view", "create", "edit", "export"],
        classes: ["view", "create", "edit", "delete"],
        subjects: ["view", "create", "edit"],
        timetables: ["view", "create", "edit", "delete"],
        notifications: ["view", "create"],
        settings: ["view", "edit"],
        user_management: ["view", "create", "edit", "export"],
      };
    case "student_affairs":
      return {
        dashboard: ["view"],
        students: ["view", "create", "edit", "export"],
        parents: ["view", "create", "edit"],
        classes: ["view", "edit"],
        reports: ["view", "export"],
        notifications: ["view", "create"],
        user_management: ["view", "create", "edit"],
      };
    case "teacher_affairs":
      return {
        dashboard: ["view"],
        teachers: ["view", "create", "edit", "export"],
        subjects: ["view", "edit"],
        timetables: ["view", "create", "edit"],
        reports: ["view", "export"],
        notifications: ["view", "create"],
      };
    case "exams_officer":
      return {
        dashboard: ["view"],
        students: ["view"],
        classes: ["view"],
        subjects: ["view"],
        exams: ["view", "create", "edit", "approve", "export"],
        results: ["view", "edit", "approve", "export"],
        reports: ["view", "export"],
      };
    case "reports_officer":
      return {
        dashboard: ["view", "export"],
        students: ["view", "export"],
        teachers: ["view", "export"],
        classes: ["view", "export"],
        study_plans: ["view", "export"],
        exams: ["view", "export"],
        results: ["view", "export"],
        reports: ["view", "create", "export"],
      };
    default:
      return { dashboard: ["view"] };
  }
}

const SCOPE_RANK: Record<AccessScopeType, number> = {
  platform: 1,
  school: 2,
  department: 3,
  class: 4,
};

/**
 * يتحقق من أن تفويض الصلاحيات لا يتجاوز نطاق المفوِّض ولا يمنح أي صلاحية لا يملكها المفوِّض فعلياً.
 * يمنع تصعيد الصلاحيات (Privilege Escalation) بالكامل.
 */
export function validateDelegationWithinScope(input: {
  delegatorScope: AccessScopeType;
  requestedScope: AccessScopeType;
  delegatorMatrix: RbacPermissionMatrix;
  requestedMatrix: RbacPermissionMatrix;
}): { ok: true } | { ok: false; reason: string } {
  if (SCOPE_RANK[input.requestedScope] < SCOPE_RANK[input.delegatorScope]) {
    return {
      ok: false,
      reason: "لا يمكن تفويض صلاحيات بنطاق أوسع من نطاق المفوِّض نفسه.",
    };
  }

  let totalActions = 0;
  for (const [modKey, actions] of Object.entries(input.requestedMatrix)) {
    const mod = modKey as RbacModule;
    if (!Array.isArray(actions) || actions.length === 0) continue;
    for (const action of actions) {
      totalActions += 1;
      if (!hasRbacPermission(input.delegatorMatrix, mod, action)) {
        return {
          ok: false,
          reason: `لا يمكنك تفويض صلاحية (${action}) على وحدة (${mod}) لأنها غير متاحة في صلاحياتك الحالية.`,
        };
      }
    }
  }

  if (totalActions === 0) {
    return {
      ok: false,
      reason: "يرجى تحديد صلاحية واحدة على الأقل للتفويض.",
    };
  }

  return { ok: true };
}

export function mergeDelegatedPermissions(
  baseMatrix: RbacPermissionMatrix,
  delegatedMatrices: RbacPermissionMatrix[],
): RbacPermissionMatrix {
  const merged: RbacPermissionMatrix = {};
  for (const matrix of [baseMatrix, ...delegatedMatrices]) {
    for (const [modKey, actions] of Object.entries(matrix)) {
      if (!Array.isArray(actions)) continue;
      const mod = modKey as RbacModule;
      const existing = new Set<RbacAction>(merged[mod] ?? []);
      for (const a of actions) existing.add(a);
      merged[mod] = Array.from(existing);
    }
  }
  return merged;
}

export type SchoolTenantStatus = "active" | "suspended" | "trial";
export type SchoolPlanTier = "trial" | "standard" | "pro" | "enterprise";

export const SCHOOL_STATUS_META: Record<SchoolTenantStatus, { label: string; color: string; bg: string }> = {
  active: { label: "نشطة", color: "#16865A", bg: "#E7F8F0" },
  trial: { label: "تجريبية", color: "#B54708", bg: "#FFF4E5" },
  suspended: { label: "موقوفة", color: "#B42318", bg: "#FFF1F2" },
};

export const SCHOOL_PLAN_META: Record<SchoolPlanTier, { label: string; color: string; bg: string; defaultMaxStudents: number }> = {
  trial: { label: "باقة تجريبية", color: "#B54708", bg: "#FFF4E5", defaultMaxStudents: 150 },
  standard: { label: "الباقة القياسية", color: "#1D5FAF", bg: "#EAF2FC", defaultMaxStudents: 500 },
  pro: { label: "الباقة الاحترافية", color: "#0D2747", bg: "#DCEBFF", defaultMaxStudents: 2000 },
  enterprise: { label: "باقة المجمعات التعليمية", color: "#8A5A00", bg: "#FEF5DB", defaultMaxStudents: 10000 },
};

export const ACCESS_SCOPE_LABELS: Record<AccessScopeType, string> = {
  platform: "المنصة بالكامل",
  school: "المدرسة بالكامل",
  department: "قسم أكاديمي محدد",
  class: "صفوف وشعب محددة",
};

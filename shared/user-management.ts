export type RbacAction = "view" | "create" | "edit" | "delete" | "approve" | "export" | "manage";

export type RbacModule =
  | "dashboard"
  | "students"
  | "teachers"
  | "parents"
  | "classes"
  | "subjects"
  | "timetables"
  | "study_plans"
  | "homework"
  | "exams"
  | "results"
  | "reports"
  | "notifications"
  | "settings"
  | "user_management";

export type RbacPermissionMatrix = Partial<Record<RbacModule, RbacAction[]>>;

export const RBAC_ACTIONS: { id: RbacAction; label: string }[] = [
  { id: "view", label: "عرض" },
  { id: "create", label: "إضافة" },
  { id: "edit", label: "تعديل" },
  { id: "delete", label: "حذف" },
  { id: "approve", label: "اعتماد" },
  { id: "export", label: "تصدير" },
  { id: "manage", label: "إدارة" },
];

export const RBAC_MODULES: { id: RbacModule; label: string }[] = [
  { id: "dashboard", label: "لوحة التحكم" },
  { id: "students", label: "الطلاب" },
  { id: "teachers", label: "المعلمون" },
  { id: "parents", label: "أولياء الأمور" },
  { id: "classes", label: "الفصول والشعب" },
  { id: "subjects", label: "المواد الدراسية" },
  { id: "timetables", label: "الجداول" },
  { id: "study_plans", label: "الخطط الدراسية" },
  { id: "homework", label: "الواجبات" },
  { id: "exams", label: "الاختبارات" },
  { id: "results", label: "النتائج" },
  { id: "reports", label: "التقارير" },
  { id: "notifications", label: "الإشعارات" },
  { id: "settings", label: "الإعدادات" },
  { id: "user_management", label: "إدارة المستخدمين" },
];

export function hasRbacPermission(
  matrix: RbacPermissionMatrix | null | undefined,
  module: RbacModule,
  action: RbacAction,
): boolean {
  if (!matrix) return false;
  const actions = matrix[module];
  if (!Array.isArray(actions)) return false;
  return actions.includes("manage") || actions.includes(action);
}

export type AccountStatus = "active" | "suspended" | "pending_activation";

export const ACCOUNT_STATUS_META: Record<
  AccountStatus,
  { label: string; color: string; bg: string }
> = {
  active: { label: "نشط", color: "#16865A", bg: "#E7F8F0" },
  suspended: { label: "موقوف", color: "#B42318", bg: "#FFF1F2" },
  pending_activation: { label: "ينتظر التفعيل", color: "#B54708", bg: "#FFF4E5" },
};

export type UserCreationKind =
  | "student"
  | "teacher"
  | "department_head"
  | "student_counselor"
  | "librarian"
  | "parent"
  | "principal"
  | "vice_principal"
  | "academic_supervisor"
  | "school_sys_admin"
  | "student_affairs"
  | "teacher_affairs"
  | "exams_officer"
  | "reports_officer"
  | "supervisor"
  | "staff";

export const USER_CREATION_KINDS: {
  id: UserCreationKind;
  label: string;
  schoolRole: "student" | "teacher" | "parent" | "school_admin";
  adminSubRole?: string;
  staffSubRole?: "teacher" | "department_head" | "student_counselor" | "librarian";
  defaultScope?: "school" | "department" | "class";
}[] = [
  { id: "student", label: "طالب", schoolRole: "student", defaultScope: "class" },
  { id: "parent", label: "ولي أمر", schoolRole: "parent", defaultScope: "class" },
  { id: "teacher", label: "معلم", schoolRole: "teacher", staffSubRole: "teacher", defaultScope: "class" },
  { id: "department_head", label: "رئيس قسم", schoolRole: "teacher", staffSubRole: "department_head", defaultScope: "department" },
  { id: "student_counselor", label: "مرشد طلابي", schoolRole: "teacher", staffSubRole: "student_counselor", defaultScope: "school" },
  { id: "librarian", label: "أمين مكتبة", schoolRole: "teacher", staffSubRole: "librarian", defaultScope: "school" },
  { id: "principal", label: "مدير مدرسة", schoolRole: "school_admin", adminSubRole: "principal", defaultScope: "school" },
  { id: "vice_principal", label: "نائب مدير المدرسة", schoolRole: "school_admin", adminSubRole: "vice_principal", defaultScope: "school" },
  { id: "academic_supervisor", label: "المشرف الأكاديمي", schoolRole: "school_admin", adminSubRole: "academic_supervisor", defaultScope: "school" },
  { id: "school_sys_admin", label: "مسؤول النظام المدرسي", schoolRole: "school_admin", adminSubRole: "school_sys_admin", defaultScope: "school" },
  { id: "student_affairs", label: "مسؤول شؤون الطلاب", schoolRole: "school_admin", adminSubRole: "student_affairs", defaultScope: "school" },
  { id: "teacher_affairs", label: "مسؤول شؤون المعلمين", schoolRole: "school_admin", adminSubRole: "teacher_affairs", defaultScope: "school" },
  { id: "exams_officer", label: "مسؤول الاختبارات", schoolRole: "school_admin", adminSubRole: "exams_officer", defaultScope: "school" },
  { id: "reports_officer", label: "مسؤول التقارير", schoolRole: "school_admin", adminSubRole: "reports_officer", defaultScope: "school" },
  { id: "supervisor", label: "مشرف تربوي", schoolRole: "school_admin", adminSubRole: "academic_supervisor", defaultScope: "school" },
  { id: "staff", label: "إداري / شؤون طلاب", schoolRole: "school_admin", adminSubRole: "student_affairs", defaultScope: "school" },
];

export const SCHOOL_ROLE_ARABIC_LABELS: Record<string, string> = {
  student: "طالب",
  teacher: "معلم",
  parent: "ولي أمر",
  school_admin: "إدارة المدرسة",
};

export type BulkImportRowInput = {
  rowNumber: number;
  name: string;
  email: string;
  openId: string;
  identityNumber: string;
  phone: string;
  role: "student" | "teacher" | "parent" | "school_admin";
  className: string;
  specialization: string;
  parentName: string;
  parentEmail: string;
  parentPhone: string;
  relationship: string;
};

export type BulkImportValidationError = {
  rowNumber: number;
  field: string;
  message: string;
  rawName: string;
};

export type BulkImportPreviewResult = {
  totalRows: number;
  validRows: BulkImportRowInput[];
  errors: BulkImportValidationError[];
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function slugifyUsername(name: string, index: number, rolePrefix: string): string {
  const ascii = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ".")
    .replace(/^\.+|\.+$/g, "")
    .slice(0, 18);
  const suffix = `${Date.now().toString(36).slice(-4)}${index}`;
  return ascii.length >= 3 ? `${rolePrefix}.${ascii}.${suffix}` : `${rolePrefix}.u${suffix}`;
}

function splitCsvLine(line: string, delimiter: string): string[] {
  const out: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      out.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

/**
 * يحلل نص CSV/Excel ويتحقق من كل صف بدقة قبل الاستيراد:
 * يكتشف الحقول الناقصة والتكرارات داخل الملف أو مع البيانات القائمة، ولا يستورد أي صف غير صالح بصمت.
 */
export function parseAndValidateBulkUsersCsv(
  csvText: string,
  defaultRole: "student" | "teacher" | "parent",
  existing: {
    emails: Set<string>;
    openIds: Set<string>;
    identityNumbers: Set<string>;
  },
): BulkImportPreviewResult {
  const cleaned = csvText.replace(/^\uFEFF/, "").trim();
  if (!cleaned) {
    return { totalRows: 0, validRows: [], errors: [] };
  }
  const lines = cleaned
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (!lines.length) {
    return { totalRows: 0, validRows: [], errors: [] };
  }

  const delimiter = lines[0].includes(";") && !lines[0].includes(",") ? ";" : ",";
  const firstCols = splitCsvLine(lines[0], delimiter).map((c) => c.toLowerCase());
  const hasHeader =
    firstCols.some((c) => c.includes("name") || c.includes("الاسم") || c.includes("email") || c.includes("البريد"));
  const dataLines = hasHeader ? lines.slice(1) : lines;

  const seenEmails = new Set<string>();
  const seenOpenIds = new Set<string>();
  const seenIdentity = new Set<string>();
  const validRows: BulkImportRowInput[] = [];
  const errors: BulkImportValidationError[] = [];

  const rolePrefix = defaultRole === "teacher" ? "tch" : defaultRole === "parent" ? "par" : "stu";

  dataLines.forEach((line, idx) => {
    const rowNumber = idx + (hasHeader ? 2 : 1);
    const cols = splitCsvLine(line, delimiter);
    // الترتيب القياسي للنموذج:
    // 0: الاسم الكامل | 1: البريد الإلكتروني | 2: اسم المستخدم (اختياري) | 3: الرقم التعريفي | 4: الهاتف | 5: الصف/التخصص | 6: اسم ولي الأمر | 7: بريد ولي الأمر | 8: هاتف ولي الأمر | 9: صلة القرابة
    const name = (cols[0] ?? "").trim();
    const rawEmail = (cols[1] ?? "").trim().toLowerCase();
    const rawOpenId = (cols[2] ?? "").trim();
    const identityNumber = (cols[3] ?? "").trim();
    const phone = (cols[4] ?? "").trim();
    const classOrSpec = (cols[5] ?? "").trim();
    const parentName = (cols[6] ?? "").trim();
    const parentEmail = (cols[7] ?? "").trim().toLowerCase();
    const parentPhone = (cols[8] ?? "").trim();
    const relationship = (cols[9] ?? "").trim() || "ولي أمر";

    if (name.length < 2) {
      errors.push({ rowNumber, field: "name", message: "الاسم الكامل مطلوب (حرفان على الأقل).", rawName: name || "—" });
      return;
    }

    const openId = rawOpenId || slugifyUsername(name, rowNumber, rolePrefix);
    const email = rawEmail || `${openId}@school.masari.edu`;

    if (!EMAIL_RE.test(email)) {
      errors.push({ rowNumber, field: "email", message: `صيغة البريد الإلكتروني غير صحيحة (${email}).`, rawName: name });
      return;
    }
    if (seenEmails.has(email) || existing.emails.has(email)) {
      errors.push({ rowNumber, field: "email", message: `البريد الإلكتروني مكرر ومستخدم مسبقاً (${email}).`, rawName: name });
      return;
    }
    if (seenOpenIds.has(openId.toLowerCase()) || existing.openIds.has(openId.toLowerCase())) {
      errors.push({ rowNumber, field: "openId", message: `اسم المستخدم مكرر (${openId}).`, rawName: name });
      return;
    }
    if (identityNumber && (seenIdentity.has(identityNumber) || existing.identityNumbers.has(identityNumber))) {
      errors.push({
        rowNumber,
        field: "identityNumber",
        message: `الرقم التعريفي مكرر (${identityNumber}).`,
        rawName: name,
      });
      return;
    }
    if (parentEmail && !EMAIL_RE.test(parentEmail)) {
      errors.push({
        rowNumber,
        field: "parentEmail",
        message: `بريد ولي الأمر غير صالح (${parentEmail}).`,
        rawName: name,
      });
      return;
    }

    seenEmails.add(email);
    seenOpenIds.add(openId.toLowerCase());
    if (identityNumber) seenIdentity.add(identityNumber);

    validRows.push({
      rowNumber,
      name,
      email,
      openId,
      identityNumber,
      phone,
      role: defaultRole,
      className: defaultRole === "student" ? classOrSpec : "",
      specialization: defaultRole === "teacher" ? classOrSpec : "",
      parentName,
      parentEmail,
      parentPhone,
      relationship,
    });
  });

  return {
    totalRows: dataLines.length,
    validRows,
    errors,
  };
}

export function buildBulkImportTemplateCsv(role: "student" | "teacher" | "parent"): string {
  const bom = "\uFEFF";
  if (role === "student") {
    return (
      bom +
      [
        "الاسم الكامل,البريد الإلكتروني,اسم المستخدم (اختياري),الرقم التعريفي,رقم الهاتف,الصف والشعبة,اسم ولي الأمر,بريد ولي الأمر,هاتف ولي الأمر,صلة القرابة",
        "أحمد محمد علي,ahmed.stu@school.edu,,STU-2026-001,0500000001,الصف الثالث الثانوي - الشعبة أ,محمد علي,mohammed.parent@school.edu,0500000099,أب",
      ].join("\n")
    );
  }
  if (role === "teacher") {
    return (
      bom +
      [
        "الاسم الكامل,البريد الإلكتروني,اسم المستخدم (اختياري),الرقم التعريفي,رقم الهاتف,التخصص",
        "أ. خالد العلي,khaled.teacher@school.edu,,TCH-2026-001,0500000010,الفيزياء",
      ].join("\n")
    );
  }
  return (
    bom +
    [
      "الاسم الكامل,البريد الإلكتروني,اسم المستخدم (اختياري),الرقم التعريفي,رقم الهاتف",
      "سعيد عبدالله,saeed.parent@school.edu,,PAR-2026-001,0500000020",
    ].join("\n")
  );
}

function escapeCsvCell(val: unknown): string {
  const str = String(val ?? "");
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildUsersExportCsv(
  rows: {
    name: string;
    openId: string;
    email: string | null;
    identityNumber: string | null;
    phone: string | null;
    roles: string[];
    accountStatus: string;
    classNames: string[];
    specialization: string | null;
    createdAt: string | null;
    lastSignedIn: string | null;
  }[],
): string {
  const header = [
    "الاسم الكامل",
    "اسم المستخدم",
    "البريد الإلكتروني",
    "الرقم التعريفي",
    "رقم الهاتف",
    "الأدوار",
    "حالة الحساب",
    "الصف / القسم",
    "التخصص",
    "تاريخ الإنشاء",
    "آخر تسجيل دخول",
  ].join(",");

  const body = rows.map((r) =>
    [
      r.name,
      r.openId,
      r.email ?? "",
      r.identityNumber ?? "",
      r.phone ?? "",
      r.roles.map((role) => SCHOOL_ROLE_ARABIC_LABELS[role] ?? role).join(" + "),
      ACCOUNT_STATUS_META[(r.accountStatus as AccountStatus) ?? "active"]?.label ?? r.accountStatus,
      r.classNames.join(" | "),
      r.specialization ?? "",
      r.createdAt ?? "",
      r.lastSignedIn ?? "",
    ]
      .map(escapeCsvCell)
      .join(","),
  );

  return `\uFEFF${[header, ...body].join("\n")}`;
}

import type { UserRole } from "@/lib/study-store";

export type PortalTabName =
  | "index"
  | "planner"
  | "subjects"
  | "ai-tutor"
  | "live"
  | "exams"
  | "progress"
  | "admin"
  | "platform"
  | "settings";

export type PortalNavItem = {
  href: string;
  match: string[];
  label: string;
  icon: string;
  highlight?: "live" | "ai" | "gold";
  showUnreadBadge?: boolean;
};

export type PortalNavGroup = {
  title: string;
  items: PortalNavItem[];
};

export type PortalTopbarAction = {
  href: string;
  label: string;
  icon: string;
  variant: "primary" | "gold" | "emerald";
};

export type RolePortalConfig = {
  role: UserRole;
  portalName: string;
  shortName: string;
  tagline: string;
  homeTitle: string;
  homeSubtitle: string;
  accent: string;
  accentSoft: string;
  accentText: string;
  icon: string;
  avatarLetter: string;
  highlights: string[];
  allowedTabs: PortalTabName[];
  sidebarGroups: PortalNavGroup[];
  topbarActions: PortalTopbarAction[];
};

export const ROLE_PORTAL_ORDER: UserRole[] = ["student", "teacher", "parent", "admin"];

/**
 * مصدر الحقيقة الموحد لتقسيم المنصة إلى 4 بوابات مستقلة بالكامل:
 * 1. بوابة الطالب الذكية
 * 2. بوابة المعلم الذكية
 * 3. بوابة ولي الأمر
 * 4. بوابة إدارة المدرسة
 */
export const ROLE_PORTALS: Record<UserRole, RolePortalConfig> = {
  student: {
    role: "student",
    portalName: "بوابة الطالب الذكية",
    shortName: "الطالب",
    tagline: "جدولك اليومي، دروسك، المعلم الذكي AI، والفصول المباشرة في مكان واحد",
    homeTitle: "لوحة الطالب الذكية (اليوم)",
    homeSubtitle: "التقويم اليومي، المهام المنزلية، ومؤقت المذاكرة",
    accent: "#1D5FAF",
    accentSoft: "#EAF3FF",
    accentText: "#1D5FAF",
    icon: "school",
    avatarLetter: "ط",
    highlights: ["التقويم والمهام اليومية", "المعلم الذكي AI والاختبارات", "الفصول المباشرة والسبورة"],
    // 5 تبويبات أساسية مريحة للهاتف (مع بقاء الأقسام التسعة الكاملة في الشريط الجانبي لسطح المكتب)
    allowedTabs: ["index", "subjects", "ai-tutor", "live", "exams"],
    sidebarGroups: [
      {
        title: "مسار الطالب اليومي",
        items: [
          { href: "/", match: ["/", "/(tabs)", "/index"], label: "لوحة اليوم", icon: "today" },
          { href: "/planner", match: ["/planner", "/(tabs)/planner"], label: "خطتي الدراسية", icon: "event-note" },
          { href: "/subjects", match: ["/subjects", "/(tabs)/subjects"], label: "موادي ومكتبتي", icon: "menu-book" },
          { href: "/exams", match: ["/exams", "/(tabs)/exams"], label: "اختباراتي الأسبوعية", icon: "quiz" },
          { href: "/progress", match: ["/progress", "/(tabs)/progress"], label: "تقدمي وإنجازاتي", icon: "insights" },
        ],
      },
      {
        title: "التفاعل والذكاء الاصطناعي",
        items: [
          {
            href: "/live",
            match: ["/live", "/(tabs)/live"],
            label: "الفصول المباشرة",
            icon: "cast-for-education",
            highlight: "live",
          },
          {
            href: "/ai-tutor",
            match: ["/ai-tutor", "/(tabs)/ai-tutor"],
            label: "المعلم الذكي AI",
            icon: "auto-awesome",
            highlight: "ai",
          },
          {
            href: "/notifications",
            match: ["/notifications"],
            label: "تنبيهاتي",
            icon: "notifications",
            showUnreadBadge: true,
          },
        ],
      },
      {
        title: "الحساب",
        items: [{ href: "/settings", match: ["/settings", "/(tabs)/settings"], label: "الإعدادات والحساب", icon: "settings" }],
      },
    ],
    topbarActions: [
      { href: "/live", label: "الفصول المباشرة", icon: "cast-for-education", variant: "primary" },
      { href: "/ai-tutor", label: "المعلم الذكي AI", icon: "auto-awesome", variant: "gold" },
    ],
  },

  teacher: {
    role: "teacher",
    portalName: "بوابة المعلم الذكية",
    shortName: "المعلم",
    tagline: "إدارة الحصص، تسجيل الدروس، السبورة التفاعلية، وتقييم الطلاب",
    homeTitle: "مركز إدارة العملية التعليمية",
    homeSubtitle: "جدول الحصص اليومي، التحضير الإلكتروني، وتكليف الواجبات",
    accent: "#0F766E",
    accentSoft: "#E6FAF6",
    accentText: "#0F766E",
    icon: "co-present",
    avatarLetter: "م",
    highlights: ["إدارة الحصص والدروس والواجبات", "السبورة الذكية والبث المباشر", "بنك الأسئلة وتقييم الطلاب"],
    allowedTabs: ["index", "live", "exams", "subjects", "settings"],
    sidebarGroups: [
      {
        title: "العملية التعليمية",
        items: [
          { href: "/", match: ["/", "/(tabs)", "/index"], label: "لوحة المعلم والحصص", icon: "dashboard" },
          {
            href: "/live",
            match: ["/live", "/(tabs)/live"],
            label: "الفصول المباشرة والسبورة",
            icon: "cast-for-education",
            highlight: "live",
          },
          { href: "/exams", match: ["/exams", "/(tabs)/exams"], label: "الاختبارات وبنك الأسئلة", icon: "quiz" },
          { href: "/subjects", match: ["/subjects", "/(tabs)/subjects"], label: "المواد والملفات المنهجية", icon: "menu-book" },
        ],
      },
      {
        title: "المتابعة والحساب",
        items: [
          {
            href: "/notifications",
            match: ["/notifications"],
            label: "إشعارات الطلاب",
            icon: "notifications",
            showUnreadBadge: true,
          },
          { href: "/settings", match: ["/settings", "/(tabs)/settings"], label: "الإعدادات والحساب", icon: "settings" },
        ],
      },
    ],
    topbarActions: [
      { href: "/live", label: "إطلاق فصل مباشر والسبورة", icon: "cast-for-education", variant: "emerald" },
      { href: "/exams", label: "الاختبارات وبنك الأسئلة", icon: "quiz", variant: "gold" },
    ],
  },

  parent: {
    role: "parent",
    portalName: "بوابة ولي الأمر",
    shortName: "ولي الأمر",
    tagline: "متابعة الأبناء، الإنجاز اليومي، الغياب، الفصول المباشرة، وملاحظات المعلمين",
    homeTitle: "لوحة متابعة الأبناء والتقارير",
    homeSubtitle: "الأداء الأكاديمي، الواجبات المتأخرة، الحضور، وتقارير التحصيل",
    accent: "#6D28D9",
    accentSoft: "#F3ECFF",
    accentText: "#6D28D9",
    icon: "family-restroom",
    avatarLetter: "و",
    highlights: ["التقرير الأسبوعي ومستوى التحصيل", "متابعة الحضور والفصول المباشرة", "تنبيهات الواجبات وملاحظات المعلم"],
    allowedTabs: ["index", "settings"],
    sidebarGroups: [
      {
        title: "متابعة الأبناء",
        items: [
          { href: "/", match: ["/", "/(tabs)", "/index"], label: "لوحة متابعة الأبناء", icon: "family-restroom" },
          {
            href: "/notifications",
            match: ["/notifications"],
            label: "التنبيهات وملاحظات المعلمين",
            icon: "notifications",
            showUnreadBadge: true,
          },
        ],
      },
      {
        title: "الحساب",
        items: [{ href: "/settings", match: ["/settings", "/(tabs)/settings"], label: "الإعدادات والخصوصية", icon: "settings" }],
      },
    ],
    topbarActions: [
      { href: "/notifications", label: "التنبيهات والتقارير", icon: "notifications-active", variant: "primary" },
    ],
  },

  admin: {
    role: "admin",
    portalName: "بوابة إدارة المدرسة",
    shortName: "إدارة المدرسة",
    tagline: "مركز القيادة الإدارية، الإشراف على المعلمين والطلاب، والمستخدمين والصلاحيات",
    homeTitle: "مركز القيادة الإدارية للمدرسة",
    homeSubtitle: "التقويم الإداري، أداء المعلمين، تنفيذ المنهج، وتقارير الطلاب",
    accent: "#064E3B",
    accentSoft: "#ECFDF5",
    accentText: "#064E3B",
    icon: "admin-panel-settings",
    avatarLetter: "إ",
    highlights: ["إدارة الصفوف والشعب والمستخدمين", "الإشراف على المعلمين والمنهج", "تقارير الأداء والفصول المباشرة"],
    allowedTabs: ["index", "admin", "live", "exams", "subjects", "settings"],
    sidebarGroups: [
      {
        title: "القيادة والإدارة المدرسية",
        items: [
          { href: "/", match: ["/", "/(tabs)", "/index"], label: "مركز القيادة الإدارية", icon: "space-dashboard" },
          {
            href: "/admin",
            match: ["/admin", "/(tabs)/admin"],
            label: "إدارة المدرسة والمستخدمين",
            icon: "admin-panel-settings",
            highlight: "gold",
          },
          {
            href: "/live",
            match: ["/live", "/(tabs)/live"],
            label: "متابعة الفصول المباشرة",
            icon: "cast-for-education",
            highlight: "live",
          },
          { href: "/exams", match: ["/exams", "/(tabs)/exams"], label: "إشراف الاختبارات", icon: "quiz" },
          { href: "/subjects", match: ["/subjects", "/(tabs)/subjects"], label: "المناهج والمواد", icon: "menu-book" },
        ],
      },
      {
        title: "الإشعارات والإعدادات",
        items: [
          {
            href: "/notifications",
            match: ["/notifications"],
            label: "التنبيهات الإدارية",
            icon: "notifications",
            showUnreadBadge: true,
          },
          { href: "/settings", match: ["/settings", "/(tabs)/settings"], label: "إعدادات الحساب والأمان", icon: "settings" },
        ],
      },
    ],
    topbarActions: [
      { href: "/admin", label: "إدارة المدرسة والمستخدمين", icon: "admin-panel-settings", variant: "gold" },
      { href: "/live", label: "متابعة الفصول المباشرة", icon: "cast-for-education", variant: "primary" },
    ],
  },
};

export function isValidUserRole(value: unknown): value is UserRole {
  return value === "student" || value === "teacher" || value === "parent" || value === "admin";
}

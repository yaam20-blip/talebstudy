export type BrandIdentity = {
  schoolId: string | null;
  displayName: string;
  platformTag: string;
  slogan: string;
  logoUrl: string | null;
  primaryColor: string;
  primaryDark: string;
  secondaryColor: string;
  accentColor: string;
  canEdit: boolean;
  updatedAt: string | null;
};

export type BrandColorPreset = {
  id: string;
  label: string;
  primaryColor: string;
  secondaryColor: string;
  accentColor: string;
};

export const DEFAULT_BRAND_IDENTITY: BrandIdentity = {
  schoolId: null,
  displayName: "مدارس شام اليمن الحديثة",
  platformTag: "مساري التعليمي · Masari Edu",
  slogan: "وقتك منظم، تعلمك مستمر، ومستقبلك أوضح",
  logoUrl: null,
  primaryColor: "#064E3B",
  primaryDark: "#04372A",
  secondaryColor: "#0F766E",
  accentColor: "#EAB308",
  canEdit: false,
  updatedAt: null,
};

export const BRAND_COLOR_PRESETS: BrandColorPreset[] = [
  {
    id: "emerald-gold",
    label: "الأخضر الزمردي والذهبي (الرسمي)",
    primaryColor: "#064E3B",
    secondaryColor: "#0F766E",
    accentColor: "#EAB308",
  },
  {
    id: "navy-gold",
    label: "الأزرق الملكي والذهبي",
    primaryColor: "#0D2747",
    secondaryColor: "#1D5FAF",
    accentColor: "#F5C451",
  },
  {
    id: "royal-sky",
    label: "الأزرق الأكاديمي والسماوي",
    primaryColor: "#1E3A8A",
    secondaryColor: "#2563EB",
    accentColor: "#38BDF8",
  },
  {
    id: "indigo-amber",
    label: "الأرجواني التعليمي والكهرماني",
    primaryColor: "#312E81",
    secondaryColor: "#6D28D9",
    accentColor: "#F59E0B",
  },
  {
    id: "maroon-gold",
    label: "العنابي التراثي والذهبي",
    primaryColor: "#7F1D1D",
    secondaryColor: "#991B1B",
    accentColor: "#EAB308",
  },
];

export function isValidHexColor(value: string | null | undefined): boolean {
  if (!value) return false;
  return /^#[0-9A-Fa-f]{6}$/.test(value.trim());
}

/**
 * يشتق درجة داكنة متناسقة للقائمة الجانبية والترويسات من اللون الرئيسي للمدرسة.
 */
export function darkenHexColor(hex: string, factor = 0.72): string {
  if (!isValidHexColor(hex)) return DEFAULT_BRAND_IDENTITY.primaryDark;
  const clean = hex.trim().slice(1);
  const r = Math.max(0, Math.min(255, Math.round(parseInt(clean.slice(0, 2), 16) * factor)));
  const g = Math.max(0, Math.min(255, Math.round(parseInt(clean.slice(2, 4), 16) * factor)));
  const b = Math.max(0, Math.min(255, Math.round(parseInt(clean.slice(4, 6), 16) * factor)));
  return `#${r.toString(16).padStart(2, "0")}${g.toString(16).padStart(2, "0")}${b.toString(16).padStart(2, "0")}`.toUpperCase();
}

export function resolveSchoolBranding(raw?: {
  schoolId?: string | null;
  schoolName?: string | null;
  displayName?: string | null;
  slogan?: string | null;
  logoUrl?: string | null;
  primaryColor?: string | null;
  secondaryColor?: string | null;
  accentColor?: string | null;
  canEdit?: boolean;
  updatedAt?: string | null;
} | null): BrandIdentity {
  if (!raw) return { ...DEFAULT_BRAND_IDENTITY };
  const primaryColor = isValidHexColor(raw.primaryColor)
    ? raw.primaryColor!.trim().toUpperCase()
    : DEFAULT_BRAND_IDENTITY.primaryColor;
  const secondaryColor = isValidHexColor(raw.secondaryColor)
    ? raw.secondaryColor!.trim().toUpperCase()
    : DEFAULT_BRAND_IDENTITY.secondaryColor;
  const accentColor = isValidHexColor(raw.accentColor)
    ? raw.accentColor!.trim().toUpperCase()
    : DEFAULT_BRAND_IDENTITY.accentColor;

  return {
    schoolId: raw.schoolId ?? null,
    displayName: raw.displayName?.trim() || raw.schoolName?.trim() || DEFAULT_BRAND_IDENTITY.displayName,
    platformTag: DEFAULT_BRAND_IDENTITY.platformTag,
    slogan: raw.slogan?.trim() || DEFAULT_BRAND_IDENTITY.slogan,
    logoUrl: raw.logoUrl?.trim() || null,
    primaryColor,
    primaryDark: darkenHexColor(primaryColor, 0.72),
    secondaryColor,
    accentColor,
    canEdit: Boolean(raw.canEdit),
    updatedAt: raw.updatedAt ?? null,
  };
}

import { Platform, type TextStyle } from "react-native";

export type TypographyVariant = "display" | "headline" | "title" | "body" | "label" | "mono";

export const FontFamilies = {
  display: "Cairo",
  headline: "Cairo",
  title: "IBM Plex Sans Arabic",
  body: "IBM Plex Sans Arabic",
  label: "IBM Plex Sans Arabic",
  mono: "IBM Plex Mono",
} as const;

export const FontAssets = {
  CairoBold: "Cairo-Bold.ttf",
  CairoExtraBold: "Cairo-ExtraBold.ttf",
  IBMPlexArabicRegular: "IBMPlexSansArabic-Regular.ttf",
  IBMPlexArabicMedium: "IBMPlexSansArabic-Medium.ttf",
  IBMPlexArabicSemiBold: "IBMPlexSansArabic-SemiBold.ttf",
  IBMPlexArabicBold: "IBMPlexSansArabic-Bold.ttf",
  IBMPlexMonoMedium: "IBMPlexMono-Medium.ttf",
} as const;

export const FontSizes = {
  displayLg: 36,
  displayLgMobile: 28,
  headlineLg: 28,
  headlineMd: 22,
  headlineSm: 18,
  titleLg: 18,
  titleMd: 16,
  titleSm: 14,
  bodyLg: 16,
  bodyMd: 14,
  bodySm: 12,
  labelLg: 14,
  labelMd: 12,
  labelSm: 12,
  monoMd: 13,
} as const;

export const AppFonts = Platform.select({
  ios: {
    sans: "IBMPlexArabicRegular",
    sansMedium: "IBMPlexArabicMedium",
    sansSemiBold: "IBMPlexArabicSemiBold",
    sansBold: "IBMPlexArabicBold",
    heading: "CairoBold",
    display: "CairoExtraBold",
    serif: "ui-serif",
    rounded: "ui-rounded",
    mono: "IBMPlexMonoMedium",
  },
  default: {
    sans: "IBMPlexArabicRegular",
    sansMedium: "IBMPlexArabicMedium",
    sansSemiBold: "IBMPlexArabicSemiBold",
    sansBold: "IBMPlexArabicBold",
    heading: "CairoBold",
    display: "CairoExtraBold",
    serif: "serif",
    rounded: "normal",
    mono: "IBMPlexMonoMedium",
  },
  web: {
    sans: "IBMPlexArabicRegular",
    sansMedium: "IBMPlexArabicMedium",
    sansSemiBold: "IBMPlexArabicSemiBold",
    sansBold: "IBMPlexArabicBold",
    heading: "CairoBold",
    display: "CairoExtraBold",
    serif: "Georgia, 'Times New Roman', serif",
    rounded: "'SF Pro Rounded', sans-serif",
    mono: "IBMPlexMonoMedium",
  },
});

/**
 * يختار ملف الخط العربي المحمّل المناسب لوزن النص ونوعه على iOS وAndroid والويب،
 * لأن Android وiOS لا يركّبان الأوزان تلقائياً بدون تحديد اسم الخط الثابت.
 */
export function getArabicFontFamily(
  weight?: TextStyle["fontWeight"],
  variant: TypographyVariant = "body",
): string {
  if (variant === "mono") return "IBMPlexMonoMedium";
  if (variant === "display") return "CairoExtraBold";
  if (variant === "headline") {
    return weight === "800" || weight === "900" || weight === 800 || weight === 900
      ? "CairoExtraBold"
      : "CairoBold";
  }

  const normalized = weight !== undefined ? String(weight) : "";
  if (normalized === "800" || normalized === "900") return "CairoExtraBold";
  if (normalized === "700" || normalized === "bold") return "IBMPlexArabicBold";
  if (normalized === "600") return "IBMPlexArabicSemiBold";
  if (normalized === "500") return "IBMPlexArabicMedium";

  if (variant === "title") return "IBMPlexArabicSemiBold";
  if (variant === "label") return "IBMPlexArabicMedium";
  return "IBMPlexArabicRegular";
}

export const TypographyPresets: Record<TypographyVariant, TextStyle> = {
  display: { fontFamily: "CairoExtraBold", fontSize: FontSizes.displayLg },
  headline: { fontFamily: "CairoBold", fontSize: FontSizes.headlineMd },
  title: { fontFamily: "IBMPlexArabicSemiBold", fontSize: FontSizes.titleMd },
  body: { fontFamily: "IBMPlexArabicRegular", fontSize: FontSizes.bodyMd },
  label: { fontFamily: "IBMPlexArabicMedium", fontSize: FontSizes.labelMd },
  mono: { fontFamily: "IBMPlexMonoMedium", fontSize: FontSizes.monoMd },
};

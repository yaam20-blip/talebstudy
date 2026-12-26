import { Platform } from "react-native";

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
    serif: "Georgia, 'Times New Roman', serif",
    rounded: "'SF Pro Rounded', sans-serif",
    mono: "IBMPlexMonoMedium",
  },
});

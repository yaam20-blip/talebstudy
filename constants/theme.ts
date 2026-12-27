/**
 * Thin re-exports so consumers don't need to know about internal theme plumbing.
 * Full implementation lives in lib/_core/theme.ts.
 */
export {
  Colors,
  Fonts,
  SchemeColors,
  ThemeColors,
  type ColorScheme,
  type ThemeColorPalette,
} from "@/lib/_core/theme";

export { ThemeColors as AppColors } from "@/constants/colors";
export {
  AppFonts,
  FontAssets,
  FontFamilies,
  FontSizes,
  TypographyPresets,
  getArabicFontFamily,
  type TypographyVariant,
} from "@/constants/typography";
export { BorderRadius, Spacing } from "@/constants/spacing";
export { AppLocale } from "@/constants/rtl";

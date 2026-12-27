const ThemeColors = {
  primary: { light: "#102A5C", dark: "#8FB2E8" },
  background: { light: "#F6F9FD", dark: "#0B1220" },
  surface: { light: "#FFFFFF", dark: "#111B2E" },
  foreground: { light: "#121C2D", dark: "#ECEDEE" },
  muted: { light: "#4A586E", dark: "#9FB0C8" },
  border: { light: "#D5DFEC", dark: "#25344E" },
  success: { light: "#157347", dark: "#72D3A5" },
  warning: { light: "#995C00", dark: "#FACC15" },
  error: { light: "#BA1A1A", dark: "#FF9B8F" },
  academicGold: { light: "#C69214", dark: "#E0B341" },
  onAcademicGold: { light: "#121C2D", dark: "#121C2D" },
  successContainer: { light: "#E8F5EE", dark: "#173B2D" },
  onSuccessContainer: { light: "#0F5132", dark: "#E3F7ED" },
  warningContainer: { light: "#FFF4E0", dark: "#4A390F" },
  onWarningContainer: { light: "#663D00", dark: "#FFF4E0" },
  errorContainer: { light: "#FFDAD6", dark: "#4A2522" },
  onErrorContainer: { light: "#93000A", dark: "#FFDAD6" },
  "academic-gold": { light: "#C69214", dark: "#E0B341" },
  "on-academic-gold": { light: "#121C2D", dark: "#121C2D" },
  "light-primary": { light: "#102A5C", dark: "#8FB2E8" },
  "light-on-primary": { light: "#FFFFFF", dark: "#0B1220" },
  "light-primary-container": { light: "#EBF1FC", dark: "#1A2B48" },
  "light-on-primary-container": { light: "#102A5C", dark: "#DCE8FA" },
  "light-secondary": { light: "#8A6200", dark: "#E0B341" },
  "light-on-secondary": { light: "#FFFFFF", dark: "#121C2D" },
  "light-secondary-container": { light: "#FDF6E3", dark: "#4A390F" },
  "light-on-secondary-container": { light: "#5D4200", dark: "#FFF4E0" },
  "light-background": { light: "#F6F9FD", dark: "#0B1220" },
  "light-on-background": { light: "#121C2D", dark: "#ECEDEE" },
  "light-surface": { light: "#F6F9FD", dark: "#111B2E" },
  "light-surface-container-lowest": { light: "#FFFFFF", dark: "#111B2E" },
  "light-surface-container-low": { light: "#EFF4FA", dark: "#162238" },
  "light-surface-container": { light: "#E6EEF8", dark: "#1E2C45" },
  "light-surface-container-high": { light: "#DCE6F4", dark: "#283956" },
  "light-on-surface": { light: "#121C2D", dark: "#ECEDEE" },
  "light-on-surface-variant": { light: "#4A586E", dark: "#9FB0C8" },
  "light-outline": { light: "#738299", dark: "#6D82A0" },
  "light-outline-variant": { light: "#D5DFEC", dark: "#25344E" },
};

const FontFamilies = {
  sans: ["IBMPlexArabicRegular", "IBM Plex Sans Arabic", "sans-serif"],
  display: ["CairoExtraBold", "CairoBold", "Cairo", "sans-serif"],
  headline: ["CairoBold", "Cairo", "sans-serif"],
  title: ["IBMPlexArabicSemiBold", "IBM Plex Sans Arabic", "sans-serif"],
  body: ["IBMPlexArabicRegular", "IBM Plex Sans Arabic", "sans-serif"],
  label: ["IBMPlexArabicMedium", "IBM Plex Sans Arabic", "sans-serif"],
  mono: ["IBMPlexMonoMedium", "IBM Plex Mono", "monospace"],
};

const Spacing = {
  "gutter-xs": "4px",
  "gutter-sm": "8px",
  "gutter-md": "16px",
  "gutter-lg": "24px",
  "gutter-xl": "32px",
  section: "40px",
  "page-margin": "24px",
};

const BorderRadius = {
  sm: "6px",
  DEFAULT: "8px",
  md: "12px",
  lg: "16px",
  xl: "20px",
  full: "9999px",
};

const AppLocale = { language: "ar", direction: "rtl" };

module.exports = { ThemeColors, FontFamilies, Spacing, BorderRadius, AppLocale };

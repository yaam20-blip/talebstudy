import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { Appearance, View } from "react-native";
import { colorScheme as nativewindColorScheme, vars } from "nativewind";

import { SchemeColors, type ColorScheme } from "@/constants/theme";
import { getStudyStorageItem, setStudyStorageItem } from "@/lib/study-storage";

export type FontScaleMode = "normal" | "medium" | "large";

export const FONT_SCALE_MULTIPLIERS: Record<FontScaleMode, number> = {
  normal: 1,
  medium: 1.06,
  large: 1.13,
};

const THEME_STORAGE_KEY = "masari_ui_theme_mode";
const FONT_SCALE_STORAGE_KEY = "masari_ui_font_scale";

type ThemeContextValue = {
  colorScheme: ColorScheme;
  setColorScheme: (scheme: ColorScheme) => void;
  toggleColorScheme: () => void;
  fontScale: FontScaleMode;
  setFontScale: (mode: FontScaleMode) => void;
  fontMultiplier: number;
};

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [colorScheme, setColorSchemeState] = useState<ColorScheme>("light");
  const [fontScale, setFontScaleState] = useState<FontScaleMode>("normal");

  const applyScheme = useCallback((scheme: ColorScheme) => {
    nativewindColorScheme.set(scheme);
    Appearance.setColorScheme?.(scheme);
    if (typeof document !== "undefined") {
      const root = document.documentElement;
      root.dataset.theme = scheme;
      root.classList.toggle("dark", scheme === "dark");
      const palette = SchemeColors[scheme];
      Object.entries(palette).forEach(([token, value]) => {
        root.style.setProperty(`--color-${token}`, value);
      });
    }
  }, []);

  const applyFontScale = useCallback((mode: FontScaleMode) => {
    if (typeof document !== "undefined") {
      const root = document.documentElement;
      root.dataset.fontScale = mode;
    }
  }, []);

  useEffect(() => {
    let active = true;
    void Promise.all([
      getStudyStorageItem(THEME_STORAGE_KEY),
      getStudyStorageItem(FONT_SCALE_STORAGE_KEY),
    ]).then(([savedTheme, savedScale]) => {
      if (!active) return;
      if (savedTheme === "dark" || savedTheme === "light") {
        setColorSchemeState(savedTheme);
        applyScheme(savedTheme);
      }
      if (savedScale === "normal" || savedScale === "medium" || savedScale === "large") {
        setFontScaleState(savedScale);
        applyFontScale(savedScale);
      }
    });
    return () => {
      active = false;
    };
  }, [applyFontScale, applyScheme]);

  const setColorScheme = useCallback(
    (scheme: ColorScheme) => {
      setColorSchemeState(scheme);
      applyScheme(scheme);
      void setStudyStorageItem(THEME_STORAGE_KEY, scheme);
    },
    [applyScheme],
  );

  const toggleColorScheme = useCallback(() => {
    setColorSchemeState((prev) => {
      const next: ColorScheme = prev === "dark" ? "light" : "dark";
      applyScheme(next);
      void setStudyStorageItem(THEME_STORAGE_KEY, next);
      return next;
    });
  }, [applyScheme]);

  const setFontScale = useCallback(
    (mode: FontScaleMode) => {
      setFontScaleState(mode);
      applyFontScale(mode);
      void setStudyStorageItem(FONT_SCALE_STORAGE_KEY, mode);
    },
    [applyFontScale],
  );

  useEffect(() => {
    applyScheme(colorScheme);
  }, [applyScheme, colorScheme]);

  useEffect(() => {
    applyFontScale(fontScale);
  }, [applyFontScale, fontScale]);

  const themeVariables = useMemo(
    () =>
      vars({
        "color-primary": SchemeColors[colorScheme].primary,
        "color-background": SchemeColors[colorScheme].background,
        "color-surface": SchemeColors[colorScheme].surface,
        "color-foreground": SchemeColors[colorScheme].foreground,
        "color-muted": SchemeColors[colorScheme].muted,
        "color-border": SchemeColors[colorScheme].border,
        "color-success": SchemeColors[colorScheme].success,
        "color-warning": SchemeColors[colorScheme].warning,
        "color-error": SchemeColors[colorScheme].error,
      }),
    [colorScheme],
  );

  const fontMultiplier = FONT_SCALE_MULTIPLIERS[fontScale];

  const value = useMemo(
    () => ({
      colorScheme,
      setColorScheme,
      toggleColorScheme,
      fontScale,
      setFontScale,
      fontMultiplier,
    }),
    [colorScheme, setColorScheme, toggleColorScheme, fontScale, setFontScale, fontMultiplier],
  );

  return (
    <ThemeContext.Provider value={value}>
      <View style={[{ flex: 1 }, themeVariables]}>{children}</View>
    </ThemeContext.Provider>
  );
}

export function useThemeContext(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    throw new Error("useThemeContext must be used within ThemeProvider");
  }
  return ctx;
}

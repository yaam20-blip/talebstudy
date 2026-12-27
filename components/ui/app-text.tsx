import React from "react";
import { StyleSheet, Text, type TextProps, type TextStyle } from "react-native";
import { getArabicFontFamily, type TypographyVariant } from "@/constants/typography";

export interface AppTextProps extends TextProps {
  variant?: TypographyVariant;
}

/**
 * مكون نص موحد يضمن تفعيل خطوط Cairo وIBM Plex Sans Arabic على Android وiOS والويب
 * مع الحفاظ الكامل على أي `fontFamily` صريح يمرره المتصل.
 */
export function AppText({ variant = "body", style, ...props }: AppTextProps) {
  const flattened = StyleSheet.flatten(style) as TextStyle | undefined;
  const resolvedStyle = flattened?.fontFamily
    ? style
    : [{ fontFamily: getArabicFontFamily(flattened?.fontWeight, variant) }, style];

  return <Text {...props} style={resolvedStyle} />;
}

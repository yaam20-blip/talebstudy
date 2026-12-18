import { Platform, View, useWindowDimensions, type ViewProps } from "react-native";
import { SafeAreaView, type Edge } from "react-native-safe-area-context";

import { cn } from "@/lib/utils";

export interface ScreenContainerProps extends ViewProps {
  /**
   * SafeArea edges to apply. Defaults to ["top", "left", "right"].
   * Bottom is typically handled by Tab Bar.
   */
  edges?: Edge[];
  /**
   * Tailwind className for the content area.
   */
  className?: string;
  /**
   * Additional className for the outer container (background layer).
   */
  containerClassName?: string;
  /**
   * Additional className for the SafeAreaView (content layer).
   */
  safeAreaClassName?: string;
}

/**
 * حاوية الشاشة الموحدة للجوال والويب:
 * على الجوال تملأ العرض بالكامل مع احترام SafeArea،
 * وعلى شاشات الحاسوب (الويب >= 900px) توضّب المحتوى بعرض مقروء متمركز (1080px).
 */
export function ScreenContainer({
  children,
  edges = ["top", "left", "right"],
  className,
  containerClassName,
  safeAreaClassName,
  style,
  ...props
}: ScreenContainerProps) {
  const { width } = useWindowDimensions();
  const isDesktopWeb = Platform.OS === "web" && width >= 900;

  return (
    <View className={cn("flex-1", "bg-background", containerClassName)} {...props}>
      <SafeAreaView edges={edges} className={cn("flex-1", safeAreaClassName)} style={style}>
        <View
          className={cn("flex-1", className)}
          style={
            isDesktopWeb
              ? { maxWidth: 1240, width: "100%", alignSelf: "center", paddingHorizontal: 14 }
              : undefined
          }
        >
          {children}
        </View>
      </SafeAreaView>
    </View>
  );
}

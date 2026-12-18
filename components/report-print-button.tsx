import { MaterialIcons } from "@expo/vector-icons";
import { useState } from "react";
import { Platform, Pressable, Share, StyleSheet, Text } from "react-native";

import { buildOfficialArabicReportHtml, type PrintableReportSpec } from "@/shared/printable-reports";

const navy = "#0D2747";
const gold = "#F5C451";

export function ReportPrintButton({
  label = "طباعة / تصدير PDF",
  buildSpec,
  variant = "gold",
}: {
  label?: string;
  buildSpec: () => PrintableReportSpec;
  variant?: "gold" | "navy";
}) {
  const [status, setStatus] = useState<string | null>(null);

  const handleExport = async () => {
    try {
      const spec = buildSpec();
      const html = buildOfficialArabicReportHtml(spec);

      if (Platform.OS === "web" && typeof window !== "undefined") {
        const win = window.open("", "_blank", "noopener,noreferrer");
        if (win) {
          win.document.open();
          win.document.write(html);
          win.document.close();
          setStatus("تم فتح التقرير للطباعة / PDF");
        } else {
          // تنزيل مباشر لملف HTML الرسمي كبديل إذا حظر المتصفح النوافذ المنبثقة
          const blob = new Blob([html], { type: "text/html;charset=utf-8" });
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = `masari-report-${new Date().toISOString().slice(0, 10)}.html`;
          a.click();
          URL.revokeObjectURL(url);
          setStatus("تم تنزيل ملف التقرير الرسمي");
        }
      } else {
        const summaryLines = [
          `منصة مساري التعليمي — ${spec.organizationName}`,
          spec.title,
          spec.subtitle,
          ...spec.kpis.map((k) => `• ${k.label}: ${k.value}`),
        ].join("\n");
        await Share.share({ title: spec.title, message: summaryLines });
        setStatus("تمت مشاركة ملخص التقرير");
      }
      setTimeout(() => setStatus(null), 3500);
    } catch {
      setStatus("تعذر تجهيز التقرير حالياً");
    }
  };

  const isGold = variant === "gold";

  return (
    <Pressable
      onPress={handleExport}
      style={[styles.btn, isGold ? styles.goldBtn : styles.navyBtn]}
      accessibilityRole="button"
      accessibilityLabel={label}
    >
      <MaterialIcons name="picture-as-pdf" size={16} color={isGold ? navy : "#fff"} />
      <Text style={[styles.text, isGold ? styles.goldText : styles.navyText]}>
        {status ?? label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  btn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  goldBtn: { backgroundColor: gold },
  navyBtn: { backgroundColor: navy },
  text: { fontSize: 11, fontWeight: "900" },
  goldText: { color: navy },
  navyText: { color: "#fff" },
});

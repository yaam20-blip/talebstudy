import { MaterialIcons } from "@expo/vector-icons";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { AcademicPalette } from "@/constants/colors";

export const ink = AcademicPalette.text;
export const muted = AcademicPalette.muted;
export const navy = AcademicPalette.navy;
export const sky = "#1D5FAF";
export const border = AcademicPalette.border;

export function PaginationBar({
  page,
  count,
  pageSize,
  onChange,
}: {
  page: number;
  count: number;
  pageSize: number;
  onChange: (nextPage: number) => void;
}) {
  const hasPrev = page > 0;
  const hasNext = count >= pageSize;
  if (!hasPrev && !hasNext) return null;
  return (
    <View style={styles.paginationRow}>
      <Pressable
        disabled={!hasPrev}
        onPress={() => onChange(Math.max(0, page - 1))}
        style={[styles.pageButton, !hasPrev && styles.disabled]}
        accessibilityRole="button"
      >
        <Text style={styles.pageButtonText}>السابق</Text>
      </Pressable>
      <Text style={styles.pageIndicator}>صفحة {page + 1}</Text>
      <Pressable
        disabled={!hasNext}
        onPress={() => onChange(page + 1)}
        style={[styles.pageButton, !hasNext && styles.disabled]}
        accessibilityRole="button"
      >
        <Text style={styles.pageButtonText}>التالي</Text>
      </Pressable>
    </View>
  );
}

export function SectionTitle({ title, icon }: { title: string; icon: keyof typeof MaterialIcons.glyphMap }) {
  return (
    <View style={styles.sectionTitle}>
      <MaterialIcons name={icon} size={19} color={sky} />
      <Text style={styles.sectionText}>{title}</Text>
    </View>
  );
}

export function PrimaryButton({ label, onPress, disabled }: { label: string; onPress: () => void; disabled?: boolean }) {
  return (
    <Pressable onPress={onPress} disabled={disabled} style={[styles.primary, disabled && styles.disabled]}>
      <Text style={styles.primaryText}>{label}</Text>
    </Pressable>
  );
}

export function Stat({ label, value, icon }: { label: string; value: string; icon: keyof typeof MaterialIcons.glyphMap }) {
  return (
    <View style={styles.stat}>
      <MaterialIcons name={icon} size={19} color={sky} />
      <Text style={styles.statValue}>{value}</Text>
      <Text style={styles.statLabel}>{label}</Text>
    </View>
  );
}

export const styles = StyleSheet.create({
  scroll: { paddingHorizontal: 20, paddingTop: 20, paddingBottom: 38, writingDirection: "rtl" },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 18 },
  headerCopy: { flex: 1 },
  title: { color: ink, fontSize: 26, fontWeight: "900", textAlign: "right" },
  subtitle: { color: muted, fontSize: 12, marginTop: 5, textAlign: "right" },
  headerIcon: { width: 48, height: 48, borderRadius: 16, backgroundColor: "#EAF3FF", alignItems: "center", justifyContent: "center" },
  schoolPicker: { backgroundColor: navy, borderRadius: 18, padding: 16, marginBottom: 12 },
  label: { color: "#B5CCE7", fontSize: 11, textAlign: "right" },
  subLabel: { color: muted, fontSize: 11, fontWeight: "800", textAlign: "right", marginTop: 6, marginBottom: 6 },
  schoolName: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 8 },
  schoolText: { color: "#fff", fontSize: 16, fontWeight: "900" },
  stats: { flexDirection: "row", gap: 9, marginBottom: 16 },
  stat: { flex: 1, backgroundColor: "#fff", borderRadius: 16, borderWidth: 1, borderColor: border, padding: 13, alignItems: "center" },
  statValue: { color: ink, fontSize: 21, fontWeight: "900", marginTop: 5 },
  statLabel: { color: muted, fontSize: 10, marginTop: 2 },
  subTabBar: { gap: 8, paddingBottom: 16 },
  subTab: { flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: "#fff", borderWidth: 1, borderColor: "#C3CFDC", borderRadius: 12, paddingHorizontal: 13, paddingVertical: 9 },
  subTabActive: { backgroundColor: navy, borderColor: navy },
  subTabText: { color: ink, fontSize: 12, fontWeight: "800" },
  subTabTextActive: { color: "#fff" },
  sectionTitle: { flexDirection: "row", alignItems: "center", gap: 7, marginBottom: 9, marginTop: 4 },
  sectionText: { color: ink, fontSize: 16, fontWeight: "900" },
  card: { backgroundColor: "#fff", borderRadius: 18, borderWidth: 1, borderColor: border, padding: 14, marginBottom: 18 },
  input: { height: 46, borderWidth: 1, borderColor: "#AEBCCD", borderRadius: 12, paddingHorizontal: 12, color: ink, marginBottom: 9, fontSize: 12 },
  multilineInput: { height: 84, paddingTop: 10 },
  primary: { backgroundColor: sky, borderRadius: 12, paddingVertical: 12, alignItems: "center", marginTop: 2 },
  primaryText: { color: "#fff", fontSize: 12, fontWeight: "900" },
  disabled: { opacity: 0.45 },
  listRow: { flexDirection: "row", alignItems: "center", borderBottomWidth: 1, borderBottomColor: "#EDF1F6", paddingVertical: 10, gap: 9 },
  selectedRow: { backgroundColor: "#EAF3FF", borderRadius: 10, paddingHorizontal: 8 },
  rowIcon: { width: 32, height: 32, borderRadius: 10, backgroundColor: "#EAF3FF", alignItems: "center", justifyContent: "center" },
  colorDot: { width: 12, height: 12, borderRadius: 6 },
  rowCopy: { flex: 1 },
  rowTitle: { color: ink, fontSize: 13, fontWeight: "800", textAlign: "right" },
  rowMeta: { color: muted, fontSize: 10, marginTop: 3, textAlign: "right" },
  smallButton: { borderRadius: 9, paddingHorizontal: 9, paddingVertical: 7, backgroundColor: "#F5F8FC" },
  smallButtonText: { color: sky, fontSize: 10, fontWeight: "800" },
  paginationRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 12, paddingTop: 10, borderTopWidth: 1, borderTopColor: "#EDF1F6" },
  pageButton: { borderRadius: 10, paddingHorizontal: 14, paddingVertical: 8, backgroundColor: "#EAF3FF" },
  pageButtonText: { color: sky, fontSize: 11, fontWeight: "800" },
  pageIndicator: { color: muted, fontSize: 11, fontWeight: "700" },
  message: { color: muted, textAlign: "center", fontSize: 11, lineHeight: 17 },
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 30 },
  emptyTitle: { color: ink, fontSize: 16, fontWeight: "900", marginTop: 10, textAlign: "center" },
  emptyText: { color: muted, fontSize: 12, lineHeight: 19, marginTop: 6, textAlign: "center" },
  roleRow: { flexDirection: "row", flexWrap: "wrap", gap: 7, marginBottom: 9 },
  roleChip: { borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8, backgroundColor: "#F5F8FC", borderWidth: 1, borderColor: "#C3CFDC" },
  roleChipActive: { backgroundColor: "#EAF3FF", borderColor: sky },
  roleText: { color: muted, fontSize: 11, fontWeight: "700" },
  roleTextActive: { color: sky },
  muted: { color: muted, fontSize: 11, textAlign: "right" },
});

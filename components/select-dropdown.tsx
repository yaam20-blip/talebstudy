import { MaterialIcons } from "@expo/vector-icons";
import { useMemo, useState } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

const navy = "#0D2747";
const ink = "#12233B";
const muted = "#4F6075";
const sky = "#1D5FAF";
const border = "#D7E1EC";

export type SelectOption = {
  value: string;
  label: string;
  subtitle?: string | null;
  color?: string | null;
};

export function SelectDropdown({
  label,
  placeholder,
  options,
  value,
  onChange,
  searchable = false,
  emptyText = "لا توجد خيارات متاحة.",
}: {
  label?: string;
  placeholder: string;
  options: SelectOption[];
  value: string | null | undefined;
  onChange: (value: string) => void;
  searchable?: boolean;
  emptyText?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");

  const selected = useMemo(
    () => options.find((opt) => opt.value === value) ?? null,
    [options, value],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter(
      (opt) =>
        opt.label.toLowerCase().includes(q) ||
        (opt.subtitle ? opt.subtitle.toLowerCase().includes(q) : false),
    );
  }, [options, query]);

  const handleSelect = (val: string) => {
    onChange(val);
    setOpen(false);
    setQuery("");
  };

  return (
    <View style={styles.wrap}>
      {label ? <Text style={styles.label}>{label}</Text> : null}
      <Pressable
        onPress={() => setOpen(true)}
        accessibilityRole="button"
        accessibilityLabel={label ? `${label}: ${selected?.label ?? placeholder}` : (selected?.label ?? placeholder)}
        style={({ pressed }) => [styles.trigger, pressed && styles.triggerPressed]}
      >
        <MaterialIcons name={open ? "keyboard-arrow-up" : "keyboard-arrow-down"} size={22} color={muted} />
        <View style={styles.triggerCopy}>
          <Text style={[styles.triggerText, !selected && styles.placeholderText]} numberOfLines={1}>
            {selected ? selected.label : placeholder}
          </Text>
          {selected?.subtitle ? (
            <Text style={styles.triggerSub} numberOfLines={1}>
              {selected.subtitle}
            </Text>
          ) : null}
        </View>
        {selected?.color ? (
          <View style={[styles.colorDot, { backgroundColor: selected.color }]} accessible={false} />
        ) : null}
      </Pressable>

      <Modal
        visible={open}
        transparent
        animationType="fade"
        onRequestClose={() => setOpen(false)}
      >
        <Pressable style={styles.backdrop} onPress={() => setOpen(false)}>
          <Pressable style={styles.sheet} onPress={(e) => e.stopPropagation()}>
            <View style={styles.sheetHeader}>
              <Pressable onPress={() => setOpen(false)} style={styles.closeBtn} accessibilityRole="button" accessibilityLabel="إغلاق القائمة">
                <MaterialIcons name="close" size={20} color={ink} />
              </Pressable>
              <Text style={styles.sheetTitle}>{label || placeholder}</Text>
            </View>

            {searchable && options.length > 6 ? (
              <TextInput
                value={query}
                onChangeText={setQuery}
                placeholder="ابحث داخل القائمة..."
                placeholderTextColor={muted}
                style={styles.searchInput}
                textAlign="right"
              />
            ) : null}

            <ScrollView style={styles.list} showsVerticalScrollIndicator={false}>
              {filtered.length ? (
                filtered.map((opt) => {
                  const isActive = opt.value === value;
                  return (
                    <Pressable
                      key={opt.value}
                      onPress={() => handleSelect(opt.value)}
                      accessibilityRole="button"
                      accessibilityState={{ selected: isActive }}
                      style={[styles.optionRow, isActive && styles.optionRowActive]}
                    >
                      <MaterialIcons
                        name={isActive ? "check-circle" : "radio-button-unchecked"}
                        size={19}
                        color={isActive ? sky : "#94A3B8"}
                      />
                      <View style={styles.optionCopy}>
                        <Text style={[styles.optionLabel, isActive && styles.optionLabelActive]}>
                          {opt.label}
                        </Text>
                        {opt.subtitle ? <Text style={styles.optionSub}>{opt.subtitle}</Text> : null}
                      </View>
                      {opt.color ? (
                        <View style={[styles.colorDot, { backgroundColor: opt.color }]} accessible={false} />
                      ) : null}
                    </Pressable>
                  );
                })
              ) : (
                <Text style={styles.emptyText}>{emptyText}</Text>
              )}
            </ScrollView>
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { marginBottom: 10 },
  label: { color: ink, fontSize: 12, fontWeight: "800", textAlign: "right", marginBottom: 6 },
  trigger: {
    minHeight: 46,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: border,
    backgroundColor: "#F8FBFF",
    paddingHorizontal: 12,
    paddingVertical: 9,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  triggerPressed: { opacity: 0.85 },
  triggerCopy: { flex: 1 },
  triggerText: { color: ink, fontSize: 13, fontWeight: "800", textAlign: "right" },
  placeholderText: { color: muted, fontWeight: "600" },
  triggerSub: { color: muted, fontSize: 11, textAlign: "right", marginTop: 2 },
  colorDot: { width: 10, height: 10, borderRadius: 5 },
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(13, 39, 71, 0.45)",
    justifyContent: "center",
    paddingHorizontal: 20,
    paddingVertical: 32,
  },
  sheet: {
    backgroundColor: "#fff",
    borderRadius: 18,
    maxHeight: "80%",
    padding: 16,
    borderWidth: 1,
    borderColor: border,
  },
  sheetHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 12,
  },
  sheetTitle: { color: navy, fontSize: 15, fontWeight: "900", textAlign: "right", flex: 1 },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: "#F1F5F9",
    alignItems: "center",
    justifyContent: "center",
  },
  searchInput: {
    height: 42,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: border,
    backgroundColor: "#F8FBFF",
    paddingHorizontal: 12,
    color: ink,
    fontSize: 13,
    marginBottom: 10,
  },
  list: { maxHeight: 380 },
  optionRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingVertical: 11,
    paddingHorizontal: 10,
    borderRadius: 12,
    marginBottom: 4,
  },
  optionRowActive: { backgroundColor: "#EAF3FF" },
  optionCopy: { flex: 1 },
  optionLabel: { color: ink, fontSize: 13, fontWeight: "700", textAlign: "right" },
  optionLabelActive: { color: sky, fontWeight: "900" },
  optionSub: { color: muted, fontSize: 11, textAlign: "right", marginTop: 2 },
  emptyText: { color: muted, fontSize: 12, textAlign: "center", paddingVertical: 18 },
});

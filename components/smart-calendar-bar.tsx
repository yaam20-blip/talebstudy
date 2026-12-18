import { MaterialIcons } from "@expo/vector-icons";
import { useMemo, useState } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import {
  ARABIC_SHORT_WEEKDAYS,
  buildMonthCalendarGrid,
  buildWeekStrip,
  formatArabicGregorianDate,
  formatArabicHijriDate,
  formatArabicMonthYear,
  parseDateKey,
  shiftDateKey,
  type CalendarTaskItem,
} from "@/shared/student-calendar";

const navy = "#0D2747";
const sky = "#1D5FAF";
const ink = "#12233B";
const muted = "#4F6075";
const border = "#D7E1EC";
const green = "#16865A";
const amber = "#B54708";
const red = "#B42318";

export function SmartCalendarBar({
  selectedDate,
  todayKey,
  tasks,
  onSelectDate,
}: {
  selectedDate: string;
  todayKey: string;
  tasks: CalendarTaskItem[];
  onSelectDate: (dateKey: string) => void;
}) {
  const [monthOpen, setMonthOpen] = useState(false);
  const parsedSelected = parseDateKey(selectedDate);
  const [viewYear, setViewYear] = useState(parsedSelected.year);
  const [viewMonth, setViewMonth] = useState(parsedSelected.monthIndex);

  const isTodaySelected = selectedDate === todayKey;
  const gregorianLabel = useMemo(() => formatArabicGregorianDate(selectedDate), [selectedDate]);
  const hijriLabel = useMemo(() => formatArabicHijriDate(selectedDate), [selectedDate]);
  const weekDays = useMemo(() => buildWeekStrip(selectedDate, tasks, todayKey), [selectedDate, tasks, todayKey]);
  const monthCells = useMemo(
    () => (monthOpen ? buildMonthCalendarGrid(viewYear, viewMonth, tasks, todayKey) : []),
    [monthOpen, tasks, todayKey, viewMonth, viewYear],
  );

  const openMonthModal = () => {
    const p = parseDateKey(selectedDate);
    setViewYear(p.year);
    setViewMonth(p.monthIndex);
    setMonthOpen(true);
  };

  const shiftMonth = (delta: number) => {
    const next = new Date(Date.UTC(viewYear, viewMonth + delta, 15));
    setViewYear(next.getUTCFullYear());
    setViewMonth(next.getUTCMonth());
  };

  const pickDate = (dateKey: string) => {
    onSelectDate(dateKey);
    setMonthOpen(false);
  };

  return (
    <View style={styles.card}>
      {/* شريط التحكم بالتاريخ */}
      <View style={styles.headerRow}>
        <Pressable
          onPress={() => onSelectDate(shiftDateKey(selectedDate, -1))}
          style={({ pressed }) => [styles.navBtn, pressed && styles.pressed]}
          accessibilityRole="button"
          accessibilityLabel="اليوم السابق"
        >
          <MaterialIcons name="chevron-right" size={22} color={navy} />
        </Pressable>

        <Pressable
          onPress={openMonthModal}
          style={({ pressed }) => [styles.dateTrigger, pressed && styles.pressed]}
          accessibilityRole="button"
          accessibilityLabel={`التاريخ المختار ${gregorianLabel}. اضغط لفتح التقويم الشهري`}
        >
          <View style={styles.dateTitleRow}>
            <MaterialIcons name="calendar-month" size={18} color={sky} />
            <Text style={styles.gregorianText} numberOfLines={1}>
              {gregorianLabel}
            </Text>
          </View>
          {hijriLabel ? (
            <Text style={styles.hijriText} numberOfLines={1}>
              {hijriLabel} · اضغط لفتح التقويم الشهري
            </Text>
          ) : (
            <Text style={styles.hijriText}>اضغط لفتح التقويم الشهري</Text>
          )}
        </Pressable>

        <Pressable
          onPress={() => onSelectDate(shiftDateKey(selectedDate, 1))}
          style={({ pressed }) => [styles.navBtn, pressed && styles.pressed]}
          accessibilityRole="button"
          accessibilityLabel="اليوم التالي"
        >
          <MaterialIcons name="chevron-left" size={22} color={navy} />
        </Pressable>
      </View>

      {/* شريط حالة اليوم المختار + زر العودة إلى اليوم */}
      <View style={styles.subBar}>
        <View style={[styles.badge, isTodaySelected ? styles.badgeToday : styles.badgeOther]}>
          <MaterialIcons
            name={isTodaySelected ? "today" : "event"}
            size={14}
            color={isTodaySelected ? sky : amber}
          />
          <Text style={[styles.badgeText, isTodaySelected ? styles.badgeTextToday : styles.badgeTextOther]}>
            {isTodaySelected
              ? "تعرض بيانات اليوم الحالي"
              : selectedDate < todayKey
                ? `عرض تاريخ سابق (${selectedDate})`
                : `عرض تاريخ قادم (${selectedDate})`}
          </Text>
        </View>
        {!isTodaySelected ? (
          <Pressable
            onPress={() => onSelectDate(todayKey)}
            style={({ pressed }) => [styles.todayBtn, pressed && styles.pressed]}
            accessibilityRole="button"
            accessibilityLabel="العودة إلى اليوم الحالي"
          >
            <MaterialIcons name="restore" size={14} color="#fff" />
            <Text style={styles.todayBtnText}>العودة لليوم</Text>
          </Pressable>
        ) : null}
      </View>

      {/* شريط الأسبوع التفاعلي */}
      <View style={styles.weekRow}>
        {weekDays.map((d) => {
          const isSelected = d.dateKey === selectedDate;
          return (
            <Pressable
              key={d.dateKey}
              onPress={() => onSelectDate(d.dateKey)}
              accessibilityRole="button"
              accessibilityState={{ selected: isSelected }}
              accessibilityLabel={`${d.weekdayShort} ${d.dayNumber}، ${d.totalCount} مهام`}
              style={[
                styles.dayCell,
                isSelected && styles.dayCellSelected,
                !isSelected && d.isToday && styles.dayCellToday,
              ]}
            >
              <Text style={[styles.dayWeekText, isSelected && styles.dayTextSelected]}>
                {d.weekdayShort}
              </Text>
              <Text style={[styles.dayNumText, isSelected && styles.dayTextSelected]}>
                {d.dayNumber}
              </Text>
              <View style={styles.dotsRow}>
                {d.isAllCompleted ? (
                  <MaterialIcons name="check-circle" size={12} color={isSelected ? "#86EFAC" : green} />
                ) : (
                  <>
                    {d.hasExam ? <View style={[styles.dot, { backgroundColor: amber }]} /> : null}
                    {d.overdueCount > 0 ? <View style={[styles.dot, { backgroundColor: red }]} /> : null}
                    {d.totalCount > 0 && !d.hasExam && d.overdueCount === 0 ? (
                      <View style={[styles.dot, { backgroundColor: isSelected ? "#9CC7FF" : sky }]} />
                    ) : null}
                  </>
                )}
              </View>
              {d.totalCount > 0 ? (
                <Text style={[styles.dayCountText, isSelected && styles.dayTextSelected]}>
                  {d.totalCount}
                </Text>
              ) : (
                <Text style={styles.dayCountEmpty}>-</Text>
              )}
            </Pressable>
          );
        })}
      </View>

      {/* نافذة التقويم الشهري الكامل */}
      <Modal visible={monthOpen} transparent animationType="fade" onRequestClose={() => setMonthOpen(false)}>
        <Pressable style={styles.backdrop} onPress={() => setMonthOpen(false)}>
          <Pressable style={styles.modalCard} onPress={(e) => e.stopPropagation()}>
            <View style={styles.modalHeader}>
              <Pressable onPress={() => setMonthOpen(false)} style={styles.closeBtn} accessibilityRole="button" accessibilityLabel="إغلاق التقويم">
                <MaterialIcons name="close" size={20} color={ink} />
              </Pressable>
              <Text style={styles.modalTitle}>التقويم الشهري الذكي</Text>
              <Pressable onPress={() => pickDate(todayKey)} style={styles.modalTodayBtn} accessibilityRole="button">
                <Text style={styles.modalTodayText}>اليوم</Text>
              </Pressable>
            </View>

            <View style={styles.monthNavRow}>
              <Pressable onPress={() => shiftMonth(-1)} style={styles.navBtn} accessibilityRole="button" accessibilityLabel="الشهر السابق">
                <MaterialIcons name="chevron-right" size={22} color={navy} />
              </Pressable>
              <Text style={styles.monthLabel}>{formatArabicMonthYear(viewYear, viewMonth)}</Text>
              <Pressable onPress={() => shiftMonth(1)} style={styles.navBtn} accessibilityRole="button" accessibilityLabel="الشهر التالي">
                <MaterialIcons name="chevron-left" size={22} color={navy} />
              </Pressable>
            </View>

            <View style={styles.weekdayHeaderRow}>
              {ARABIC_SHORT_WEEKDAYS.map((w) => (
                <Text key={w} style={styles.weekdayHeaderText}>
                  {w}
                </Text>
              ))}
            </View>

            <ScrollView showsVerticalScrollIndicator={false}>
              <View style={styles.monthGrid}>
                {monthCells.map((cell, idx) => {
                  if (!cell) return <View key={`empty-${idx}`} style={styles.gridCellEmpty} />;
                  const isSelected = cell.dateKey === selectedDate;
                  return (
                    <Pressable
                      key={cell.dateKey}
                      onPress={() => pickDate(cell.dateKey)}
                      accessibilityRole="button"
                      accessibilityState={{ selected: isSelected }}
                      style={[
                        styles.gridCell,
                        isSelected && styles.gridCellSelected,
                        !isSelected && cell.isToday && styles.gridCellToday,
                      ]}
                    >
                      <Text style={[styles.gridDayNum, isSelected && styles.dayTextSelected]}>
                        {cell.dayNumber}
                      </Text>
                      <View style={styles.dotsRow}>
                        {cell.isAllCompleted ? (
                          <MaterialIcons name="check-circle" size={11} color={isSelected ? "#86EFAC" : green} />
                        ) : (
                          <>
                            {cell.hasExam ? <View style={[styles.dot, { backgroundColor: amber }]} /> : null}
                            {cell.overdueCount > 0 ? <View style={[styles.dot, { backgroundColor: red }]} /> : null}
                            {cell.totalCount > 0 && !cell.hasExam && cell.overdueCount === 0 ? (
                              <View style={[styles.dot, { backgroundColor: isSelected ? "#9CC7FF" : sky }]} />
                            ) : null}
                          </>
                        )}
                      </View>
                      {cell.totalCount > 0 ? (
                        <Text style={[styles.gridCount, isSelected && styles.dayTextSelected]}>
                          {cell.totalCount}
                        </Text>
                      ) : null}
                    </Pressable>
                  );
                })}
              </View>
            </ScrollView>

            <View style={styles.legendRow}>
              <View style={styles.legendItem}>
                <View style={[styles.dot, { backgroundColor: sky }]} />
                <Text style={styles.legendText}>مهام/واجبات</Text>
              </View>
              <View style={styles.legendItem}>
                <View style={[styles.dot, { backgroundColor: amber }]} />
                <Text style={styles.legendText}>اختبار</Text>
              </View>
              <View style={styles.legendItem}>
                <View style={[styles.dot, { backgroundColor: red }]} />
                <Text style={styles.legendText}>متأخرة</Text>
              </View>
              <View style={styles.legendItem}>
                <MaterialIcons name="check-circle" size={12} color={green} />
                <Text style={styles.legendText}>يوم مكتمل</Text>
              </View>
            </View>
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: "#fff",
    borderRadius: 20,
    padding: 13,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: border,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  navBtn: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: "#EEF4FC",
    alignItems: "center",
    justifyContent: "center",
  },
  dateTrigger: {
    flex: 1,
    backgroundColor: "#F8FBFF",
    borderRadius: 13,
    borderWidth: 1,
    borderColor: "#DCE7F5",
    paddingVertical: 8,
    paddingHorizontal: 10,
    alignItems: "center",
  },
  dateTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  gregorianText: {
    color: navy,
    fontSize: 13,
    fontWeight: "900",
    textAlign: "center",
  },
  hijriText: {
    color: muted,
    fontSize: 10,
    fontWeight: "700",
    marginTop: 3,
    textAlign: "center",
  },
  subBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: 10,
    gap: 8,
  },
  badge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 99,
  },
  badgeToday: { backgroundColor: "#EAF3FF" },
  badgeOther: { backgroundColor: "#FFF4E5" },
  badgeText: { fontSize: 11, fontWeight: "800" },
  badgeTextToday: { color: sky },
  badgeTextOther: { color: amber },
  todayBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: navy,
    borderRadius: 99,
    paddingHorizontal: 11,
    paddingVertical: 6,
  },
  todayBtnText: { color: "#fff", fontSize: 11, fontWeight: "800" },
  weekRow: {
    flexDirection: "row",
    gap: 5,
    marginTop: 11,
  },
  dayCell: {
    flex: 1,
    borderRadius: 13,
    paddingVertical: 7,
    paddingHorizontal: 2,
    alignItems: "center",
    backgroundColor: "#F8FBFF",
    borderWidth: 1,
    borderColor: "#E3EDF8",
  },
  dayCellSelected: {
    backgroundColor: navy,
    borderColor: navy,
  },
  dayCellToday: {
    borderColor: sky,
    borderWidth: 1.5,
  },
  dayWeekText: { color: muted, fontSize: 9, fontWeight: "800" },
  dayNumText: { color: ink, fontSize: 13, fontWeight: "900", marginTop: 2 },
  dayTextSelected: { color: "#fff" },
  dotsRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 2,
    minHeight: 13,
    marginTop: 2,
  },
  dot: { width: 5, height: 5, borderRadius: 3 },
  dayCountText: { color: sky, fontSize: 9, fontWeight: "900" },
  dayCountEmpty: { color: "#CBD5E1", fontSize: 9 },
  pressed: { opacity: 0.8 },
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(13, 39, 71, 0.48)",
    justifyContent: "center",
    padding: 18,
  },
  modalCard: {
    backgroundColor: "#fff",
    borderRadius: 20,
    padding: 16,
    borderWidth: 1,
    borderColor: border,
    maxHeight: "86%",
  },
  modalHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 12,
  },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: "#F1F5F9",
    alignItems: "center",
    justifyContent: "center",
  },
  modalTitle: { color: navy, fontSize: 15, fontWeight: "900" },
  modalTodayBtn: {
    backgroundColor: "#EAF3FF",
    borderRadius: 10,
    paddingHorizontal: 11,
    paddingVertical: 7,
  },
  modalTodayText: { color: sky, fontSize: 12, fontWeight: "900" },
  monthNavRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 10,
  },
  monthLabel: { color: ink, fontSize: 14, fontWeight: "900" },
  weekdayHeaderRow: {
    flexDirection: "row",
    marginBottom: 6,
  },
  weekdayHeaderText: {
    flex: 1,
    textAlign: "center",
    color: muted,
    fontSize: 11,
    fontWeight: "800",
  },
  monthGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
  },
  gridCellEmpty: {
    width: "14.285%",
    height: 54,
  },
  gridCell: {
    width: "14.285%",
    height: 54,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 11,
    borderWidth: 1,
    borderColor: "transparent",
  },
  gridCellSelected: {
    backgroundColor: navy,
  },
  gridCellToday: {
    backgroundColor: "#EAF3FF",
    borderColor: sky,
  },
  gridDayNum: { color: ink, fontSize: 12, fontWeight: "800" },
  gridCount: { color: sky, fontSize: 9, fontWeight: "900" },
  legendRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "space-between",
    gap: 8,
    marginTop: 12,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: "#E8EEF5",
  },
  legendItem: { flexDirection: "row", alignItems: "center", gap: 4 },
  legendText: { color: muted, fontSize: 10, fontWeight: "700" },
});

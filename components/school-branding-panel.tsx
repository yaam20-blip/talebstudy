import { MaterialIcons } from "@expo/vector-icons";
import { useRef, useState } from "react";
import { Image, Platform, Pressable, StyleSheet, Text, TextInput, View } from "react-native";

import { DEFAULT_BRAND_LOGO, useBrand } from "@/lib/branding-provider";
import { trpc } from "@/lib/trpc";
import {
  BRAND_COLOR_PRESETS,
  DEFAULT_BRAND_IDENTITY,
  darkenHexColor,
  isValidHexColor,
} from "@/shared/branding";

const ink = "#0E241E";
const muted = "#4A635B";
const okGreen = "#15803D";
const danger = "#B42318";

export function SchoolBrandingPanel({ schoolId }: { schoolId: string }) {
  const { brand, refetchBranding } = useBrand();
  const utils = trpc.useUtils();
  const schoolBrandingQuery = trpc.school.getBranding.useQuery({ schoolId }, { retry: false });
  const updateMut = trpc.school.updateBranding.useMutation();

  const current = schoolBrandingQuery.data ?? brand;

  const [displayName, setDisplayName] = useState<string | null>(null);
  const [slogan, setSlogan] = useState<string | null>(null);
  const [primaryColor, setPrimaryColor] = useState<string | null>(null);
  const [secondaryColor, setSecondaryColor] = useState<string | null>(null);
  const [accentColor, setAccentColor] = useState<string | null>(null);
  const [pendingLogoDataUrl, setPendingLogoDataUrl] = useState<string | null>(null);
  const [clearLogo, setClearLogo] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const effectiveName = displayName ?? current.displayName;
  const effectiveSlogan = slogan ?? current.slogan;
  const effectivePrimary = primaryColor ?? current.primaryColor;
  const effectiveSecondary = secondaryColor ?? current.secondaryColor;
  const effectiveAccent = accentColor ?? current.accentColor;
  const previewDark = darkenHexColor(effectivePrimary, 0.72);

  const previewLogoSource = pendingLogoDataUrl
    ? { uri: pendingLogoDataUrl }
    : !clearLogo && current.logoUrl
      ? { uri: current.logoUrl }
      : DEFAULT_BRAND_LOGO;

  const handlePickLogoFile = (file: File | null | undefined) => {
    if (!file) return;
    if (!["image/png", "image/jpeg", "image/jpg", "image/webp"].includes(file.type)) {
      setFeedback({ type: "err", text: "يرجى اختيار ملف صورة بصيغة PNG أو JPG أو WebP فقط." });
      return;
    }
    if (file.size > 1_450_000) {
      setFeedback({ type: "err", text: "حجم الشعار يتجاوز 1.4 ميجابايت. يرجى ضغط الصورة قبل الرفع." });
      return;
    }
    setFeedback(null);
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setPendingLogoDataUrl(reader.result);
        setClearLogo(false);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSave = async () => {
    setFeedback(null);
    if (!isValidHexColor(effectivePrimary) || !isValidHexColor(effectiveSecondary) || !isValidHexColor(effectiveAccent)) {
      setFeedback({ type: "err", text: "يرجى التأكد من صيغة الألوان السداسية مثل #064E3B و #EAB308." });
      return;
    }
    try {
      await updateMut.mutateAsync({
        schoolId,
        displayName: effectiveName.trim() || null,
        slogan: effectiveSlogan.trim() || null,
        primaryColor: effectivePrimary.trim().toUpperCase(),
        secondaryColor: effectiveSecondary.trim().toUpperCase(),
        accentColor: effectiveAccent.trim().toUpperCase(),
        logoDataUrl: pendingLogoDataUrl ?? undefined,
        clearLogo: clearLogo || undefined,
      });
      setPendingLogoDataUrl(null);
      setClearLogo(false);
      await Promise.all([
        schoolBrandingQuery.refetch(),
        utils.school.getBranding.invalidate(),
      ]);
      refetchBranding();
      setFeedback({
        type: "ok",
        text: "تم حفظ الهوية البصرية للمدرسة بنجاح! ستظهر فوراً لجميع طلاب ومعلمي وأولياء أمور المدرسة.",
      });
    } catch (err) {
      setFeedback({
        type: "err",
        text: err instanceof Error ? err.message : "تعذر حفظ الهوية البصرية حالياً.",
      });
    }
  };

  const handleResetDefault = () => {
    setDisplayName(DEFAULT_BRAND_IDENTITY.displayName);
    setSlogan(DEFAULT_BRAND_IDENTITY.slogan);
    setPrimaryColor(DEFAULT_BRAND_IDENTITY.primaryColor);
    setSecondaryColor(DEFAULT_BRAND_IDENTITY.secondaryColor);
    setAccentColor(DEFAULT_BRAND_IDENTITY.accentColor);
    setPendingLogoDataUrl(null);
    setClearLogo(true);
    setFeedback(null);
  };

  return (
    <View style={styles.wrap}>
      {/* معاينة حية للهوية البصرية */}
      <View style={[styles.previewBanner, { backgroundColor: previewDark, borderColor: `${effectiveAccent}66` }]}>
        <View style={[styles.previewLogoFrame, { borderColor: effectiveAccent }]}>
          <Image source={previewLogoSource} style={styles.previewLogo} resizeMode="cover" />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={[styles.previewBadge, { color: effectiveAccent }]}>معاينة مباشرة للهوية البصرية</Text>
          <Text style={styles.previewName} numberOfLines={1}>
            {effectiveName}
          </Text>
          <Text style={styles.previewSlogan} numberOfLines={2}>
            {effectiveSlogan}
          </Text>
        </View>
      </View>

      {feedback ? (
        <View style={[styles.feedback, feedback.type === "ok" ? styles.feedbackOk : styles.feedbackErr]}>
          <Text style={[styles.feedbackText, { color: feedback.type === "ok" ? okGreen : danger }]}>
            {feedback.text}
          </Text>
        </View>
      ) : null}

      <View style={styles.card}>
        <Text style={styles.title}>بيانات الهوية الرسمية للمدرسة</Text>

        <Text style={styles.label}>الاسم الرسمي الظاهر للمدرسة</Text>
        <TextInput
          value={effectiveName}
          onChangeText={setDisplayName}
          placeholder="مثال: مدارس شام اليمن الحديثة"
          placeholderTextColor="#7D948C"
          style={styles.input}
          textAlign="right"
        />

        <Text style={styles.label}>الشعار اللفظي (Slogan)</Text>
        <TextInput
          value={effectiveSlogan}
          onChangeText={setSlogan}
          placeholder="وقتك منظم، تعلمك مستمر، ومستقبلك أوضح"
          placeholderTextColor="#7D948C"
          style={styles.input}
          textAlign="right"
        />

        <Text style={styles.label}>شعار المدرسة (Logo — PNG / JPG / WebP)</Text>
        <View style={styles.logoActionsRow}>
          {Platform.OS === "web" ? (
            <>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                style={{ display: "none" }}
                onChange={(e) => handlePickLogoFile(e.target.files?.[0])}
              />
              <Pressable
                onPress={() => fileInputRef.current?.click()}
                style={[styles.uploadBtn, { backgroundColor: effectivePrimary }]}
                accessibilityRole="button"
              >
                <MaterialIcons name="upload-file" size={17} color="#FFFFFF" />
                <Text style={styles.uploadBtnText}>رفع شعار جديد من الجهاز</Text>
              </Pressable>
            </>
          ) : (
            <Text style={styles.hint}>يمكن رفع شعار جديد من لوحة الإدارة عبر الويب أو تطبيق سطح المكتب.</Text>
          )}
          <Pressable
            onPress={() => {
              setPendingLogoDataUrl(null);
              setClearLogo(true);
            }}
            style={styles.outlineBtn}
            accessibilityRole="button"
          >
            <Text style={styles.outlineBtnText}>استعادة الشعار الافتراضي</Text>
          </Pressable>
        </View>

        <Text style={styles.label}>لوحات الألوان الجاهزة (اضغط للاختيار الفوري)</Text>
        <View style={styles.presetsGrid}>
          {BRAND_COLOR_PRESETS.map((preset) => {
            const selected =
              effectivePrimary.toUpperCase() === preset.primaryColor.toUpperCase() &&
              effectiveAccent.toUpperCase() === preset.accentColor.toUpperCase();
            return (
              <Pressable
                key={preset.id}
                onPress={() => {
                  setPrimaryColor(preset.primaryColor);
                  setSecondaryColor(preset.secondaryColor);
                  setAccentColor(preset.accentColor);
                }}
                style={[styles.presetChip, selected && { borderColor: preset.primaryColor, backgroundColor: "#ECFDF5" }]}
                accessibilityRole="button"
              >
                <View style={styles.swatchRow}>
                  <View style={[styles.swatch, { backgroundColor: preset.primaryColor }]} />
                  <View style={[styles.swatch, { backgroundColor: preset.secondaryColor }]} />
                  <View style={[styles.swatch, { backgroundColor: preset.accentColor }]} />
                </View>
                <Text style={styles.presetLabel}>{preset.label}</Text>
              </Pressable>
            );
          })}
        </View>

        <View style={styles.hexRow}>
          <View style={{ flex: 1 }}>
            <Text style={styles.label}>اللون الرئيسي</Text>
            <TextInput
              value={effectivePrimary}
              onChangeText={setPrimaryColor}
              autoCapitalize="characters"
              style={styles.input}
              textAlign="center"
            />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.label}>اللون الثانوي</Text>
            <TextInput
              value={effectiveSecondary}
              onChangeText={setSecondaryColor}
              autoCapitalize="characters"
              style={styles.input}
              textAlign="center"
            />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.label}>لون التمييز (الذهبي)</Text>
            <TextInput
              value={effectiveAccent}
              onChangeText={setAccentColor}
              autoCapitalize="characters"
              style={styles.input}
              textAlign="center"
            />
          </View>
        </View>

        <View style={styles.saveRow}>
          <Pressable
            onPress={handleResetDefault}
            style={styles.outlineBtn}
            accessibilityRole="button"
          >
            <Text style={styles.outlineBtnText}>إعادة الضبط</Text>
          </Pressable>
          <Pressable
            onPress={() => void handleSave()}
            disabled={updateMut.isPending}
            style={[styles.saveBtn, { backgroundColor: effectivePrimary }, updateMut.isPending && { opacity: 0.65 }]}
            accessibilityRole="button"
          >
            <MaterialIcons name="palette" size={17} color={effectiveAccent} />
            <Text style={styles.saveBtnText}>
              {updateMut.isPending ? "جارٍ الحفظ..." : "اعتماد وحفظ الهوية البصرية للمدرسة"}
            </Text>
          </Pressable>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 12 },
  previewBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    borderRadius: 20,
    borderWidth: 1.5,
    padding: 16,
  },
  previewLogoFrame: {
    width: 68,
    height: 68,
    borderRadius: 16,
    borderWidth: 2,
    overflow: "hidden",
    backgroundColor: "#064E3B",
  },
  previewLogo: { width: "100%", height: "100%" },
  previewBadge: { fontSize: 11, fontWeight: "800", textAlign: "right" },
  previewName: { color: "#FFFFFF", fontSize: 18, fontWeight: "900", textAlign: "right", marginTop: 2 },
  previewSlogan: { color: "#D1FAE5", fontSize: 12, fontWeight: "600", textAlign: "right", marginTop: 3 },
  feedback: { borderRadius: 12, padding: 11, borderWidth: 1 },
  feedbackOk: { backgroundColor: "#ECFDF5", borderColor: "#A7F3D0" },
  feedbackErr: { backgroundColor: "#FFF1F2", borderColor: "#FECACA" },
  feedbackText: { fontSize: 12, fontWeight: "800", textAlign: "right" },
  card: {
    backgroundColor: "#FFFFFF",
    borderRadius: 18,
    borderWidth: 1,
    borderColor: "#CDE0D8",
    padding: 16,
    gap: 10,
  },
  title: { color: ink, fontSize: 15, fontWeight: "900", textAlign: "right" },
  label: { color: muted, fontSize: 12, fontWeight: "800", textAlign: "right", marginTop: 4 },
  hint: { color: muted, fontSize: 11, textAlign: "right" },
  input: {
    backgroundColor: "#F6FBF8",
    borderWidth: 1,
    borderColor: "#C5DBD2",
    borderRadius: 11,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: ink,
    fontSize: 13,
    fontWeight: "700",
  },
  logoActionsRow: { flexDirection: "row", flexWrap: "wrap", gap: 8, alignItems: "center" },
  uploadBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderRadius: 11,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  uploadBtnText: { color: "#FFFFFF", fontSize: 12, fontWeight: "900" },
  presetsGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  presetChip: {
    flexGrow: 1,
    minWidth: 180,
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: "#D4E4DD",
    backgroundColor: "#F9FCFA",
    padding: 10,
    gap: 6,
  },
  swatchRow: { flexDirection: "row", gap: 5, justifyContent: "flex-end" },
  swatch: { width: 18, height: 18, borderRadius: 6, borderWidth: 1, borderColor: "rgba(0,0,0,0.12)" },
  presetLabel: { color: ink, fontSize: 11, fontWeight: "800", textAlign: "right" },
  hexRow: { flexDirection: "row", gap: 8 },
  saveRow: { flexDirection: "row", gap: 8, marginTop: 8 },
  saveBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 7,
    borderRadius: 12,
    paddingVertical: 12,
    paddingHorizontal: 14,
  },
  saveBtnText: { color: "#FFFFFF", fontSize: 13, fontWeight: "900" },
  outlineBtn: {
    borderRadius: 11,
    borderWidth: 1,
    borderColor: "#BFD6CC",
    backgroundColor: "#FFFFFF",
    paddingHorizontal: 13,
    paddingVertical: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  outlineBtnText: { color: ink, fontSize: 12, fontWeight: "800" },
});

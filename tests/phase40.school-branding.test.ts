import { describe, expect, it } from "vitest";
import {
  BRAND_COLOR_PRESETS,
  DEFAULT_BRAND_IDENTITY,
  darkenHexColor,
  isValidHexColor,
  resolveSchoolBranding,
} from "../shared/branding";

describe("phase 40: School Visual Identity & Dynamic White-Label Branding", () => {
  it("provides Sham Al-Yemen Navy/Gold default identity and distinct curated presets", () => {
    expect(DEFAULT_BRAND_IDENTITY.displayName).toBe("مدارس شام اليمن الحديثة");
    expect(DEFAULT_BRAND_IDENTITY.primaryColor).toBe("#102A5C");
    expect(DEFAULT_BRAND_IDENTITY.accentColor).toBe("#C69214");
    expect(BRAND_COLOR_PRESETS.length).toBeGreaterThanOrEqual(4);
    const navyPreset = BRAND_COLOR_PRESETS.find((p) => p.id === "navy-gold");
    const emeraldPreset = BRAND_COLOR_PRESETS.find((p) => p.id === "emerald-gold");
    expect(navyPreset?.primaryColor).toBe("#102A5C");
    expect(emeraldPreset?.primaryColor).toBe("#064E3B");
    expect(navyPreset?.primaryColor).not.toBe(emeraldPreset?.primaryColor);
    expect(isValidHexColor("#102A5C")).toBe(true);
    expect(isValidHexColor("not-a-color")).toBe(false);
  });

  it("merges per-school overrides safely and derives darker sidebar shade", () => {
    const resolved = resolveSchoolBranding({
      schoolId: "11111111-1111-1111-1111-111111111111",
      schoolName: "مدرسة تجريبية",
      displayName: "مدارس شام اليمن الحديثة — فرع البنين",
      slogan: "نحو جيل متميز",
      primaryColor: "#1e3a8a",
      accentColor: "#f59e0b",
      logoUrl: "/api/branding/logo/11111111-1111-1111-1111-111111111111.png",
      canEdit: true,
    });

    expect(resolved.displayName).toBe("مدارس شام اليمن الحديثة — فرع البنين");
    expect(resolved.primaryColor).toBe("#1E3A8A");
    expect(resolved.accentColor).toBe("#F59E0B");
    expect(resolved.primaryDark).toBe(darkenHexColor("#1E3A8A", 0.72));
    expect(resolved.canEdit).toBe(true);

    const fallback = resolveSchoolBranding({
      schoolId: "22222222-2222-2222-2222-222222222222",
      primaryColor: "invalid",
    });
    expect(fallback.primaryColor).toBe("#102A5C");
    expect(fallback.displayName).toBe(DEFAULT_BRAND_IDENTITY.displayName);
  });
});

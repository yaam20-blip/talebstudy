import { describe, expect, it } from "vitest";
import {
  BRAND_COLOR_PRESETS,
  DEFAULT_BRAND_IDENTITY,
  darkenHexColor,
  isValidHexColor,
  resolveSchoolBranding,
} from "../shared/branding";

describe("phase 40: School Visual Identity & Dynamic White-Label Branding", () => {
  it("provides Sham Al-Yemen Emerald/Gold default identity and curated presets", () => {
    expect(DEFAULT_BRAND_IDENTITY.displayName).toBe("مدارس شام اليمن الحديثة");
    expect(DEFAULT_BRAND_IDENTITY.primaryColor).toBe("#064E3B");
    expect(DEFAULT_BRAND_IDENTITY.accentColor).toBe("#EAB308");
    expect(BRAND_COLOR_PRESETS.length).toBeGreaterThanOrEqual(4);
    expect(isValidHexColor("#064E3B")).toBe(true);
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
    expect(fallback.primaryColor).toBe("#064E3B");
    expect(fallback.displayName).toBe(DEFAULT_BRAND_IDENTITY.displayName);
  });
});

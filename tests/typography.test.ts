import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("react-native", () => ({
  Platform: {
    OS: "ios",
    select: <T,>(obj: Record<string, T>) => obj.ios ?? obj.default,
  },
}));

describe("typography assets and native font mapping", () => {
  const root = process.cwd();
  const assetsFontsDir = path.join(root, "assets", "fonts");
  const publicFontsDir = path.join(root, "public", "fonts");

  it("includes every declared TTF asset and its compressed WOFF counterpart", async () => {
    const { FontAssets } = await import("../constants/typography");
    for (const fileName of Object.values(FontAssets)) {
      const ttfPath = path.join(assetsFontsDir, fileName);
      const woffPath = path.join(publicFontsDir, fileName.replace(/\.ttf$/i, ".woff"));
      expect(fs.existsSync(ttfPath), `Missing TTF: ${fileName}`).toBe(true);
      expect(fs.existsSync(woffPath), `Missing WOFF: ${woffPath}`).toBe(true);
      expect(fs.statSync(woffPath).size).toBeLessThan(fs.statSync(ttfPath).size);
    }
  });

  it("includes OFL license files for Cairo, IBM Plex Sans Arabic, and IBM Plex Mono", () => {
    for (const license of ["OFL-Cairo.txt", "OFL-IBMPlexSansArabic.txt", "OFL-IBMPlexMono.txt"]) {
      const fullPath = path.join(assetsFontsDir, license);
      expect(fs.existsSync(fullPath), `Missing license: ${license}`).toBe(true);
      expect(fs.statSync(fullPath).size).toBeGreaterThan(1000);
    }
  });

  it("maps font weights and variants to the exact loaded Arabic/Mono font families", async () => {
    const { getArabicFontFamily } = await import("../constants/typography");
    expect(getArabicFontFamily(undefined, "body")).toBe("IBMPlexArabicRegular");
    expect(getArabicFontFamily("500", "body")).toBe("IBMPlexArabicMedium");
    expect(getArabicFontFamily("600", "body")).toBe("IBMPlexArabicSemiBold");
    expect(getArabicFontFamily("700", "body")).toBe("IBMPlexArabicBold");
    expect(getArabicFontFamily("900", "body")).toBe("CairoExtraBold");
    expect(getArabicFontFamily(undefined, "headline")).toBe("CairoBold");
    expect(getArabicFontFamily("800", "headline")).toBe("CairoExtraBold");
    expect(getArabicFontFamily(undefined, "display")).toBe("CairoExtraBold");
    expect(getArabicFontFamily(undefined, "mono")).toBe("IBMPlexMonoMedium");
  });
});

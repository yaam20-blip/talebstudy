import { createContext, useContext, useEffect, useMemo } from "react";
import { Platform, type ImageSourcePropType } from "react-native";

import { DEMO_MODE } from "@/constants/app-mode";
import { getApiBaseUrl } from "@/constants/oauth";
import { trpc } from "@/lib/trpc";
import { DEFAULT_BRAND_IDENTITY, type BrandIdentity } from "@/shared/branding";

export const DEFAULT_BRAND_LOGO = require("@/assets/images/brand-logo.png") as ImageSourcePropType;

type BrandingContextValue = {
  brand: BrandIdentity;
  logoSource: ImageSourcePropType;
  refetchBranding: () => void;
};

const BrandingContext = createContext<BrandingContextValue>({
  brand: DEFAULT_BRAND_IDENTITY,
  logoSource: DEFAULT_BRAND_LOGO,
  refetchBranding: () => {},
});

function resolveLogoUri(logoUrl: string): string {
  if (/^https?:\/\//i.test(logoUrl) || logoUrl.startsWith("data:")) {
    return logoUrl;
  }
  if (Platform.OS === "web") {
    return logoUrl;
  }
  const base = getApiBaseUrl();
  return base ? `${base.replace(/\/+$/, "")}${logoUrl}` : logoUrl;
}

export function BrandingProvider({ children }: { children: React.ReactNode }) {
  const meQuery = trpc.auth.me.useQuery(undefined, {
    enabled: !DEMO_MODE,
    retry: false,
  });
  const brandingQuery = trpc.school.getBranding.useQuery(undefined, {
    enabled: !DEMO_MODE && Boolean(meQuery.data),
    retry: false,
  });

  const brand = brandingQuery.data ?? DEFAULT_BRAND_IDENTITY;

  useEffect(() => {
    if (Platform.OS !== "web" || typeof document === "undefined") return;
    const root = document.documentElement;
    root.style.setProperty("--brand-primary", brand.primaryColor);
    root.style.setProperty("--brand-dark", brand.primaryDark);
    root.style.setProperty("--brand-secondary", brand.secondaryColor);
    root.style.setProperty("--brand-accent", brand.accentColor);
  }, [brand.accentColor, brand.primaryColor, brand.primaryDark, brand.secondaryColor]);

  const logoSource: ImageSourcePropType = useMemo(() => {
    if (brand.logoUrl) {
      return { uri: resolveLogoUri(brand.logoUrl) };
    }
    return DEFAULT_BRAND_LOGO;
  }, [brand.logoUrl]);

  const value = useMemo<BrandingContextValue>(
    () => ({
      brand,
      logoSource,
      refetchBranding: () => {
        void brandingQuery.refetch();
      },
    }),
    [brand, brandingQuery, logoSource],
  );

  return <BrandingContext.Provider value={value}>{children}</BrandingContext.Provider>;
}

export function useBrand(): BrandingContextValue {
  return useContext(BrandingContext);
}

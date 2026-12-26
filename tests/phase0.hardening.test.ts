import { describe, expect, it } from "vitest";

import { isAllowedRedirectUri } from "../server/_core/oauth-state";

describe("OAuth redirect allowlist", () => {
  it("accepts the API callback on the same host", () => {
    expect(isAllowedRedirectUri("https://api.example.com/api/oauth/callback", "api.example.com")).toBe(true);
  });

  it("accepts localhost for development", () => {
    expect(isAllowedRedirectUri("http://localhost:3000/api/oauth/callback", "localhost:3000")).toBe(true);
  });

  it("accepts the native deep link callback", () => {
    expect(isAllowedRedirectUri("manus111361442960344://oauth/callback", undefined)).toBe(true);
  });

  it("accepts the talebstudy native deep link callback", () => {
    expect(isAllowedRedirectUri("talebstudy://oauth/callback", undefined)).toBe(true);
  });

  it("rejects unrelated hosts", () => {
    expect(isAllowedRedirectUri("https://evil.example.net/api/oauth/callback", "api.example.com")).toBe(false);
  });

  it("rejects unrelated paths", () => {
    expect(isAllowedRedirectUri("https://api.example.com/steal", "api.example.com")).toBe(false);
  });

  it("rejects invalid URLs", () => {
    expect(isAllowedRedirectUri("not a url", undefined)).toBe(false);
  });
});

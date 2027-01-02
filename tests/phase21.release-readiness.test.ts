import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { verifyProductionReadiness } from "../scripts/verify-prod-readiness.mjs";

describe("phase 21 (Release Readiness): VPS production preflight & Google Play Android config", () => {
  it("passes repository-level production readiness checks (app identity, EAS .aab, PWA, 16 migrations, prod compose)", () => {
    const res = verifyProductionReadiness(process.cwd());
    expect(res.errors).toEqual([]);
    expect(res.ok).toBe(true);
    expect(res.migrationsCount).toBeGreaterThanOrEqual(16);
  });

  it("rejects placeholder secrets in .env.production.example and accepts strong production secrets", async () => {
    const exampleRes = verifyProductionReadiness(process.cwd(), ".env.production.example");
    expect(exampleRes.ok).toBe(false);
    expect(exampleRes.errors.some((e: string) => e.includes("JWT_SECRET"))).toBe(true);
    expect(exampleRes.errors.some((e: string) => e.includes("MFA_ENCRYPTION_KEY"))).toBe(true);
    expect(exampleRes.errors.some((e: string) => e.includes("PROD_DB_PASSWORD"))).toBe(true);

    const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "talebstudy-p21-"));
    try {
      const strongEnv = path.join(tmpDir, ".env.prod.test");
      await fs.promises.writeFile(
        strongEnv,
        [
          "APP_DOMAIN=app.talebstudy.edu.sa",
          "PROD_DB_PASSWORD=9f8a7b6c5d4e3f2a1b0c9d8e7f6a5b4c",
          "JWT_SECRET=a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90",
          "MFA_ENCRYPTION_KEY=0f9e8d7c6b5a4938271605f4e3d2c1b0a9f8e7d6c5b4a39281706f5e4d3c2b1a",
          "CRON_SECRET=11223344556677889900aabbccddeeff11223344",
          "RESEND_API_KEY=re_live_12345",
          "SENTRY_DSN=https://public@o1.ingest.sentry.io/1",
          "S3_BACKUP_BUCKET=r2:talebstudy-backups",
        ].join("\n"),
        "utf8",
      );
      const okRes = verifyProductionReadiness(process.cwd(), strongEnv);
      expect(okRes.errors).toEqual([]);
      expect(okRes.warnings).toEqual([]);
      expect(okRes.ok).toBe(true);
    } finally {
      await fs.promises.rm(tmpDir, { recursive: true, force: true });
    }
  });
});

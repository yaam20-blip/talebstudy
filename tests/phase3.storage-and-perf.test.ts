import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  deleteStoredObject,
  getActiveStorageDriver,
  getStoredObject,
  putStoredObject,
} from "../server/_core/object-storage";

describe("Phase 3 Cloud/Local Object Storage Adapter", () => {
  it("falls back cleanly to local storage when S3/R2 env vars are unset and supports put/get/delete", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "talebstudy-obj-"));
    try {
      expect(getActiveStorageDriver()).toBe("local");
      const payload = Buffer.from("%PDF-1.7 test content", "utf8");
      const driver = await putStoredObject({
        key: "sample-file.pdf",
        body: payload,
        contentType: "application/pdf",
        localDir: tmpDir,
      });
      expect(driver).toBe("local");

      const loaded = await getStoredObject({ key: "sample-file.pdf", localDir: tmpDir });
      expect(loaded?.toString("utf8")).toBe("%PDF-1.7 test content");

      await deleteStoredObject({ key: "sample-file.pdf", localDir: tmpDir });
      const missing = await getStoredObject({ key: "sample-file.pdf", localDir: tmpDir });
      expect(missing).toBeNull();
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});

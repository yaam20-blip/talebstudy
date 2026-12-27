import { describe, expect, it } from "vitest";
import { isSafeUrlValue, safeUrlString } from "../server/_core/safe-url";
import { parseLiveWsClientMessage } from "../server/live-classroom-ws-schema";
import { matchesMagicBytes } from "../server/uploads-route";

describe("Security audit hardening guards", () => {
  describe("safe-url validation", () => {
    it("accepts https, http, and validated internal upload/recording paths", () => {
      expect(isSafeUrlValue("https://example.com/book.pdf")).toBe(true);
      expect(isSafeUrlValue("http://localhost:3000/file.png")).toBe(true);
      expect(isSafeUrlValue("/api/uploads/11111111-1111-4111-8111-111111111111")).toBe(true);
      expect(
        isSafeUrlValue("/api/live-recordings/11111111-1111-4111-8111-111111111111/stream"),
      ).toBe(true);
      expect(safeUrlString(500).safeParse("").success).toBe(true);
    });

    it("rejects javascript:, data:, file:, and path traversal URLs", () => {
      expect(isSafeUrlValue("javascript:alert(1)")).toBe(false);
      expect(isSafeUrlValue("JAVASCRIPT:alert(1)")).toBe(false);
      expect(isSafeUrlValue("data:text/html,<script>alert(1)</script>")).toBe(false);
      expect(isSafeUrlValue("file:///etc/passwd")).toBe(false);
      expect(isSafeUrlValue("/api/uploads/../secret")).toBe(false);
      expect(isSafeUrlValue("/api/uploads/not-a-uuid")).toBe(false);
      expect(safeUrlString(500).safeParse("javascript:alert(1)").success).toBe(false);
    });
  });

  describe("Live Classroom WebSocket message schema", () => {
    it("accepts valid whiteboard, chat, and WebRTC messages", () => {
      const validUid = "11111111-1111-4111-8111-111111111111";
      expect(
        parseLiveWsClientMessage({
          type: "wb.op",
          pageIndex: 0,
          opId: "op-1",
          opType: "stroke",
          payload: { points: [{ x: 10, y: 20 }] },
        }),
      ).not.toBeNull();
      expect(
        parseLiveWsClientMessage({
          type: "wb.pointer",
          x: 250,
          y: 120,
          active: true,
        }),
      ).not.toBeNull();
      expect(
        parseLiveWsClientMessage({
          type: "rtc.offer",
          targetUserId: validUid,
          sdp: { type: "offer", sdp: "v=0..." },
        }),
      ).not.toBeNull();
    });

    it("rejects malformed, out-of-range, and unknown WebSocket payloads", () => {
      expect(parseLiveWsClientMessage(null)).toBeNull();
      expect(parseLiveWsClientMessage({ type: "unknown.event" })).toBeNull();
      expect(
        parseLiveWsClientMessage({
          type: "wb.op",
          pageIndex: -1,
          opId: "op-1",
          opType: "stroke",
        }),
      ).toBeNull();
      expect(
        parseLiveWsClientMessage({
          type: "wb.pointer",
          x: Number.POSITIVE_INFINITY,
          y: 10,
          active: true,
        }),
      ).toBeNull();
      expect(
        parseLiveWsClientMessage({
          type: "rtc.offer",
          targetUserId: "not-a-uuid",
          sdp: {},
        }),
      ).toBeNull();
      expect(
        parseLiveWsClientMessage({
          type: "chat.send",
          kind: "chat",
          body: "x".repeat(2500),
        }),
      ).toBeNull();
    });
  });

  describe("Uploaded image/PDF magic-bytes check", () => {
    it("rejects HTML/script content disguised as PNG or PDF", () => {
      const htmlBuf = Buffer.from("<html><script>alert(1)</script></html>");
      expect(matchesMagicBytes(htmlBuf, "image/png")).toBe(false);
      expect(matchesMagicBytes(htmlBuf, "image/jpeg")).toBe(false);
      expect(matchesMagicBytes(htmlBuf, "image/webp")).toBe(false);
      expect(matchesMagicBytes(htmlBuf, "application/pdf")).toBe(false);
    });

    it("accepts valid PNG and PDF headers", () => {
      const pngBuf = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
      const pdfBuf = Buffer.from("%PDF-1.7\n1 0 obj\n");
      expect(matchesMagicBytes(pngBuf, "image/png")).toBe(true);
      expect(matchesMagicBytes(pdfBuf, "application/pdf")).toBe(true);
    });
  });
});

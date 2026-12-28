import { Duplex } from "node:stream";
import { afterEach, describe, expect, it } from "vitest";
import {
  checkMfaLockout,
  clearMfaFailures,
  decryptMfaSecret,
  encryptMfaSecret,
  generateTotpCode,
  generateTotpSecret,
  MFA_MAX_FAILED_ATTEMPTS,
  recordMfaFailure,
  resetMfaSecurityStateForTests,
  verifyTotpCodeWithReplayGuard,
} from "../server/_core/totp";
import {
  checkLoginLockout,
  clearLoginFailures,
  LOGIN_MAX_FAILED_ATTEMPTS,
  recordLoginFailure,
  resetLoginLockoutForTests,
} from "../server/_core/local-auth";
import { SimpleWsConnection } from "../server/_core/ws-server";
import {
  getOrCreateLiveRoom,
  nextLiveRoomSeq,
  syncLiveRoomMemoryState,
} from "../server/live-classroom-broker";
import { validatePasswordAgainstPolicy } from "../server/platform-governance-db";
import { DEFAULT_MAX_USER_STORAGE_BYTES, getMaxUserStorageBytes } from "../server/uploads-route";

class MockDuplex extends Duplex {
  public written: Buffer[] = [];
  _read() {}
  _write(chunk: Buffer, _encoding: BufferEncoding, callback: (error?: Error | null) => void) {
    this.written.push(Buffer.from(chunk));
    callback();
  }
}

function buildMaskedWsFrame(fin: boolean, opcode: number, payload: Buffer): Buffer {
  const mask = Buffer.from([0x12, 0x34, 0x56, 0x78]);
  const masked = Buffer.alloc(payload.length);
  for (let i = 0; i < payload.length; i++) {
    masked[i] = payload[i] ^ mask[i % 4];
  }
  const b0 = (fin ? 0x80 : 0x00) | (opcode & 0x0f);
  let header: Buffer;
  if (payload.length < 126) {
    header = Buffer.from([b0, 0x80 | payload.length]);
  } else if (payload.length < 65536) {
    header = Buffer.alloc(4);
    header[0] = b0;
    header[1] = 0x80 | 126;
    header.writeUInt16BE(payload.length, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = b0;
    header[1] = 0x80 | 127;
    header.writeUInt32BE(Math.floor(payload.length / 0x100000000), 2);
    header.writeUInt32BE(payload.length >>> 0, 6);
  }
  return Buffer.concat([header, mask, masked]);
}

describe("Phase 1 Security Hardening: Policy, MFA, Uploads Quota, and RFC 6455 WS", () => {
  afterEach(() => {
    resetMfaSecurityStateForTests();
    resetLoginLockoutForTests();
  });

  it("enforces strong password policy when enabled and allows standard passwords when disabled", () => {
    expect(validatePasswordAgainstPolicy("simplepass", false).ok).toBe(true);
    expect(validatePasswordAgainstPolicy("short", false).ok).toBe(false);

    expect(validatePasswordAgainstPolicy("simplepass", true).ok).toBe(false);
    expect(validatePasswordAgainstPolicy("SimplePass1", true).ok).toBe(false);
    expect(validatePasswordAgainstPolicy("SimplePass1!", true).ok).toBe(true);
  });

  it("blocks TOTP code replay within 90 seconds and locks account after 5 failed MFA attempts", () => {
    const userId = "00000000-0000-4000-8000-000000000099";
    const secret = generateTotpSecret();
    const t0 = 1_750_000_000_000;
    const code = generateTotpCode(secret, t0);

    // First use succeeds
    expect(verifyTotpCodeWithReplayGuard(userId, secret, code, t0)).toEqual({ ok: true });
    // Immediate replay within 90s is rejected
    expect(verifyTotpCodeWithReplayGuard(userId, secret, code, t0 + 10_000)).toEqual({
      ok: false,
      reason: "replayed",
    });

    // Lockout after 5 consecutive failures
    for (let i = 1; i < MFA_MAX_FAILED_ATTEMPTS; i++) {
      const res = recordMfaFailure(userId, t0 + i * 1000);
      expect(res.locked).toBe(false);
    }
    const fifth = recordMfaFailure(userId, t0 + 5_000);
    expect(fifth.locked).toBe(true);
    expect(fifth.retryAfterSec).toBeGreaterThan(0);

    // Subsequent attempt is locked
    const status = checkMfaLockout(userId, t0 + 6_000);
    expect(status.locked).toBe(true);

    clearMfaFailures(userId);
    expect(checkMfaLockout(userId, t0 + 6_000).locked).toBe(false);
  });

  it("reassembles >64KB fragmented RFC 6455 WebSocket frames with interleaved Ping", () => {
    const socket = new MockDuplex();
    const conn = new SimpleWsConnection(socket);
    const received: string[] = [];
    conn.onMessage((text) => received.push(text));

    const bigPayload = JSON.stringify({
      type: "wb.op",
      opId: "op-big-1",
      pageIndex: 0,
      opType: "stroke",
      payload: { points: "x".repeat(72_000) },
    });
    const buf = Buffer.from(bigPayload, "utf8");
    const part1 = buf.subarray(0, 25_000);
    const part2 = buf.subarray(25_000, 50_000);
    const part3 = buf.subarray(50_000);

    const frame1 = buildMaskedWsFrame(false, 0x1, part1);
    const pingFrame = buildMaskedWsFrame(true, 0x9, Buffer.from("hi"));
    const frame2 = buildMaskedWsFrame(false, 0x0, part2);
    const frame3 = buildMaskedWsFrame(true, 0x0, part3);

    socket.emit("data", Buffer.concat([frame1, pingFrame, frame2, frame3]));

    expect(received).toHaveLength(1);
    expect(received[0]).toBe(bigPayload);
    // Verify Pong frame (opcode 0xa => 0x8a) was written in response to interleaved Ping
    expect(socket.written.some((b) => b.length >= 2 && b[0] === 0x8a)).toBe(true);
  });

  it("keeps whiteboard seq strictly monotonic even after high minSeq sync", () => {
    const sessionId = "phase1-seq-test-room";
    const room = getOrCreateLiveRoom(sessionId);
    const futureSeq = Date.now() + 100_000;
    syncLiveRoomMemoryState(sessionId, { minSeq: futureSeq });
    const s1 = nextLiveRoomSeq(room);
    const s2 = nextLiveRoomSeq(room);
    expect(s1).toBeGreaterThan(futureSeq);
    expect(s2).toBe(s1 + 1);
  });

  it("exposes safe per-user upload storage quota defaults", () => {
    expect(getMaxUserStorageBytes()).toBe(DEFAULT_MAX_USER_STORAGE_BYTES);
  });

  it("encrypts TOTP MFA secrets at rest with AES-256-GCM and remains backward-compatible with legacy plaintext", () => {
    const plain = generateTotpSecret();
    const encrypted = encryptMfaSecret(plain);
    expect(encrypted.startsWith("enc:v1:")).toBe(true);
    expect(encrypted).not.toContain(plain);
    expect(decryptMfaSecret(encrypted)).toBe(plain);
    // Legacy plaintext Base32 secret passes through cleanly
    expect(decryptMfaSecret(plain)).toBe(plain);
  });

  it("locks an email account after 10 consecutive failed password logins and clears on success", () => {
    const email = "Admin@Masari.Edu";
    const t0 = 1_750_000_000_000;
    for (let i = 1; i < LOGIN_MAX_FAILED_ATTEMPTS; i++) {
      expect(recordLoginFailure(email, t0 + i * 1000).locked).toBe(false);
    }
    const tenth = recordLoginFailure(email, t0 + 10_000);
    expect(tenth.locked).toBe(true);
    expect(checkLoginLockout("admin@masari.edu", t0 + 11_000).locked).toBe(true);

    clearLoginFailures(email);
    expect(checkLoginLockout(email, t0 + 12_000).locked).toBe(false);
  });
});

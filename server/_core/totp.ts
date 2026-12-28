import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

function encodeBase32(buffer: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = "";
  for (const byte of buffer) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

function decodeBase32(input: string): Buffer {
  const cleaned = input.toUpperCase().replace(/[^A-Z2-7]/g, "");
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const ch of cleaned) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

/**
 * توليد سر عشوائي آمن بترميز Base32 متوافق مع تطبيقات المصادقة (Google Authenticator / Authy).
 */
export function generateTotpSecret(): string {
  return encodeBase32(randomBytes(20));
}

export function buildOtpAuthUri(params: {
  secret: string;
  accountName: string;
  issuer?: string;
}): string {
  const issuer = params.issuer ?? "MasariEdu";
  const label = encodeURIComponent(`${issuer}:${params.accountName}`);
  const qIssuer = encodeURIComponent(issuer);
  return `otpauth://totp/${label}?secret=${params.secret}&issuer=${qIssuer}&algorithm=SHA1&digits=6&period=30`;
}

/**
 * توليد رمز TOTP من 6 أرقام وفق معيار RFC 6238 (فترة 30 ثانية).
 */
export function generateTotpCode(secret: string, nowMs = Date.now(), stepOffset = 0): string {
  const counter = Math.floor(nowMs / 1000 / 30) + stepOffset;
  const counterBuf = Buffer.alloc(8);
  const high = Math.floor(counter / 0x100000000);
  const low = counter >>> 0;
  counterBuf.writeUInt32BE(high, 0);
  counterBuf.writeUInt32BE(low, 4);

  const key = decodeBase32(secret);
  const hmac = createHmac("sha1", key).update(counterBuf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const codeInt =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(codeInt % 1_000_000).padStart(6, "0");
}

/**
 * التحقق من رمز TOTP مع هامش ±30 ثانية ومقارنة آمنة ضد هجمات التوقيت.
 */
export function verifyTotpCode(secret: string, rawCode: string, nowMs = Date.now()): boolean {
  const code = rawCode.replace(/\s|-/g, "");
  if (!/^\d{6}$/.test(code)) return false;
  const target = Buffer.from(code, "utf8");
  for (const offset of [-1, 0, 1]) {
    const candidate = Buffer.from(generateTotpCode(secret, nowMs, offset), "utf8");
    if (candidate.length === target.length && timingSafeEqual(candidate, target)) {
      return true;
    }
  }
  return false;
}

/* ============================================================================
 * حماية إضافية ضد إعادة استخدام الرمز (Replay 90s) وهجمات التخمين (Lockout بعد 5 محاولات)
 * ========================================================================== */

export const MFA_REPLAY_WINDOW_MS = 90_000;
export const MFA_MAX_FAILED_ATTEMPTS = 5;
export const MFA_LOCKOUT_MS = 15 * 60_000;

const usedTotpCodes = new Map<string, number>(); // `${userId}:${code}` -> expiresAtMs
const mfaFailures = new Map<string, { count: number; lockedUntilMs: number }>();

function pruneMfaMaps(nowMs: number) {
  if (usedTotpCodes.size > 5_000) {
    for (const [k, exp] of usedTotpCodes.entries()) {
      if (exp <= nowMs) usedTotpCodes.delete(k);
    }
  }
  if (mfaFailures.size > 5_000) {
    for (const [k, rec] of mfaFailures.entries()) {
      if (rec.lockedUntilMs > 0 && rec.lockedUntilMs <= nowMs) mfaFailures.delete(k);
    }
  }
}

export function checkMfaLockout(
  userId: string,
  nowMs = Date.now(),
): { locked: boolean; retryAfterSec: number } {
  const rec = mfaFailures.get(userId);
  if (!rec || rec.lockedUntilMs <= nowMs) {
    if (rec && rec.lockedUntilMs > 0 && rec.lockedUntilMs <= nowMs) {
      mfaFailures.delete(userId);
    }
    return { locked: false, retryAfterSec: 0 };
  }
  return {
    locked: true,
    retryAfterSec: Math.max(1, Math.ceil((rec.lockedUntilMs - nowMs) / 1000)),
  };
}

export function recordMfaFailure(
  userId: string,
  nowMs = Date.now(),
): { locked: boolean; attemptsRemaining: number; retryAfterSec: number } {
  pruneMfaMaps(nowMs);
  const current = mfaFailures.get(userId);
  const prevCount = current && (current.lockedUntilMs === 0 || current.lockedUntilMs > nowMs) ? current.count : 0;
  const nextCount = prevCount + 1;
  if (nextCount >= MFA_MAX_FAILED_ATTEMPTS) {
    const lockedUntilMs = nowMs + MFA_LOCKOUT_MS;
    mfaFailures.set(userId, { count: nextCount, lockedUntilMs });
    return {
      locked: true,
      attemptsRemaining: 0,
      retryAfterSec: Math.ceil(MFA_LOCKOUT_MS / 1000),
    };
  }
  mfaFailures.set(userId, { count: nextCount, lockedUntilMs: 0 });
  return {
    locked: false,
    attemptsRemaining: MFA_MAX_FAILED_ATTEMPTS - nextCount,
    retryAfterSec: 0,
  };
}

export function clearMfaFailures(userId: string): void {
  mfaFailures.delete(userId);
}

/**
 * يتحقق من رمز TOTP ويمنع إعادة استخدام نفس الرمز خلال نافذة 90 ثانية للحساب نفسه.
 */
export function verifyTotpCodeWithReplayGuard(
  userId: string,
  secret: string,
  rawCode: string,
  nowMs = Date.now(),
): { ok: boolean; reason?: "invalid" | "replayed" } {
  const code = rawCode.replace(/\s|-/g, "");
  if (!verifyTotpCode(secret, code, nowMs)) {
    return { ok: false, reason: "invalid" };
  }
  pruneMfaMaps(nowMs);
  const key = `${userId}:${code}`;
  const existingExp = usedTotpCodes.get(key);
  if (existingExp && existingExp > nowMs) {
    return { ok: false, reason: "replayed" };
  }
  usedTotpCodes.set(key, nowMs + MFA_REPLAY_WINDOW_MS);
  return { ok: true };
}

export function resetMfaSecurityStateForTests(): void {
  usedTotpCodes.clear();
  mfaFailures.clear();
}

/* ============================================================================
 * تشفير سر الـ TOTP قبل تخزينه في قاعدة البيانات (AES-256-GCM)
 * متوافق عكسياً مع الأسرار القديمة المخزنة بترميز Base32 قبل الترقية.
 * ========================================================================== */

const MFA_ENC_PREFIX = "enc:v1:";

function deriveMfaEncryptionKey(): Buffer {
  const raw =
    process.env.MFA_ENCRYPTION_KEY?.trim() ||
    process.env.JWT_SECRET?.trim() ||
    process.env.MANUS_JWT_SECRET?.trim() ||
    "";
  if (!raw && process.env.NODE_ENV === "production") {
    throw new Error("MFA_ENCRYPTION_KEY or JWT_SECRET is required in production");
  }
  return createHash("sha256")
    .update(`masari-mfa-aes256:${raw || "dev-local-mfa-fallback-key"}`, "utf8")
    .digest();
}

export function encryptMfaSecret(plainSecret: string): string {
  if (plainSecret.startsWith(MFA_ENC_PREFIX)) return plainSecret;
  const key = deriveMfaEncryptionKey();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(plainSecret, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${MFA_ENC_PREFIX}${iv.toString("base64")}:${tag.toString("base64")}:${encrypted.toString("base64")}`;
}

export function decryptMfaSecret(storedSecret: string): string {
  if (!storedSecret.startsWith(MFA_ENC_PREFIX)) {
    return storedSecret;
  }
  const parts = storedSecret.slice(MFA_ENC_PREFIX.length).split(":");
  if (parts.length !== 3) {
    throw new Error("Malformed encrypted MFA secret");
  }
  const [ivB64, tagB64, dataB64] = parts;
  const key = deriveMfaEncryptionKey();
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(ivB64, "base64"));
  decipher.setAuthTag(Buffer.from(tagB64, "base64"));
  const decrypted = Buffer.concat([decipher.update(Buffer.from(dataB64, "base64")), decipher.final()]);
  return decrypted.toString("utf8");
}

export function generateRecoveryCodes(count = 6): string[] {
  const codes: string[] = [];
  for (let i = 0; i < count; i++) {
    const raw = randomBytes(4).toString("hex").toUpperCase();
    codes.push(`${raw.slice(0, 4)}-${raw.slice(4, 8)}`);
  }
  return codes;
}

export function hashRecoveryCode(code: string): string {
  const normalized = code.trim().toUpperCase().replace(/\s+/g, "");
  return createHash("sha256").update(`masari-mfa-rc:${normalized}`).digest("hex");
}

export function consumeRecoveryCode(
  rawCode: string,
  hashes: string[],
): { matched: boolean; remainingHashes: string[] } {
  const candidate = hashRecoveryCode(rawCode);
  const idx = hashes.findIndex((h) => {
    const a = Buffer.from(h, "utf8");
    const b = Buffer.from(candidate, "utf8");
    return a.length === b.length && timingSafeEqual(a, b);
  });
  if (idx === -1) return { matched: false, remainingHashes: hashes };
  const remaining = hashes.filter((_, i) => i !== idx);
  return { matched: true, remainingHashes: remaining };
}

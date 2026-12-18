import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";

export type LiveKitVideoGrant = {
  roomJoin: boolean;
  room: string;
  canPublish: boolean;
  canSubscribe: boolean;
  canPublishData: boolean;
};

export type LiveKitTokenPayload = {
  iss: string;
  sub: string;
  name?: string;
  nbf: number;
  exp: number;
  jti: string;
  video: LiveKitVideoGrant;
  metadata?: string;
};

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

function base64UrlDecode(input: string): Buffer {
  const padded = input.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (input.length % 4)) % 4);
  return Buffer.from(padded, "base64");
}

export function getLiveKitConfig(): {
  apiKey: string;
  apiSecret: string;
  publicUrl: string;
} | null {
  const apiKey = process.env.LIVEKIT_API_KEY?.trim() || "";
  const apiSecret = process.env.LIVEKIT_API_SECRET?.trim() || "";
  const publicUrl = (process.env.LIVEKIT_PUBLIC_URL?.trim() || process.env.LIVEKIT_URL?.trim() || "").replace(/\/+$/, "");
  if (!apiKey || !apiSecret || !publicUrl) return null;
  return { apiKey, apiSecret, publicUrl };
}

export function isLiveKitConfigured(): boolean {
  return getLiveKitConfig() !== null;
}

export function getLiveKitPublicUrl(): string | null {
  return getLiveKitConfig()?.publicUrl ?? null;
}

/**
 * يوقّع تذكرة وصول متوافقة تماماً مع بروتوكول LiveKit SFU الرسمي (JWT HS256)
 * دون أي اعتماديات خارجية على الخادم.
 */
export function mintLiveKitAccessToken(input: {
  identity: string;
  name?: string;
  roomName: string;
  canPublish: boolean;
  canSubscribe?: boolean;
  canPublishData?: boolean;
  metadata?: Record<string, unknown>;
  ttlSeconds?: number;
  apiKey?: string;
  apiSecret?: string;
}): string {
  const cfg = getLiveKitConfig();
  const apiKey = input.apiKey ?? cfg?.apiKey ?? "";
  const apiSecret = input.apiSecret ?? cfg?.apiSecret ?? "";
  if (!apiKey || !apiSecret) {
    throw new Error("LiveKit SFU is not configured (missing LIVEKIT_API_KEY / LIVEKIT_API_SECRET).");
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const ttl = Math.max(60, Math.min(6 * 3600, input.ttlSeconds ?? 2 * 3600));

  const header = { alg: "HS256", typ: "JWT" };
  const payload: LiveKitTokenPayload = {
    iss: apiKey,
    sub: input.identity,
    name: input.name,
    nbf: nowSec - 10,
    exp: nowSec + ttl,
    jti: randomUUID(),
    video: {
      roomJoin: true,
      room: input.roomName,
      canPublish: input.canPublish,
      canSubscribe: input.canSubscribe ?? true,
      canPublishData: input.canPublishData ?? true,
    },
    ...(input.metadata ? { metadata: JSON.stringify(input.metadata) } : {}),
  };

  const encodedHeader = base64UrlEncode(JSON.stringify(header));
  const encodedPayload = base64UrlEncode(JSON.stringify(payload));
  const signingInput = `${encodedHeader}.${encodedPayload}`;
  const signature = createHmac("sha256", apiSecret).update(signingInput).digest();
  return `${signingInput}.${base64UrlEncode(signature)}`;
}

/**
 * يتحقق من صحة توقيع وصلاحية تذكرة LiveKit (للاختبارات والتدقيق الأمني).
 */
export function verifyLiveKitAccessToken(token: string, apiSecret: string): LiveKitTokenPayload | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [encodedHeader, encodedPayload, encodedSig] = parts;
  const signingInput = `${encodedHeader}.${encodedPayload}`;
  const expectedSig = createHmac("sha256", apiSecret).update(signingInput).digest();
  const actualSig = base64UrlDecode(encodedSig);
  if (expectedSig.length !== actualSig.length || !timingSafeEqual(expectedSig, actualSig)) {
    return null;
  }
  try {
    const payload = JSON.parse(base64UrlDecode(encodedPayload).toString("utf8")) as LiveKitTokenPayload;
    const nowSec = Math.floor(Date.now() / 1000);
    if (typeof payload.exp !== "number" || payload.exp <= nowSec) return null;
    if (typeof payload.nbf === "number" && payload.nbf > nowSec + 30) return null;
    return payload;
  } catch {
    return null;
  }
}

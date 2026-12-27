import { createHash, createHmac } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

export type ObjectStorageDriver = "s3" | "local";

type S3Config = {
  endpoint: string;
  bucket: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
};

function readS3Config(): S3Config | null {
  const endpoint = process.env.S3_ENDPOINT?.trim().replace(/\/+$/, "");
  const bucket = process.env.S3_BUCKET?.trim();
  const accessKeyId = process.env.S3_ACCESS_KEY_ID?.trim();
  const secretAccessKey = process.env.S3_SECRET_ACCESS_KEY?.trim();
  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) return null;
  return {
    endpoint,
    bucket,
    region: process.env.S3_REGION?.trim() || "auto",
    accessKeyId,
    secretAccessKey,
  };
}

export function getActiveStorageDriver(): ObjectStorageDriver {
  return readS3Config() ? "s3" : "local";
}

function sha256Hex(data: Buffer | string): string {
  return createHash("sha256").update(data).digest("hex");
}

function hmacSha256(key: Buffer | string, data: string): Buffer {
  return createHmac("sha256", key).update(data, "utf8").digest();
}

function buildSignedS3Headers(params: {
  cfg: S3Config;
  method: "PUT" | "GET" | "DELETE";
  objectKey: string;
  payloadHash: string;
  contentType?: string;
}): { url: string; headers: Record<string, string> } {
  const { cfg, method, objectKey, payloadHash, contentType } = params;
  const encodedKey = objectKey
    .split("/")
    .map((seg) => encodeURIComponent(seg))
    .join("/");
  const urlObj = new URL(`${cfg.endpoint}/${encodeURIComponent(cfg.bucket)}/${encodedKey}`);
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const dateStamp = amzDate.slice(0, 8);

  const canonicalHeadersList: Array<[string, string]> = [
    ["host", urlObj.host],
    ["x-amz-content-sha256", payloadHash],
    ["x-amz-date", amzDate],
  ];
  if (contentType) {
    canonicalHeadersList.push(["content-type", contentType]);
  }
  canonicalHeadersList.sort((a, b) => a[0].localeCompare(b[0]));

  const canonicalHeaders = canonicalHeadersList.map(([k, v]) => `${k}:${v}\n`).join("");
  const signedHeaders = canonicalHeadersList.map(([k]) => k).join(";");
  const canonicalRequest = [
    method,
    urlObj.pathname,
    "",
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join("\n");

  const credentialScope = `${dateStamp}/${cfg.region}/s3/aws4_request`;
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join("\n");

  const kDate = hmacSha256(`AWS4${cfg.secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, cfg.region);
  const kService = hmacSha256(kRegion, "s3");
  const kSigning = hmacSha256(kService, "aws4_request");
  const signature = createHmac("sha256", kSigning).update(stringToSign, "utf8").digest("hex");

  const headers: Record<string, string> = {
    "x-amz-date": amzDate,
    "x-amz-content-sha256": payloadHash,
    Authorization: `AWS4-HMAC-SHA256 Credential=${cfg.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };
  if (contentType) headers["Content-Type"] = contentType;
  return { url: urlObj.toString(), headers };
}

/**
 * يحفظ كائناً في S3 / Cloudflare R2 عند تهيئة المتغيرات السحابية،
 * أو في القرص المحلي (`localDir`) بسلاسة تامة دون أي اعتماديات خارجية إضافية.
 */
export async function putStoredObject(params: {
  key: string;
  body: Buffer;
  contentType: string;
  localDir: string;
}): Promise<ObjectStorageDriver> {
  const s3 = readS3Config();
  if (s3) {
    const { url, headers } = buildSignedS3Headers({
      cfg: s3,
      method: "PUT",
      objectKey: params.key,
      payloadHash: sha256Hex(params.body),
      contentType: params.contentType,
    });
    const res = await fetch(url, { method: "PUT", headers, body: new Uint8Array(params.body) });
    if (!res.ok) {
      throw new Error(`S3 PUT failed (${res.status})`);
    }
    return "s3";
  }

  await fs.mkdir(params.localDir, { recursive: true });
  await fs.writeFile(path.join(params.localDir, path.basename(params.key)), params.body);
  return "local";
}

export async function getStoredObject(params: {
  key: string;
  localDir: string;
}): Promise<Buffer | null> {
  const s3 = readS3Config();
  if (s3) {
    const { url, headers } = buildSignedS3Headers({
      cfg: s3,
      method: "GET",
      objectKey: params.key,
      payloadHash: sha256Hex(""),
    });
    const res = await fetch(url, { method: "GET", headers });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`S3 GET failed (${res.status})`);
    return Buffer.from(await res.arrayBuffer());
  }

  try {
    return await fs.readFile(path.join(params.localDir, path.basename(params.key)));
  } catch {
    return null;
  }
}

export async function deleteStoredObject(params: {
  key: string;
  localDir: string;
}): Promise<void> {
  const s3 = readS3Config();
  if (s3) {
    const { url, headers } = buildSignedS3Headers({
      cfg: s3,
      method: "DELETE",
      objectKey: params.key,
      payloadHash: sha256Hex(""),
    });
    await fetch(url, { method: "DELETE", headers }).catch(() => undefined);
    return;
  }

  await fs.unlink(path.join(params.localDir, path.basename(params.key))).catch(() => undefined);
}

import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import type { Express, RequestHandler } from "express";
import { TRPCError } from "@trpc/server";

import { isValidHexColor, resolveSchoolBranding, type BrandIdentity } from "../shared/branding";
import { writeAuditLog } from "./audit-db";
import { ensureNotificationUser, getNotificationPool } from "./notifications-db";
import { getUserPlatformContext } from "./platform-governance-db";
import type { SchoolUser } from "./school-db";
import { matchesMagicBytes, type AllowedUploadMime } from "./uploads-route";

const MAX_LOGO_BYTES = 1_500_000;
const SAFE_LOGO_FILENAME = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|jpg|jpeg|webp)$/i;

function getBrandingUploadsDir(): string {
  const base = process.env.UPLOADS_DIR?.trim() || path.resolve(process.cwd(), "uploads");
  const dir = path.join(base, "branding");
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

type BrandingRow = {
  id: string;
  name: string;
  display_name: string | null;
  slogan: string | null;
  logo_url: string | null;
  primary_color: string | null;
  secondary_color: string | null;
  accent_color: string | null;
  branding_updated_at: Date | string | null;
};

async function canEditSchoolBranding(user: SchoolUser, appUserId: string, schoolId: string): Promise<boolean> {
  const [adminRow, platformCtx] = await Promise.all([
    getNotificationPool().query<{ ok: number }>(
      `SELECT 1 AS ok FROM school_memberships
       WHERE user_id = $1 AND school_id = $2 AND role = 'school_admin' AND active = true
       LIMIT 1`,
      [appUserId, schoolId],
    ),
    getUserPlatformContext(user),
  ]);
  if (adminRow.rows[0]) return true;
  return platformCtx.platformRole === "system_owner" || platformCtx.platformRole === "platform_super_admin";
}

export async function getActiveSchoolBranding(
  user: SchoolUser,
  requestedSchoolId?: string,
): Promise<BrandIdentity> {
  const appUserId = await ensureNotificationUser(user);
  const pool = getNotificationPool();

  let targetSchoolId = requestedSchoolId ?? null;
  if (targetSchoolId) {
    // منع كشف هوية أي مدرسة لغير أعضائها أو قيادة المنصة
    const [memberRes, platformCtx] = await Promise.all([
      pool.query<{ ok: number }>(
        `SELECT 1 AS ok FROM school_memberships
         WHERE user_id = $1 AND school_id = $2 AND active = true
         LIMIT 1`,
        [appUserId, targetSchoolId],
      ),
      getUserPlatformContext(user),
    ]);
    const isPlatformAdmin =
      platformCtx.platformRole === "system_owner" || platformCtx.platformRole === "platform_super_admin";
    if (!memberRes.rows[0] && !isPlatformAdmin) {
      throw new TRPCError({ code: "FORBIDDEN", message: "لا تملك صلاحية عرض هوية هذه المدرسة." });
    }
  } else {
    const mem = await pool.query<{ school_id: string }>(
      `SELECT school_id FROM school_memberships
       WHERE user_id = $1 AND active = true
       ORDER BY (role = 'school_admin') DESC, created_at ASC
       LIMIT 1`,
      [appUserId],
    );
    targetSchoolId = mem.rows[0]?.school_id ?? null;
  }

  if (!targetSchoolId) {
    return resolveSchoolBranding(null);
  }

  const rowRes = await pool.query<BrandingRow>(
    `SELECT id, name, display_name, slogan, logo_url, primary_color, secondary_color, accent_color, branding_updated_at
     FROM schools WHERE id = $1 LIMIT 1`,
    [targetSchoolId],
  );
  const row = rowRes.rows[0];
  if (!row) return resolveSchoolBranding(null);

  const canEdit = await canEditSchoolBranding(user, appUserId, row.id);
  return resolveSchoolBranding({
    schoolId: row.id,
    schoolName: row.name,
    displayName: row.display_name,
    slogan: row.slogan,
    logoUrl: row.logo_url,
    primaryColor: row.primary_color,
    secondaryColor: row.secondary_color,
    accentColor: row.accent_color,
    canEdit,
    updatedAt: row.branding_updated_at ? new Date(row.branding_updated_at).toISOString() : null,
  });
}

export async function updateSchoolBranding(
  user: SchoolUser,
  input: {
    schoolId: string;
    displayName?: string | null;
    slogan?: string | null;
    primaryColor?: string | null;
    secondaryColor?: string | null;
    accentColor?: string | null;
    logoDataUrl?: string | null;
    clearLogo?: boolean;
  },
): Promise<BrandIdentity> {
  const appUserId = await ensureNotificationUser(user);
  const allowed = await canEditSchoolBranding(user, appUserId, input.schoolId);
  if (!allowed) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "تخصيص الهوية البصرية للمدرسة مقصور على مدير المدرسة أو مالك النظام.",
    });
  }

  for (const [label, val] of [
    ["اللون الرئيسي", input.primaryColor],
    ["اللون الثانوي", input.secondaryColor],
    ["اللون الذهبي/التمييز", input.accentColor],
  ] as const) {
    if (val && !isValidHexColor(val)) {
      throw new TRPCError({ code: "BAD_REQUEST", message: `صيغة ${label} غير صالحة (استخدم #RRGGBB).` });
    }
  }

  let nextLogoUrl: string | null | undefined = undefined;
  if (input.clearLogo) {
    nextLogoUrl = null;
  } else if (input.logoDataUrl) {
    const match = /^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=\s]+)$/i.exec(input.logoDataUrl.trim());
    if (!match) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "صيغة الشعار يجب أن تكون PNG أو JPG أو WebP صالحة.",
      });
    }
    const ext = match[1].toLowerCase() === "jpeg" ? "jpg" : match[1].toLowerCase();
    const mime: AllowedUploadMime =
      ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : "image/jpeg";
    const buf = Buffer.from(match[2].replace(/\s+/g, ""), "base64");
    if (buf.length === 0 || buf.length > MAX_LOGO_BYTES) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "حجم ملف الشعار يجب أن لا يتجاوز 1.5 ميجابايت.",
      });
    }
    if (!matchesMagicBytes(buf, mime)) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "محتوى ملف الشعار لا يطابق صيغته المعلنة (PNG/JPG/WebP فقط).",
      });
    }
    const dir = getBrandingUploadsDir();
    const fileName = `${input.schoolId}.${ext}`;
    await fsp.mkdir(dir, { recursive: true });
    await fsp.writeFile(path.join(dir, fileName), buf);
    nextLogoUrl = `/api/branding/logo/${fileName}?v=${Date.now()}`;
  }

  const pool = getNotificationPool();
  const updated = await pool.query<BrandingRow>(
    `UPDATE schools
     SET display_name = CASE WHEN $9::boolean THEN $2 ELSE display_name END,
         slogan = CASE WHEN $10::boolean THEN $3 ELSE slogan END,
         primary_color = COALESCE($4, primary_color),
         secondary_color = COALESCE($5, secondary_color),
         accent_color = COALESCE($6, accent_color),
         logo_url = CASE WHEN $7::boolean THEN $8 ELSE logo_url END,
         branding_updated_at = NOW()
     WHERE id = $1
     RETURNING id, name, display_name, slogan, logo_url, primary_color, secondary_color, accent_color, branding_updated_at`,
    [
      input.schoolId,
      input.displayName !== undefined ? (input.displayName?.trim() || null) : null,
      input.slogan !== undefined ? (input.slogan?.trim() || null) : null,
      input.primaryColor?.trim().toUpperCase() ?? null,
      input.secondaryColor?.trim().toUpperCase() ?? null,
      input.accentColor?.trim().toUpperCase() ?? null,
      nextLogoUrl !== undefined,
      nextLogoUrl ?? null,
      input.displayName !== undefined,
      input.slogan !== undefined,
    ],
  );
  const row = updated.rows[0];
  if (!row) {
    throw new TRPCError({ code: "NOT_FOUND", message: "المدرسة غير موجودة." });
  }

  await writeAuditLog({
    schoolId: row.id,
    actorOpenId: user.openId,
    actorUserId: appUserId,
    action: "school.branding_updated",
    targetType: "school",
    targetId: row.id,
    metadata: {
      displayName: row.display_name,
      primaryColor: row.primary_color,
      accentColor: row.accent_color,
      hasCustomLogo: Boolean(row.logo_url),
    },
  });

  return resolveSchoolBranding({
    schoolId: row.id,
    schoolName: row.name,
    displayName: row.display_name,
    slogan: row.slogan,
    logoUrl: row.logo_url,
    primaryColor: row.primary_color,
    secondaryColor: row.secondary_color,
    accentColor: row.accent_color,
    canEdit: true,
    updatedAt: row.branding_updated_at ? new Date(row.branding_updated_at).toISOString() : null,
  });
}

export function registerBrandingLogoRoute(app: Express, limiter: RequestHandler) {
  app.get("/api/branding/logo/:fileName", limiter, (req, res) => {
    const fileName = String(req.params.fileName || "");
    if (!SAFE_LOGO_FILENAME.test(fileName)) {
      res.status(400).json({ error: "invalid_logo_name" });
      return;
    }
    const filePath = path.join(getBrandingUploadsDir(), fileName);
    if (!fs.existsSync(filePath)) {
      res.status(404).json({ error: "logo_not_found" });
      return;
    }
    const ext = path.extname(fileName).toLowerCase();
    const mime = ext === ".png" ? "image/png" : ext === ".webp" ? "image/webp" : "image/jpeg";
    res.setHeader("Content-Type", mime);
    res.setHeader("Cache-Control", "public, max-age=86400");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.sendFile(filePath);
  });
}

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const PLACEHOLDER_HINTS = ["replace", "changeme", "example", "your-", "secret-here", "talebstudy_staging_pass"];

export function parseEnvFile(content) {
  const map = {};
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eqIdx = line.indexOf("=");
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim();
    const val = line.slice(eqIdx + 1).trim().replace(/^["']|["']$/g, "");
    map[key] = val;
  }
  return map;
}

function looksLikePlaceholder(value) {
  const lower = String(value || "").toLowerCase();
  return PLACEHOLDER_HINTS.some((h) => lower.includes(h));
}

/**
 * يتحقق من جاهزية المشروع (وبشكل اختياري ملف .env.production) قبل النشر الإنتاجي أو بناء متجر Google Play.
 * @param {string} [rootDir]
 * @param {string | null} [envFilePath]
 */
export function verifyProductionReadiness(rootDir = process.cwd(), envFilePath = null) {
  const errors = [];
  const warnings = [];

  // 1. التحقق من هوية التطبيق في app.config.ts
  const appConfig = fs.readFileSync(path.join(rootDir, "app.config.ts"), "utf8");
  if (appConfig.includes("space.manus") || appConfig.includes("files.manuscdn.com")) {
    errors.push("app.config.ts still references legacy space.manus or files.manuscdn.com");
  }
  if (!appConfig.includes("versionCode")) {
    errors.push("app.config.ts is missing android.versionCode");
  }

  // 2. التحقق من إعدادات EAS لبناء .aab
  const eas = JSON.parse(fs.readFileSync(path.join(rootDir, "eas.json"), "utf8"));
  if (eas?.build?.production?.android?.buildType !== "app-bundle") {
    errors.push("eas.json build.production.android.buildType must be 'app-bundle'");
  }
  if (eas?.build?.production?.env?.EXPO_PUBLIC_DEMO_MODE !== "false") {
    errors.push("eas.json build.production.env.EXPO_PUBLIC_DEMO_MODE must be 'false'");
  }

  // 3. التحقق من أصول PWA (manifest + icons + sw.js)
  const manifestPath = path.join(rootDir, "public", "manifest.json");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  if (!Array.isArray(manifest.icons) || manifest.icons.length < 2) {
    errors.push("public/manifest.json must declare at least 192x192 and 512x512 icons");
  }
  for (const rel of ["public/icons/icon-192.png", "public/icons/icon-512.png", "public/sw.js"]) {
    if (!fs.existsSync(path.join(rootDir, rel))) {
      errors.push(`Missing required PWA asset: ${rel}`);
    }
  }

  // 4. التحقق من تسلسل ترحيلات PostgreSQL بدون فجوات
  const migDir = path.join(rootDir, "drizzle", "postgres-migrations");
  const sqlFiles = fs
    .readdirSync(migDir)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  if (sqlFiles.length < 16) {
    errors.push(`Expected at least 16 SQL migrations, found ${sqlFiles.length}`);
  }
  sqlFiles.forEach((file, idx) => {
    const expectedPrefix = String(idx + 1).padStart(4, "0") + "_";
    if (!file.startsWith(expectedPrefix)) {
      errors.push(`Migration sequence gap or ordering error at index ${idx + 1}: found ${file}`);
    }
  });

  // 5. التحقق من خدمات وإعدادات docker-compose.prod.yml الأساسية
  const prodCompose = fs.readFileSync(path.join(rootDir, "docker-compose.prod.yml"), "utf8");
  for (const token of ["  db:", "  api:", "  caddy:", "  backup:", "  cron:", "talebstudy_prod_uploads:", "MFA_ENCRYPTION_KEY", "livekit.prod.yaml"]) {
    if (!prodCompose.includes(token)) {
      errors.push(`docker-compose.prod.yml is missing required section: ${token.trim()}`);
    }
  }
  if (prodCompose.includes("./deploy/livekit.yaml:")) {
    errors.push("docker-compose.prod.yml must mount ./deploy/livekit.prod.yaml instead of ./deploy/livekit.yaml");
  }

  // 6. فحص ملف .env.production اختياريًا عند تمريره قبل النشر على VPS
  if (envFilePath) {
    const resolvedEnv = path.isAbsolute(envFilePath) ? envFilePath : path.join(rootDir, envFilePath);
    if (!fs.existsSync(resolvedEnv)) {
      errors.push(`Env file not found: ${resolvedEnv}`);
    } else {
      const env = parseEnvFile(fs.readFileSync(resolvedEnv, "utf8"));
      if (!env.APP_DOMAIN || env.APP_DOMAIN.includes("localhost") || env.APP_DOMAIN.includes("://") || looksLikePlaceholder(env.APP_DOMAIN)) {
        errors.push("APP_DOMAIN must be a real production hostname without protocol (e.g. app.talebstudy.com)");
      }
      if (!env.JWT_SECRET || env.JWT_SECRET.length < 32 || looksLikePlaceholder(env.JWT_SECRET)) {
        errors.push("JWT_SECRET must be a strong random secret (>= 32 chars, not a placeholder)");
      }
      if (!env.MFA_ENCRYPTION_KEY || env.MFA_ENCRYPTION_KEY.length < 32 || looksLikePlaceholder(env.MFA_ENCRYPTION_KEY)) {
        errors.push("MFA_ENCRYPTION_KEY must be a strong random secret (>= 32 chars, not a placeholder)");
      } else if (env.JWT_SECRET && env.MFA_ENCRYPTION_KEY === env.JWT_SECRET) {
        errors.push("MFA_ENCRYPTION_KEY must be distinct from JWT_SECRET");
      }
      if (!env.CRON_SECRET || env.CRON_SECRET.length < 24 || looksLikePlaceholder(env.CRON_SECRET)) {
        errors.push("CRON_SECRET must be a strong random secret (>= 24 chars, not a placeholder)");
      }
      if (!env.PROD_DB_PASSWORD || env.PROD_DB_PASSWORD.length < 16 || looksLikePlaceholder(env.PROD_DB_PASSWORD)) {
        errors.push("PROD_DB_PASSWORD must be a strong password (>= 16 chars, not a placeholder)");
      }
      if (!env.RESEND_API_KEY) {
        warnings.push("RESEND_API_KEY is unset (password reset emails will log to server stdout instead of emailing)");
      }
      if (!env.SENTRY_DSN) {
        warnings.push("SENTRY_DSN is unset (production error tracking is disabled)");
      }
      if (!env.S3_BACKUP_BUCKET) {
        warnings.push("S3_BACKUP_BUCKET is unset (daily PostgreSQL backups will be stored locally only)");
      }
    }
  }

  return {
    ok: errors.length === 0,
    migrationsCount: sqlFiles.length,
    errors,
    warnings,
  };
}

const isMain =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  const envArg = process.argv[2] || null;
  const result = verifyProductionReadiness(process.cwd(), envArg);
  console.log(`[verify:prod] migrations=${result.migrationsCount} ok=${result.ok}`);
  for (const w of result.warnings) console.warn(`[verify:prod] WARN: ${w}`);
  for (const e of result.errors) console.error(`[verify:prod] ERROR: ${e}`);
  if (!result.ok) process.exit(1);
}

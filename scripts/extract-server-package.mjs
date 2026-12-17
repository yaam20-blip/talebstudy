import fs from "node:fs";
import path from "node:path";

export const SERVER_RUNTIME_PACKAGES = [
  "@trpc/server",
  "axios",
  "cookie",
  "dotenv",
  "express",
  "express-rate-limit",
  "helmet",
  "jose",
  "pg",
  "superjson",
  "zod",
];

export const SERVER_BUILD_PACKAGES = ["esbuild"];

/**
 * يستخرج الإصدارات المثبّتة بدقة (بدون ^ أو ~) من pnpm-lock.yaml لضمان بناء Docker حتمي (Audit P2-1).
 */
export function resolvePinnedVersionsFromPnpmLock(lockYaml, packageNames) {
  const lines = lockYaml.split(/\r?\n/);
  const resolved = new Map();
  let inRootImporter = false;
  let inDepSection = false;
  let currentPkg = null;

  for (const rawLine of lines) {
    if (/^importers:\s*$/.test(rawLine)) {
      inRootImporter = false;
      continue;
    }
    if (/^  \.:\s*$/.test(rawLine)) {
      inRootImporter = true;
      inDepSection = false;
      currentPkg = null;
      continue;
    }
    if (inRootImporter && /^[a-zA-Z0-9_-]+:/.test(rawLine)) {
      // نهاية قسم importers (مثل packages: أو snapshots:)
      break;
    }
    if (!inRootImporter) continue;

    if (/^    (dependencies|devDependencies|optionalDependencies):\s*$/.test(rawLine)) {
      inDepSection = true;
      currentPkg = null;
      continue;
    }
    if (/^    [a-zA-Z0-9_-]+:/.test(rawLine)) {
      inDepSection = false;
      currentPkg = null;
      continue;
    }
    if (!inDepSection) continue;

    const pkgMatch = rawLine.match(/^      (?:'([^']+)'|"([^"]+)"|([@a-zA-Z0-9._/-]+)):\s*$/);
    if (pkgMatch) {
      currentPkg = pkgMatch[1] || pkgMatch[2] || pkgMatch[3];
      continue;
    }

    if (currentPkg) {
      const verMatch = rawLine.match(/^        version:\s*'?([^\s'()]+)/);
      if (verMatch) {
        const cleanVersion = verMatch[1].replace(/^['"]|['"]$/g, "").split("(")[0].trim();
        if (cleanVersion && !resolved.has(currentPkg)) {
          resolved.set(currentPkg, cleanVersion);
        }
        currentPkg = null;
      }
    }
  }

  const out = {};
  for (const name of packageNames) {
    const version = resolved.get(name);
    if (!version || !/^\d+\.\d+\.\d+([-.][0-9A-Za-z.]+)?$/.test(version)) {
      throw new Error(`Could not resolve exact pinned version for "${name}" from pnpm-lock.yaml (got: ${version ?? "missing"})`);
    }
    out[name] = version;
  }
  return out;
}

export function buildPinnedServerPackageJson(rootDir = process.cwd()) {
  const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, "package.json"), "utf8"));
  const lockYaml = fs.readFileSync(path.join(rootDir, "pnpm-lock.yaml"), "utf8");

  const dependencies = resolvePinnedVersionsFromPnpmLock(lockYaml, SERVER_RUNTIME_PACKAGES);
  const devDependencies = resolvePinnedVersionsFromPnpmLock(lockYaml, SERVER_BUILD_PACKAGES);

  return {
    name: pkg.name,
    version: pkg.version,
    private: true,
    type: "module",
    dependencies,
    devDependencies,
  };
}

// تنفيذ مباشر عند التشغيل من سطر الأوامر (مثل خطوة بناء Dockerfile)
const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
if (isMain) {
  const outPath = process.argv[2] || "package.server.json";
  const serverPkg = buildPinnedServerPackageJson(process.cwd());
  fs.writeFileSync(outPath, JSON.stringify(serverPkg, null, 2) + "\n", "utf8");
}

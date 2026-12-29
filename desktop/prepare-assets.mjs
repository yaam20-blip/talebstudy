import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const srcWebBuild = path.join(rootDir, "web-build");
const destWebDist = path.join(__dirname, "web-dist");
const srcIcon = path.join(rootDir, "assets", "images", "icon.png");
const assetsDir = path.join(__dirname, "assets");
const destIconPng = path.join(assetsDir, "icon.png");
const destIconIco = path.join(assetsDir, "icon.ico");

/**
 * يصغّر أيقونة المصدر (1024×1024) إلى 256×256 PNG نظيف حتى يقبلها NSIS/electron-builder
 * دون خطأ "invalid icon file size".
 */
function generateResized256Png(sourcePath, outputPath) {
  if (process.platform === "win32") {
    const psScript = [
      "Add-Type -AssemblyName System.Drawing",
      "$src = [System.Drawing.Image]::FromFile($env:SRC_ICON)",
      "$bmp = New-Object System.Drawing.Bitmap(256, 256)",
      "$g = [System.Drawing.Graphics]::FromImage($bmp)",
      "$g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic",
      "$g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality",
      "$g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality",
      "$g.DrawImage($src, 0, 0, 256, 256)",
      "$bmp.Save($env:OUT_ICON, [System.Drawing.Imaging.ImageFormat]::Png)",
      "$g.Dispose(); $bmp.Dispose(); $src.Dispose()",
    ].join("; ");
    execFileSync("powershell", ["-NoProfile", "-Command", psScript], {
      env: { ...process.env, SRC_ICON: sourcePath, OUT_ICON: outputPath },
      stdio: "inherit",
    });
    return;
  }
  fs.copyFileSync(sourcePath, outputPath);
}

/**
 * يبني ملف Windows ICO قياسي يحتوي على إطار PNG مضمّن بحجم 256×256.
 */
function writePngAsIco(pngPath, icoPath) {
  const png = fs.readFileSync(pngPath);
  const header = Buffer.alloc(22);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type = ICO
  header.writeUInt16LE(1, 4); // count = 1 image
  header.writeUInt8(0, 6); // width = 0 => 256px (PNG payload)
  header.writeUInt8(0, 7); // height = 0 => 256px
  header.writeUInt8(0, 8); // color palette
  header.writeUInt8(0, 9); // reserved
  header.writeUInt16LE(1, 10); // color planes
  header.writeUInt16LE(32, 12); // bits per pixel
  header.writeUInt32LE(png.length, 14); // image byte size
  header.writeUInt32LE(22, 18); // offset to PNG payload
  fs.writeFileSync(icoPath, Buffer.concat([header, png]));
}

fs.mkdirSync(assetsDir, { recursive: true });
if (!fs.existsSync(srcIcon)) {
  throw new Error(`Missing source icon: ${srcIcon}`);
}
generateResized256Png(srcIcon, destIconPng);
writePngAsIco(destIconPng, destIconIco);
console.log(`[desktop] generated 256x256 icon.png + icon.ico (${fs.statSync(destIconIco).size} bytes)`);

if (!fs.existsSync(path.join(srcWebBuild, "index.html"))) {
  throw new Error("Missing web-build/index.html. Run web export before building desktop.");
}
fs.rmSync(destWebDist, { recursive: true, force: true });
fs.cpSync(srcWebBuild, destWebDist, { recursive: true });
const bundledApiBaseUrl = (process.env.EXPO_PUBLIC_API_BASE_URL || process.env.MASARI_API_URL || "").trim().replace(/\/+$/, "");
fs.writeFileSync(
  path.join(destWebDist, "desktop-runtime.json"),
  JSON.stringify({ apiBaseUrl: bundledApiBaseUrl }, null, 2) + "\n",
  "utf8",
);
console.log(`[desktop] copied web-build -> desktop/web-dist (apiBaseUrl=${bundledApiBaseUrl || "default"})`);

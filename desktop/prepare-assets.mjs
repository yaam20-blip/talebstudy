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
 * يبني ملف Windows ICO قياسي يحتوي على إطار PNG مضمّن (مدعوم في Windows Vista/10/11 و electron-builder).
 */
function writePngAsIco(pngPath, icoPath) {
  const png = fs.readFileSync(pngPath);
  // ICONDIR (6 bytes) + ICONDIRENTRY (16 bytes) + PNG payload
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
fs.copyFileSync(srcIcon, destIconPng);
writePngAsIco(destIconPng, destIconIco);
console.log(`[desktop] generated icon.png + icon.ico (${fs.statSync(destIconIco).size} bytes)`);

if (!fs.existsSync(path.join(srcWebBuild, "index.html"))) {
  throw new Error("Missing web-build/index.html. Run web export before building desktop.");
}
fs.rmSync(destWebDist, { recursive: true, force: true });
fs.cpSync(srcWebBuild, destWebDist, { recursive: true });
console.log(`[desktop] copied web-build -> desktop/web-dist`);

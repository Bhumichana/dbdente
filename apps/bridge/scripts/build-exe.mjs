/**
 * สร้างไฟล์ติดตั้งเดียว dist/dbdente-bridge.exe (Node Single Executable Application — ไม่ต้องลง Node ที่คลินิก)
 *   npm run build:exe                                   → ใช้ API ค่าเริ่มต้น http://localhost:4000
 *   BRIDGE_DEFAULT_API=https://api.example.com npm run build:exe
 *   npm run build:exe -- --publish                      → คัดลอกไปที่ apps/api/data/bridge/ ให้ดาวน์โหลดจากหน้าเว็บได้
 * ต้อง build บน Windows (ใช้ node.exe ของเครื่องที่ build เป็นฐาน)
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = path.join(root, "dist");
fs.rmSync(dist, { recursive: true, force: true });
fs.mkdirSync(dist, { recursive: true });

const api = process.env.BRIDGE_DEFAULT_API || "http://localhost:4000";
await build({
  entryPoints: [path.join(root, "src/main.ts")],
  bundle: true,
  platform: "node",
  target: "node22",
  format: "cjs",
  outfile: path.join(dist, "bridge.cjs"),
  define: { __DEFAULT_API__: JSON.stringify(api) },
  legalComments: "none",
  logLevel: "warning",
});

const seaConfig = path.join(dist, "sea-config.json");
fs.writeFileSync(seaConfig, JSON.stringify({ main: path.join(dist, "bridge.cjs"), output: path.join(dist, "sea-prep.blob"), disableExperimentalSEAWarning: true }));
execFileSync(process.execPath, ["--experimental-sea-config", seaConfig], { stdio: "inherit" });

const exe = path.join(dist, process.platform === "win32" ? "dbdente-bridge.exe" : "dbdente-bridge");
fs.copyFileSync(process.execPath, exe);
const postject = path.join(root, "node_modules", "postject", "dist", "cli.js");
execFileSync(process.execPath, [postject, exe, "NODE_SEA_BLOB", path.join(dist, "sea-prep.blob"), "--sentinel-fuse", "NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2"], { stdio: "inherit" });
for (const f of ["sea-prep.blob", "sea-config.json"]) fs.rmSync(path.join(dist, f));

const mb = (fs.statSync(exe).size / 1024 / 1024).toFixed(0);
console.log(`✓ ${exe} (${mb} MB) · API ค่าเริ่มต้น ${api}`);
if (process.argv.includes("--publish")) {
  const pub = path.join(root, "..", "api", "data", "bridge");
  fs.mkdirSync(pub, { recursive: true });
  fs.copyFileSync(exe, path.join(pub, path.basename(exe)));
  console.log(`✓ คัดลอกไปที่ ${pub} (ดาวน์โหลดได้จากหน้า Local Bridge)`);
}

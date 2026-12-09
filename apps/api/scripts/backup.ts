/**
 * สำรอง / ตรวจ / กู้คืนข้อมูล (ทีม DBD)
 *   npm run backup -- now                     สำรองทันที (ในเครื่อง + Cloud ถ้าตั้งไว้)
 *   npm run backup -- list                    รายการไฟล์สำรอง (ในเครื่อง / Cloud)
 *   npm run backup -- verify <ไฟล์> [--deep]  ตรวจความสมบูรณ์ · --deep = ทดลองกู้คืนลงฐานข้อมูลชั่วคราวแล้วนับแถว
 *   npm run backup -- restore <ไฟล์> --yes    กู้คืนทับข้อมูลปัจจุบัน (หยุด API ก่อน · สำรองของเดิมไว้ให้อัตโนมัติ)
 *   npm run backup -- decrypt <ไฟล์>          ถอดรหัสเป็น .tar.gz (ให้คนเปิดดู)
 *   npm run backup -- keygen                  สร้าง BACKUP_KEY ใหม่
 * <ไฟล์> = path, ชื่อไฟล์ในโฟลเดอร์สำรอง หรือชื่อไฟล์บน Cloud (ดาวน์โหลดให้)
 */
import crypto from "node:crypto";
import { config } from "../src/config.js";
import { decryptTo, listBackups, loadKey, locate, restore, runBackup, verify, verifyDeep } from "../src/backup/index.js";
import { closeStore, initStore } from "../src/store.js";

const [cmd, arg] = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const has = (f: string) => process.argv.includes(f);
const mb = (n: number) => `${(n / 1024 / 1024).toFixed(1)} MB`;
const summary = (m: { createdAt: string; kind: string; tables: Record<string, number>; files: { count: number; bytes: number } }) =>
  `สร้างเมื่อ ${new Date(m.createdAt).toLocaleString("th-TH", { timeZone: "Asia/Bangkok" })} (${m.kind}) · ${Object.keys(m.tables).length} ตาราง ${Object.values(m.tables).reduce((a, b) => a + b, 0)} แถว · ไฟล์พัก ${m.files.count} ไฟล์ ${mb(m.files.bytes)}`;

async function apiRunning() {
  try {
    await fetch(`http://localhost:${config.port}/api/auth/config`, { signal: AbortSignal.timeout(1500) });
    return true;
  } catch {
    return false;
  }
}

async function main() {
  if (cmd === "keygen") {
    console.log(`BACKUP_KEY=${crypto.randomBytes(32).toString("base64")}\n\nใส่ใน .env และเก็บสำเนาไว้นอกเครื่องนี้ (เช่น password manager ของทีม) — ไม่มีกุญแจ = เปิดไฟล์สำรองไม่ได้`);
    return;
  }
  if (cmd === "decrypt") {
    const file = await locate(arg);
    const out = file.replace(/\.dbk$/, ".tar.gz");
    await decryptTo(file, loadKey().key, out);
    console.log(`✓ ${out} (ข้อมูลผู้ป่วยไม่ได้เข้ารหัสแล้ว — ลบทิ้งเมื่อใช้เสร็จ)`);
    return;
  }
  if (cmd === "restore") {
    if (!arg) throw new Error("ระบุไฟล์ที่จะกู้คืน");
    if (!has("--yes")) throw new Error("การกู้คืนจะเขียนทับข้อมูลปัจจุบันทั้งหมด — ใส่ --yes เพื่อยืนยัน");
    if (await apiRunning()) throw new Error(`API ยังทำงานอยู่ที่พอร์ต ${config.port} — หยุด API ก่อนกู้คืน (API เก็บข้อมูลไว้ในหน่วยความจำ)`);
  }
  await initStore();
  try {
    if (cmd === "now") {
      const f = await runBackup("manual");
      console.log(`✓ ${f}`);
    } else if (cmd === "list") {
      const { local, remote } = await listBackups();
      console.log(`ในเครื่อง (${config.backup.dir}):`);
      for (const b of local) console.log(`  ${b.name}  ${mb(b.size)}`);
      if (remote.length) {
        console.log(`Cloud (${config.backup.s3.bucket}/${config.backup.s3.prefix}):`);
        for (const b of remote) console.log(`  ${b.name}  ${mb(b.size)}`);
      }
    } else if (cmd === "verify") {
      const file = await locate(arg);
      if (has("--deep")) {
        const r = await verifyDeep(file);
        console.log(`✓ กู้คืนลงฐานข้อมูลชั่วคราวได้ครบทุกแถว\n  ${summary(r.manifest)}`);
      } else console.log(`✓ ไฟล์สมบูรณ์ ถอดรหัสได้\n  ${summary(await verify(file))}`);
    } else if (cmd === "restore") {
      const m = await restore(await locate(arg));
      console.log(`✓ กู้คืนแล้ว: ${summary(m)}\n  เปิด API ได้เลย`);
    } else throw new Error("ใช้: npm run backup -- now | list | verify <ไฟล์> [--deep] | restore <ไฟล์> --yes | decrypt <ไฟล์> | keygen");
  } finally {
    await closeStore();
  }
}

main().catch((e) => {
  console.error(`✗ ${(e as Error).message}`);
  process.exitCode = 1;
});

/**
 * ย้ายข้อมูลเดิมจากไฟล์ JSON (ระยะ 0) เข้า PostgreSQL — ล้างข้อมูลใน DB ก่อน
 *   npm run db:import-json                 → ใช้ data/db.json + data/audit.log
 *   npm run db:import-json -- <db.json>    → ระบุไฟล์เอง
 * หลังนำเข้า จะโหลดกลับจาก DB มาเทียบกับไฟล์ ต้องตรงกันทุกฟิลด์
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { config } from "../src/config.js";
import type { AuditEntry, Db } from "../src/domain.js";
import { audit, closeStore, initStore, readAll, readAudit, replaceDb, save, withClinic } from "../src/store.js";

const file = process.argv[2] ?? path.join(config.dataDir, "db.json");
const auditFile = path.join(path.dirname(file), "audit.log");
const read = () => JSON.parse(fs.readFileSync(file, "utf8")) as Db;

await initStore();
await replaceDb(read());

const entries = fs.existsSync(auditFile)
  ? fs.readFileSync(auditFile, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as AuditEntry)
  : [];
// audit ทีละคลินิก (ในบริบทของคลินิกนั้น → บันทึกรวมใน save เดียว)
for (const clinicId of new Set(entries.map((e) => e.clinicId))) {
  await withClinic(clinicId, () => {
    for (const e of entries) if (e.clinicId === clinicId) audit(e);
    return save();
  });
}

// ตรวจ: โหลดใหม่จาก DB แล้วเทียบกับไฟล์ (JSON round-trip ตัด undefined ทิ้งเหมือนกัน)
await closeStore();
await initStore();
const norm = (v: unknown) => JSON.parse(JSON.stringify(v));
const want = norm(read()) as Db;
const got = norm(await readAll()) as Db;
for (const k of Object.keys(want) as (keyof Db)[]) {
  assert.deepEqual(got[k], want[k], `${k} ไม่ตรงกับไฟล์`);
}
const clinicIds = [...new Set(entries.map((e) => e.clinicId))];
const auditCount = (await Promise.all(clinicIds.map((c) => readAudit(c, 1_000_000)))).flat().length;
assert.equal(auditCount, entries.length, "จำนวน audit ไม่ตรง");
await closeStore();
console.log(`นำเข้าแล้ว และตรวจตรงกันทุกฟิลด์: ${Object.entries(want).map(([k, v]) => `${k} ${Array.isArray(v) ? v.length : Object.keys(v).length}`).join(", ")}, audit ${entries.length}`);

/**
 * ทดสอบกติกาเก็บไฟล์สำรอง (ไม่แตะไฟล์จริง): npm run test:retention
 * จำลองสำรองทุกคืน 400 วัน + สำรองมือหลายครั้งในวันเดียว + pre-restore
 */
import assert from "node:assert/strict";
import { selectKeep } from "../src/backup/index.js";
import { config } from "../src/config.js";

const name = (d: Date, kind = "daily") => {
  const th = new Date(d.getTime() + 7 * 3600_000).toISOString();
  return `${config.backup.name}-${th.slice(0, 10).replaceAll("-", "")}-${th.slice(11, 19).replaceAll(":", "")}-${kind}.dbk`;
};
const now = new Date("2026-11-29T05:00:00Z");
const day = (n: number) => new Date(now.getTime() - 9.5 * 3600_000 - n * 864e5); // 02:30 เวลาไทยของแต่ละวัน

const names: string[] = [];
for (let i = 0; i < 400; i++) names.push(name(day(i)));
names.push(name(new Date(now.getTime() - 60_000), "manual")); // สำรองมือวันนี้ 2 ครั้ง
names.push(name(new Date(now.getTime() - 3 * 3600_000), "manual"));
names.push(name(new Date(now.getTime() - 30_000), "pre-restore")); // ก่อนกู้คืน (ล่าสุด)
names.push(name(new Date(now.getTime() - 40 * 864e5), "pre-restore")); // เก่ากว่า 30 วัน
names.push("other-system-20261129-010000-daily.dbk"); // ของระบบอื่น — ไม่ยุ่ง

const { keep, all } = selectKeep(names, now);
const kept = [...keep].sort().reverse();
console.log(`ทั้งหมด ${all.length} ไฟล์ → เก็บ ${keep.size}`);
for (const k of kept) console.log("  ", k);

const latestRegular = name(new Date(now.getTime() - 60_000), "manual");
assert.ok(keep.has(latestRegular), "ไฟล์ล่าสุดต้องอยู่เสมอ");
assert.ok(keep.has(name(new Date(now.getTime() - 30_000), "pre-restore")), "pre-restore ใหม่ต้องอยู่");
assert.ok(!keep.has(name(new Date(now.getTime() - 40 * 864e5), "pre-restore")), "pre-restore เกิน 30 วันต้องถูกลบ");
assert.ok(!all.includes("other-system-20261129-010000-daily.dbk"), "ไม่แตะไฟล์ของระบบอื่น");
const regular = kept.filter((k) => !k.includes("pre-restore"));
const days = new Set(regular.map((k) => k.split("-")[1]));
assert.ok(regular.length >= 7 + 4 + 12 - 6 && regular.length <= 7 + 4 + 12, `จำนวนที่เก็บควรอยู่ระหว่าง 17–23 (ได้ ${regular.length})`);
assert.equal(days.size, regular.length, "วันละไม่เกิน 1 ไฟล์");
const oldest = regular.at(-1)!.split("-")[1];
assert.ok(oldest >= "20251101" && oldest <= "20251231", `ไฟล์เก่าสุดควรย้อนหลังราว 12 เดือน (ได้ ${oldest})`);
for (let i = 0; i < 7; i++) {
  const d = name(day(i)).split("-")[1];
  assert.ok(days.has(d) || i === 0, `ต้องมีของ 7 วันล่าสุด (ขาด ${d})`);
}
console.log("✓ กติกาเก็บย้อนหลังถูกต้อง");

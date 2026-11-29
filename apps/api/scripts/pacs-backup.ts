/**
 * สำรอง / ตรวจ / กู้คืนภาพใน PACS (ทีม DBD)
 *   npm run pacs-backup -- now [--full]                สำรองภาพใหม่ทันที (--full = ไล่ตรวจทุก study)
 *   npm run pacs-backup -- status                      สรุปสารบัญ + สถานะล่าสุด
 *   npm run pacs-backup -- verify [--quick] [--cloud-sample N]
 *                                                      ถอดรหัสไฟล์ในเครื่องทุกไฟล์ตรวจ sha256 · เช็กว่าบน Cloud ครบ · สุ่มโหลดจาก Cloud มาตรวจ N ไฟล์
 *   npm run pacs-backup -- restore --patient <PatientID> | --study <StudyUID> | --all [--include-deleted] [--dry-run] --yes
 *                                                      ส่งภาพกลับเข้า PACS (ข้ามภาพที่มีอยู่แล้ว) — ต้องรันด้วย DCM4CHEE_READ_ONLY=false
 *   npm run pacs-backup -- rebuild-catalog [--cloud]   สร้างสารบัญใหม่จากไฟล์สำรอง (เครื่องใหม่ / ฐานข้อมูลหาย)
 */
import { config } from "../src/config.js";
import { catalogTotals, readPacsStatus, rebuildCatalog, restorePacs, runPacsBackup, verifyPacs } from "../src/backup/pacs.js";
import { closeStore, initStore } from "../src/store.js";

const argv = process.argv.slice(2);
const cmd = argv[0];
const has = (f: string) => argv.includes(f);
const opt = (f: string) => {
  const i = argv.indexOf(f);
  return i >= 0 ? argv[i + 1] : undefined;
};
const gb = (n: number) => (n > 1024 ** 3 ? `${(n / 1024 ** 3).toFixed(2)} GB` : `${(n / 1024 ** 2).toFixed(1)} MB`);
const log = (s: string) => console.log(`  ${s}`);
const th = (iso?: string) => (iso ? new Date(iso).toLocaleString("th-TH", { timeZone: "Asia/Bangkok" }) : "—");

async function main() {
  await initStore();
  try {
    if (cmd === "now") {
      const r = await runPacsBackup({ full: has("--full"), log });
      console.log(`✓ PACS ${r.studies} study ${r.instances} ภาพ · ตรวจ ${r.checkedStudies} study · สำรองเพิ่ม ${r.added} ภาพ · ขึ้น Cloud ${r.uploaded}${r.markedDeleted ? ` · หายจาก PACS ${r.markedDeleted}` : ""}${r.restoredSeen ? ` · กลับมาใน PACS ${r.restoredSeen}` : ""} (${(r.durationMs / 1000).toFixed(1)} วิ)`);
      if (r.failed) {
        console.error(`✗ ไม่สำเร็จ ${r.failed} ภาพ: ${readPacsStatus().lastError}`);
        process.exitCode = 1;
      }
    } else if (cmd === "status") {
      const s = readPacsStatus();
      const t = await catalogTotals();
      console.log(`โฟลเดอร์: ${config.backup.pacs.dir}`);
      console.log(`สารบัญ: ${t.instances} ภาพ (ต้นฉบับ ${gb(t.bytes)} · เก็บจริง ${gb(t.storedBytes)}) · หายจาก PACS แล้ว ${t.deleted} · ยังไม่ขึ้น Cloud ${t.pendingOffsite}`);
      console.log(`PACS ตอนตรวจล่าสุด: ${s.pacsStudies ?? "—"} study ${s.pacsInstances ?? "—"} ภาพ`);
      console.log(`สำเร็จล่าสุด ${th(s.lastSuccessAt)} · ตรวจทั้งหมดล่าสุด ${th(s.lastFullAt)}${s.lastError ? `\n✗ ${s.lastError}` : ""}${s.offsiteError ? `\n✗ Cloud: ${s.offsiteError}` : ""}`);
    } else if (cmd === "verify") {
      const r = await verifyPacs({ quick: has("--quick"), cloudSample: Number(opt("--cloud-sample") ?? 0), log });
      console.log(`สารบัญ ${r.catalog} ภาพ · ตรวจในเครื่อง ${r.localChecked}${has("--quick") ? " (ขนาดไฟล์)" : " (ถอดรหัส + sha256)"} · บน Cloud ${r.remoteChecked} · โหลดจาก Cloud มาตรวจ ${r.remoteDownloaded}${r.orphans ? ` · ไฟล์นอกสารบัญ ${r.orphans}` : ""}`);
      if (r.problems.length) {
        for (const p of r.problems.slice(0, 20)) console.error(`  ✗ ${p.name}: ${p.issue}`);
        throw new Error(`พบปัญหา ${r.problems.length} รายการ`);
      }
      console.log("✓ ไฟล์สำรองภาพครบและถูกต้อง");
    } else if (cmd === "restore") {
      const f = { all: has("--all"), patientId: opt("--patient"), studyUid: opt("--study"), includeDeleted: has("--include-deleted") };
      const dryRun = has("--dry-run");
      if (!dryRun && !has("--yes")) throw new Error("การกู้คืนจะส่งภาพเข้า PACS — ใส่ --yes เพื่อยืนยัน (หรือ --dry-run เพื่อดูก่อน)");
      console.log(`กู้คืนเข้า ${config.dcm4chee.rsUrl}${dryRun ? " (ทดลอง ไม่ส่งจริง)" : ""}`);
      const r = await restorePacs(f, { dryRun, log });
      console.log(`${dryRun ? "จะส่ง" : "ส่งเข้า PACS"} ${r.restored} ภาพ · มีอยู่แล้ว ${r.skipped} · ไม่สำเร็จ ${r.failed} (จากทั้งหมด ${r.total})`);
      for (const e of r.errors) console.error(`  ✗ ${e}`);
      if (r.failed) process.exitCode = 1;
    } else if (cmd === "rebuild-catalog") {
      const r = await rebuildCatalog({ from: has("--cloud") ? "cloud" : "local", log });
      console.log(`พบ ${r.found} ไฟล์ · เพิ่มเข้าสารบัญ ${r.added} · มีอยู่แล้ว ${r.updated} · อ่านไม่ได้ ${r.failed}`);
      if (r.failed) process.exitCode = 1;
    } else throw new Error("ใช้: npm run pacs-backup -- now [--full] | status | verify [--quick] [--cloud-sample N] | restore (--patient ID | --study UID | --all) --yes | rebuild-catalog [--cloud]");
  } finally {
    await closeStore();
  }
}

main().catch((e) => {
  console.error(`✗ ${(e as Error).message}`);
  process.exitCode = 1;
});

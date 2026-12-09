/**
 * ทดสอบสำรอง/กู้คืนภาพ PACS ครบวงจรกับ dcm4chee ทดลอง (infra/dcm4chee-dev) — ห้ามรันกับ PACS จริง
 *   DCM4CHEE_READ_ONLY=false npm run test:pacs-backup
 * สร้าง study ทดสอบ (PatientID TEST-PACSBK) → สำรอง → ลบจาก PACS → กู้คืน → ตรวจ → ไฟล์ถูกแก้ → สร้างสารบัญใหม่ → ลบของทดสอบทิ้ง
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import dcmjs from "dcmjs";
import { config } from "../src/config.js";
import { loadKey } from "../src/backup/index.js";
import { objectName, readObject, rebuildCatalog, restorePacs, runPacsBackup, verifyPacs } from "../src/backup/pacs.js";
import { deleteObject, s3Configured } from "../src/backup/s3.js";
import { Dcm4cheeSource } from "../src/imaging/dcm4cheeSource.js";
import { closeStore, getPool, initStore } from "../src/store.js";

if (!/localhost|127\.0\.0\.1/.test(config.dcm4chee.rsUrl)) throw new Error("ทดสอบได้เฉพาะ PACS ในเครื่อง (localhost)");
const PID = "TEST-PACSBK";
const src = new Dcm4cheeSource();
const ok = (s: string) => console.log(`✓ ${s}`);
const local = (sop: string) => path.join(config.backup.pacs.dir, ...objectName(sop).split("/"));
const uid = () => `2.25.${BigInt(`0x${crypto.randomUUID().replaceAll("-", "")}`).toString()}`;

async function pacsDelete(study: string) {
  const h = await src.authHeaders();
  const rs = config.dcm4chee.rsUrl;
  const r1 = await fetch(`${rs}/studies/${study}/reject/113039%5EDCM`, { method: "POST", headers: h });
  assert.ok(r1.ok, `reject ${r1.status} ${await r1.text()}`);
  const r2 = await fetch(`${rs}/studies/${study}`, { method: "DELETE", headers: h });
  assert.ok(r2.ok, `delete ${r2.status} ${await r2.text()}`);
}

async function main() {
  await initStore();
  const db = getPool();
  const { key } = loadKey();
  let study = "";
  try {
    // 0. ฐาน: สำรองให้ครบก่อน
    await runPacsBackup({ full: true });
    const before = await runPacsBackup();
    assert.equal(before.added, 0);
    assert.equal(before.checkedStudies, 0, "รอบปกติต้องไม่ไล่ study ที่ไม่เปลี่ยน");
    ok("รอบที่ไม่มีภาพใหม่ ไม่ดาวน์โหลดอะไร ไม่ไล่ตรวจ study เดิม");

    // 1. ภาพใหม่ใน PACS
    const any = (await db.query<{ sop: string }>("select sop_uid as sop from pacs_backup.instances where deleted_at is null limit 1")).rows[0];
    const { body: orig } = await readObject(local(any.sop), key);
    const dict = dcmjs.data.DicomMessage.readFile(orig.buffer.slice(orig.byteOffset, orig.byteOffset + orig.byteLength));
    study = uid();
    const sop = uid();
    dict.dict["0020000D"] = { vr: "UI", Value: [study] };
    dict.dict["0020000E"] = { vr: "UI", Value: [uid()] };
    dict.dict["00080018"] = { vr: "UI", Value: [sop] };
    dict.meta["00020003"] = { vr: "UI", Value: [sop] };
    dict.dict["00100020"] = { vr: "LO", Value: [PID] };
    dict.dict["00100010"] = { vr: "PN", Value: [{ Alphabetic: "TEST^BACKUP" }] };
    await src.store(Buffer.from(dict.write()));
    const r1 = await runPacsBackup();
    assert.equal(r1.added, 1);
    assert.equal(r1.checkedStudies, 1);
    if (s3Configured()) assert.equal(r1.uploaded, 1);
    ok(`ภาพใหม่ถูกสำรองในรอบถัดไป (เฉพาะ study ที่เปลี่ยน)${s3Configured() ? " + ขึ้น Cloud" : ""}`);
    const row = (await db.query("select * from pacs_backup.instances where sop_uid = $1", [sop])).rows[0];
    assert.equal(row.patient_id, PID);
    assert.ok(!fs.readFileSync(local(sop)).includes(Buffer.from(PID)), "ไฟล์สำรองต้องไม่มีข้อมูลผู้ป่วยแบบอ่านออก");
    ok("ไฟล์สำรองเข้ารหัส (ไม่พบ PatientID ในไฟล์)");

    // 2. ลบจาก PACS → บันทึกว่าหาย แต่ไฟล์ยังอยู่
    await pacsDelete(study);
    const r2 = await runPacsBackup();
    assert.equal(r2.markedDeleted, 1);
    assert.ok(fs.existsSync(local(sop)));
    ok("study ที่ถูกลบจาก PACS → บันทึก deletedAt · ไฟล์สำรองยังอยู่");

    // 3. กู้คืนรายผู้ป่วย
    const dry = await restorePacs({ patientId: PID }, { dryRun: true });
    assert.equal(dry.restored, 1);
    const rs = await restorePacs({ patientId: PID });
    assert.equal(rs.failed, 0, rs.errors.join("; "));
    assert.equal(rs.restored, 1);
    const back = await src.retrieve((await src.find(sop))!);
    assert.equal(Buffer.compare(back.subarray(-4096), Buffer.from(dict.write()).subarray(-4096)), 0, "pixel data ที่กู้คืนต้องตรงกับต้นฉบับ");
    const again = await restorePacs({ patientId: PID });
    assert.equal(again.skipped, 1);
    const r3 = await runPacsBackup();
    assert.equal(r3.restoredSeen, 1);
    assert.equal(r3.added, 0);
    ok("กู้คืนเข้า PACS ได้ภาพเดิม · กู้ซ้ำข้ามภาพที่มีแล้ว · สารบัญล้าง deletedAt");

    // 4. ตรวจความถูกต้อง
    const v = await verifyPacs({ cloudSample: s3Configured() ? 3 : 0 });
    assert.deepEqual(v.problems, []);
    ok(`verify: ถอดรหัส ${v.localChecked} ไฟล์ · Cloud ${v.remoteChecked} · โหลดมาตรวจ ${v.remoteDownloaded}`);

    // 5. ไฟล์ถูกแก้ 1 ไบต์
    const f = local(sop);
    const saved = fs.readFileSync(f);
    const t = Buffer.from(saved);
    t[t.length - 100] ^= 1;
    fs.writeFileSync(f, t);
    await assert.rejects(readObject(f, key), /เสียหรือถูกแก้ไข/);
    const v2 = await verifyPacs();
    assert.equal(v2.problems.length, 1);
    fs.writeFileSync(f, saved);
    await assert.rejects(readObject(f, Buffer.alloc(32, 7)), /กุญแจไม่ตรง/);
    ok("ไฟล์ถูกแก้ 1 ไบต์ / กุญแจผิด → ตรวจพบ");

    // 6. สร้างสารบัญใหม่จากไฟล์ (เครื่องใหม่)
    const cols = "sop_uid, study_uid, series_uid, patient_id, study_date, size, sha256, stored_size";
    const snap = (await db.query(`select ${cols} from pacs_backup.instances order by sop_uid`)).rows;
    await db.query("delete from pacs_backup.instances");
    const rb = await rebuildCatalog({ from: s3Configured() ? "cloud" : "local" });
    assert.equal(rb.failed, 0);
    if (s3Configured()) await rebuildCatalog({ from: "local" });
    const rebuilt = (await db.query(`select ${cols} from pacs_backup.instances order by sop_uid`)).rows;
    assert.deepEqual(rebuilt, snap);
    const flags = (await db.query("select count(*) filter (where not local) as a, count(*) filter (where not offsite) as b from pacs_backup.instances")).rows[0];
    assert.equal(Number(flags.a), 0);
    if (s3Configured()) assert.equal(Number(flags.b), 0);
    ok(`สร้างสารบัญใหม่จาก${s3Configured() ? " Cloud (อ่านแค่หัวไฟล์) + ในเครื่อง" : "ไฟล์ในเครื่อง"} ได้ ${rebuilt.length} แถว ตรงกับของเดิมทุกค่า`);
  } finally {
    if (study) {
      await pacsDelete(study).catch(() => undefined);
      const rows = (await db.query<{ sop: string }>("delete from pacs_backup.instances where patient_id = $1 returning sop_uid as sop", [PID])).rows;
      for (const r of rows) {
        fs.rmSync(local(r.sop), { force: true });
        if (s3Configured()) await deleteObject(`pacs/${objectName(r.sop)}`).catch(() => undefined);
      }
    }
    await closeStore();
  }
}

main().then(
  () => console.log("✓ ผ่านทั้งหมด"),
  (e) => {
    console.error(`✗ ${(e as Error).stack}`);
    process.exitCode = 1;
  },
);

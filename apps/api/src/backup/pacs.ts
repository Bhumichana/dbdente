/**
 * สำรองภาพใน PACS (dcm4chee) แบบเพิ่มทีละภาพ
 *
 * ทุก PACS_BACKUP_INTERVAL_MIN นาที (ค่าเริ่มต้น 60):
 * 1. QIDO รายการ study ทั้งหมดพร้อมจำนวนภาพ → เทียบกับสารบัญ (ตาราง pacs_backup.instances)
 *    study ที่จำนวนภาพไม่ตรง → QIDO รายการภาพใน study นั้น → ดาวน์โหลดเฉพาะภาพที่ยังไม่มี (WADO ไฟล์ต้นฉบับ)
 *    ทุก 24 ชม. ไล่ตรวจทุก study (จับกรณีลบ 1 ภาพแล้วเพิ่ม 1 ภาพ จำนวนเท่าเดิม)
 * 2. แต่ละภาพ → ไฟล์ .dpk ในเครื่อง (PACS_BACKUP_DIR) + Cloud (pacs/objects/...) — เขียนครั้งเดียว ไม่เขียนทับ ไม่ลบ
 * 3. ภาพที่หายไปจาก PACS → บันทึก deletedAt ไว้ แต่ไฟล์สำรองเก็บถาวร (เวชระเบียน / กันลบผิด / แรนซัมแวร์)
 * อ่าน PACS อย่างเดียว · การกู้คืน (STOW กลับ) ต้องตั้ง DCM4CHEE_READ_ONLY=false เฉพาะตอนสั่งกู้คืน
 *
 * รูปแบบไฟล์ .dpk (1 ไฟล์ = 1 DICOM instance)
 *   [8] "DBDPAC1\0" · [8] key id · [4] ความยาว meta (uint32 BE) · [12] IV ของ meta · [n] AES-GCM(meta JSON) · [16] tag
 *   [12] IV ของเนื้อไฟล์ · [..] AES-GCM(gzip(DICOM Part 10)) · [16] tag
 *   meta (patientId / UID / sha256) อ่านได้จาก 4 KB แรก → สร้างสารบัญใหม่จาก Cloud ได้โดยไม่ต้องโหลดไฟล์ทั้งก้อน
 *   ชื่อไฟล์ = sha256(SOP Instance UID) → ไม่มีข้อมูลคนไข้ในชื่อไฟล์
 */
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable, Transform, Writable } from "node:stream";
import { pipeline } from "node:stream/promises";
import zlib from "node:zlib";
import { config } from "../config.js";
import { Dcm4cheeSource } from "../imaging/dcm4cheeSource.js";
import { parseMeta } from "../imaging/dicom.js";
import { getPool } from "../store.js";
import { keyId } from "./archive.js";
import { alert, loadKey } from "./index.js";
import { getFile, getRange, listObjects, putFile, s3Configured } from "./s3.js";

const MAGIC = Buffer.from("DBDPAC1\0", "latin1");
const HEAD_MAX = 4096;
const TAG = 16;
const DOWNLOAD_TIMEOUT = 10 * 60_000;
const FULL_EVERY = 24 * 3600_000;

const dir = () => config.backup.pacs.dir;
const STATUS = () => path.join(dir(), "status.json");

export interface ObjectMeta {
  v: 1;
  sop: string;
  study: string;
  series: string;
  patientId: string;
  studyDate: string;
  size: number;
  sha256: string;
  createdAt: string;
}

export interface PacsStatus {
  lastAttemptAt?: string;
  lastSuccessAt?: string;
  lastFullAt?: string;
  lastError?: string;
  lastAdded?: number;
  lastFailed?: number;
  durationMs?: number;
  nextRunAt?: string;
  /** จำนวน study / ภาพใน PACS ตอนตรวจล่าสุด */
  pacsStudies?: number;
  pacsInstances?: number;
  offsiteError?: string;
}

export const pacsBackupActive = () => config.backup.enabled && config.backup.pacs.enabled && config.imageSource === "dcm4chee" && Boolean(config.dcm4chee.rsUrl);

// ---------- ชื่อ / ที่อยู่ไฟล์ ----------

export const objectName = (sop: string) => {
  const h = crypto.createHash("sha256").update(sop).digest("hex");
  return `objects/${h.slice(0, 2)}/${h}.dpk`;
};
const localPath = (name: string) => path.join(dir(), ...name.split("/"));
const remoteName = (name: string) => `pacs/${name}`;

// ---------- เข้ารหัส / ถอดรหัสไฟล์ภาพ ----------

async function writeObject(plainFile: string, meta: ObjectMeta, key: Buffer, dest: string) {
  const metaIv = crypto.randomBytes(12);
  const mc = crypto.createCipheriv("aes-256-gcm", key, metaIv);
  const encMeta = Buffer.concat([mc.update(JSON.stringify(meta), "utf8"), mc.final()]);
  const len = Buffer.alloc(4);
  len.writeUInt32BE(encMeta.length);
  const bodyIv = crypto.randomBytes(12);
  const head = Buffer.concat([MAGIC, keyId(key), len, metaIv, encMeta, mc.getAuthTag(), bodyIv]);
  if (head.length > HEAD_MAX) throw new Error(`ข้อมูลกำกับภาพยาวเกิน (${meta.sop})`);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, bodyIv);
  await fs.promises.mkdir(path.dirname(dest), { recursive: true });
  const part = `${dest}.${crypto.randomBytes(4).toString("hex")}.part`;
  const out = fs.createWriteStream(part);
  out.write(head);
  await pipeline(fs.createReadStream(plainFile), zlib.createGzip({ level: 6 }), cipher, out, { end: false });
  await new Promise<void>((resolve, reject) => out.end(cipher.getAuthTag(), () => resolve()).on("error", reject));
  // ไม่เขียนทับไฟล์ที่มีอยู่แล้ว (อีกโปรเซสสำรองภาพเดียวกันไปก่อน) — ไฟล์สำรองเขียนครั้งเดียว
  if (fs.existsSync(dest)) await fs.promises.rm(part, { force: true });
  else await fs.promises.rename(part, dest);
}

/** อ่าน meta จากหัวไฟล์ (≥ 4 KB แรก หรือทั้งไฟล์ถ้าเล็กกว่า) → meta + ตำแหน่งเริ่มเนื้อไฟล์ */
export function readObjectHead(head: Buffer, key: Buffer) {
  if (head.length < MAGIC.length + 8 + 4 || !head.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error("ไม่ใช่ไฟล์สำรองภาพ DBDenté");
  if (!head.subarray(8, 16).equals(keyId(key))) throw new Error("กุญแจไม่ตรงกับไฟล์สำรองภาพนี้ (BACKUP_KEY ผิด)");
  const n = head.readUInt32BE(16);
  const ivAt = 20;
  const metaAt = ivAt + 12;
  const bodyIvAt = metaAt + n + TAG;
  if (head.length < bodyIvAt + 12) throw new Error("หัวไฟล์สำรองภาพไม่ครบ");
  const d = crypto.createDecipheriv("aes-256-gcm", key, head.subarray(ivAt, metaAt));
  d.setAuthTag(head.subarray(metaAt + n, bodyIvAt));
  let meta: ObjectMeta;
  try {
    meta = JSON.parse(Buffer.concat([d.update(head.subarray(metaAt, metaAt + n)), d.final()]).toString("utf8"));
  } catch {
    throw new Error("หัวไฟล์สำรองภาพเสียหรือถูกแก้ไข");
  }
  return { meta, bodyIv: head.subarray(bodyIvAt, bodyIvAt + 12), bodyAt: bodyIvAt + 12 };
}

/** ถอดรหัสไฟล์ภาพทั้งไฟล์ → DICOM ต้นฉบับ (ตรวจ auth tag + sha256 ครบ) */
export async function readObject(file: string, key: Buffer): Promise<{ meta: ObjectMeta; body: Buffer }> {
  const size = (await fs.promises.stat(file)).size;
  const fh = await fs.promises.open(file, "r");
  const head = Buffer.alloc(Math.min(HEAD_MAX, size));
  const tag = Buffer.alloc(TAG);
  try {
    await fh.read(head, 0, head.length, 0);
    await fh.read(tag, 0, TAG, size - TAG);
  } finally {
    await fh.close();
  }
  const { meta, bodyIv, bodyAt } = readObjectHead(head, key);
  if (size < bodyAt + TAG) throw new Error("ไฟล์สำรองภาพไม่ครบ");
  const d = crypto.createDecipheriv("aes-256-gcm", key, bodyIv);
  d.setAuthTag(tag);
  const chunks: Buffer[] = [];
  try {
    await pipeline(
      fs.createReadStream(file, { start: bodyAt, end: size - TAG - 1 }),
      d,
      zlib.createGunzip(),
      new Writable({
        write(c, _e, cb) {
          chunks.push(c);
          cb();
        },
      }),
    );
  } catch {
    throw new Error("ไฟล์สำรองภาพเสียหรือถูกแก้ไข — ตรวจความสมบูรณ์ไม่ผ่าน");
  }
  const body = Buffer.concat(chunks);
  if (body.length !== meta.size || crypto.createHash("sha256").update(body).digest("hex") !== meta.sha256) throw new Error("เนื้อไฟล์ภาพไม่ตรงกับ sha256 ที่บันทึกไว้");
  return { meta, body };
}

// ---------- สถานะ ----------

export function readPacsStatus(): PacsStatus {
  try {
    return JSON.parse(fs.readFileSync(STATUS(), "utf8"));
  } catch {
    return {};
  }
}
function writePacsStatus(patch: Partial<PacsStatus>) {
  const next = { ...readPacsStatus(), ...patch };
  fs.mkdirSync(dir(), { recursive: true });
  fs.writeFileSync(STATUS(), JSON.stringify(next, null, 2));
  return next;
}

/** ยอดรวมจากสารบัญ */
export async function catalogTotals() {
  const r = await getPool().query<{ n: string; bytes: string; stored: string; deleted: string; pending: string; notlocal: string }>(
    `select count(*) filter (where deleted_at is null) as n, coalesce(sum(size), 0) as bytes, coalesce(sum(stored_size), 0) as stored,
            count(*) filter (where deleted_at is not null) as deleted, count(*) filter (where not offsite) as pending, count(*) filter (where not local) as notlocal
       from pacs_backup.instances`,
  );
  const x = r.rows[0];
  return { instances: Number(x.n), bytes: Number(x.bytes), storedBytes: Number(x.stored), deleted: Number(x.deleted), pendingOffsite: Number(x.pending), notLocal: Number(x.notlocal) };
}

// ---------- อ่านจาก PACS ----------

type DicomJson = Record<string, { vr: string; Value?: unknown[] }>;
/** error ของ fetch ("fetch failed" / timeout) → ข้อความที่คนอ่านเข้าใจ */
const netError = (e: unknown, what: string) =>
  e instanceof TypeError || (e as Error).name === "TimeoutError" || (e as Error).name === "AbortError" ? new Error(`เชื่อมต่อ${what}ไม่ได้ (ปิดอยู่ / เน็ตหลุด / ตอบช้าเกินกำหนด)`) : (e as Error);
async function netFetch(url: string, init: RequestInit) {
  try {
    return await fetch(url, init);
  } catch (e) {
    throw netError(e, " PACS ");
  }
}
const val = (o: DicomJson, tag: string) => String(o[tag]?.Value?.[0] ?? "");

class PacsReader {
  readonly src = new Dcm4cheeSource();

  private async json(url: string): Promise<DicomJson[]> {
    const res = await netFetch(url, { headers: { Accept: "application/dicom+json", ...(await this.src.authHeaders()) }, signal: AbortSignal.timeout(60_000) });
    if (res.status === 204) return [];
    if (!res.ok) throw new Error(`PACS ตอบ ${res.status} (${url.replace(/\?.*/, "")})`);
    return (await res.json()) as DicomJson[];
  }

  /** ทุก study + จำนวนภาพ (แบ่งหน้า) */
  async studies() {
    const out: { uid: string; count: number }[] = [];
    const limit = 500;
    for (let offset = 0; ; offset += limit) {
      const page = await this.json(`${config.dcm4chee.rsUrl}/studies?includefield=00201208&orderby=StudyInstanceUID&limit=${limit}&offset=${offset}`);
      for (const o of page) out.push({ uid: val(o, "0020000D"), count: Number(val(o, "00201208")) || 0 });
      if (page.length < limit) return out;
    }
  }

  async instances(study: string) {
    const out: { sop: string; series: string; patientId: string; studyDate: string }[] = [];
    const limit = 1000;
    for (let offset = 0; ; offset += limit) {
      const page = await this.json(`${config.dcm4chee.rsUrl}/studies/${encodeURIComponent(study)}/instances?includefield=0020000E,00100020,00080020&limit=${limit}&offset=${offset}`);
      for (const o of page) out.push({ sop: val(o, "00080018"), series: val(o, "0020000E"), patientId: val(o, "00100020"), studyDate: val(o, "00080020") });
      if (page.length < limit) return out;
    }
  }

  /** ดาวน์โหลดไฟล์ต้นฉบับ (ไม่แปลง transfer syntax) ลงไฟล์ชั่วคราว พร้อม sha256 */
  async download(study: string, series: string, sop: string, dest: string) {
    const qs = new URLSearchParams({ requestType: "WADO", studyUID: study, seriesUID: series, objectUID: sop, contentType: "application/dicom", transferSyntax: "*" });
    const res = await netFetch(`${config.dcm4chee.wadoUrl}?${qs}`, { headers: { Accept: "application/dicom", ...(await this.src.authHeaders()) }, signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT) });
    if (!res.ok || !res.body) throw new Error(`ดาวน์โหลดภาพไม่ได้ (PACS ตอบ ${res.status})`);
    const hash = crypto.createHash("sha256");
    let size = 0;
    await pipeline(
      Readable.fromWeb(res.body as never),
      new Transform({
        transform(c: Buffer, _e, cb) {
          hash.update(c);
          size += c.length;
          cb(null, c);
        },
      }),
      fs.createWriteStream(dest),
    );
    return { size, sha256: hash.digest("hex") };
  }
}

/** ตรวจว่าไฟล์ที่ได้คือภาพที่ขอจริง (อ่านแค่ส่วนหัว DICOM) */
async function checkSop(file: string, sop: string) {
  const fh = await fs.promises.open(file, "r");
  let got: string;
  try {
    const size = (await fh.stat()).size;
    const buf = Buffer.alloc(Math.min(size, 2 * 1024 * 1024));
    await fh.read(buf, 0, buf.length, 0);
    try {
      got = parseMeta(buf).sopInstanceUid;
    } catch {
      got = parseMeta(await fs.promises.readFile(file)).sopInstanceUid; // ส่วนหัวยาวผิดปกติ — อ่านทั้งไฟล์
    }
  } finally {
    await fh.close();
  }
  if (got !== sop) throw new Error(`PACS ส่งภาพไม่ตรงกับที่ขอ (${got} ≠ ${sop})`);
}

async function pool<T>(items: T[], n: number, fn: (x: T) => Promise<void>) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) await fn(items[i++]);
  }));
}

// ---------- สำรอง ----------

export interface PacsRunResult {
  studies: number;
  instances: number;
  checkedStudies: number;
  added: number;
  failed: number;
  markedDeleted: number;
  restoredSeen: number;
  uploaded: number;
  full: boolean;
  durationMs: number;
}

let running: Promise<PacsRunResult> | undefined;
export const pacsBackupRunning = () => Boolean(running);

/** สำรองภาพใหม่ทันที (ถ้ากำลังทำอยู่ จะรอรอบเดิม) · full = ไล่ตรวจทุก study */
export function runPacsBackup(opts: { full?: boolean; log?: (s: string) => void } = {}): Promise<PacsRunResult> {
  return (running ??= doRun(opts).finally(() => (running = undefined)));
}

async function doRun({ full: forceFull = false, log = () => undefined }: { full?: boolean; log?: (s: string) => void }): Promise<PacsRunResult> {
  if (config.imageSource !== "dcm4chee" || !config.dcm4chee.rsUrl) throw new Error("ระบบนี้ไม่ได้ใช้ PACS (IMAGE_SOURCE ไม่ใช่ dcm4chee)");
  const started = Date.now();
  writePacsStatus({ lastAttemptAt: new Date(started).toISOString() });
  const db = getPool();
  const pacs = new PacsReader();
  const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "dbdente-pacs-"));
  const r: PacsRunResult = { studies: 0, instances: 0, checkedStudies: 0, added: 0, failed: 0, markedDeleted: 0, restoredSeen: 0, uploaded: 0, full: false, durationMs: 0 };
  const errors: string[] = [];
  let s3Failures = 0;
  let offsiteError: string | undefined;

  const upload = async (name: string, sop: string) => {
    if (!s3Configured() || s3Failures >= 3) return false; // Cloud ล้ม 3 ครั้งติด → พักไว้รอบหน้า ไม่ให้ทั้งรอบช้า
    try {
      await putFile(localPath(name), remoteName(name));
      await db.query("update pacs_backup.instances set offsite = true where sop_uid = $1", [sop]);
      s3Failures = 0;
      r.uploaded++;
      return true;
    } catch (e) {
      s3Failures++;
      offsiteError = netError(e, " Cloud Storage ").message;
      return false;
    }
  };

  try {
    const { key } = loadKey();
    const studies = await pacs.studies();
    r.studies = studies.length;
    r.instances = studies.reduce((n, s) => n + s.count, 0);
    const active = new Map(
      (await db.query<{ study: string; n: string }>("select study_uid as study, count(*) as n from pacs_backup.instances where deleted_at is null group by study_uid")).rows.map((x) => [x.study, Number(x.n)]),
    );
    // PACS ว่างเปล่าแต่เคยสำรองไว้ = น่าจะตั้งค่าผิด/ต่อผิดเครื่อง → ไม่ไปบันทึกว่าภาพถูกลบทั้งหมด
    if (!studies.length && active.size) throw new Error(`PACS ไม่มีภาพเลย แต่สำรองไว้แล้ว ${active.size} study — ตรวจการตั้งค่า DCM4CHEE_RS_URL`);
    const last = readPacsStatus().lastFullAt;
    r.full = forceFull || !last || Date.now() - Date.parse(last) > FULL_EVERY;
    const todo = r.full ? studies : studies.filter((s) => active.get(s.uid) !== s.count);
    log(`PACS: ${studies.length} study ${r.instances} ภาพ · ตรวจ ${todo.length} study${r.full ? " (ตรวจทั้งหมด)" : ""}`);

    for (const study of todo) {
      const list = await pacs.instances(study.uid);
      r.checkedStudies++;
      const known = new Map(
        (await db.query<{ sop: string; deleted: string | null }>("select sop_uid as sop, deleted_at as deleted from pacs_backup.instances where study_uid = $1", [study.uid])).rows.map((x) => [x.sop, x.deleted]),
      );
      const inPacs = new Set(list.map((i) => i.sop));
      const reappeared = list.filter((i) => known.has(i.sop) && known.get(i.sop) !== null).map((i) => i.sop);
      if (reappeared.length) r.restoredSeen += (await db.query("update pacs_backup.instances set deleted_at = null where sop_uid = any($1)", [reappeared])).rowCount ?? 0;
      const gone = [...known].filter(([sop, del]) => del === null && !inPacs.has(sop)).map(([sop]) => sop);
      if (gone.length) r.markedDeleted += (await db.query("update pacs_backup.instances set deleted_at = now() where sop_uid = any($1)", [gone])).rowCount ?? 0;
      // ภาพที่ยังไม่เคยสำรอง (SOP เดียวกันแต่ย้าย study → อัปเดตสารบัญ ไฟล์เดิมยังใช้กู้คืนได้)
      const fresh = list.filter((i) => i.sop && !known.has(i.sop));
      await pool(fresh, config.backup.pacs.concurrency, async (i) => {
        const tmp = path.join(tmpDir, crypto.randomBytes(8).toString("hex"));
        try {
          const moved = await db.query("update pacs_backup.instances set study_uid = $2, series_uid = $3, deleted_at = null where sop_uid = $1", [i.sop, study.uid, i.series]);
          if (moved.rowCount) return;
          const { size, sha256 } = await pacs.download(study.uid, i.series, i.sop, tmp);
          await checkSop(tmp, i.sop);
          const name = objectName(i.sop);
          const meta: ObjectMeta = { v: 1, sop: i.sop, study: study.uid, series: i.series, patientId: i.patientId, studyDate: i.studyDate, size, sha256, createdAt: new Date().toISOString() };
          await writeObject(tmp, meta, key, localPath(name));
          const stored = (await fs.promises.stat(localPath(name))).size;
          await db.query(
            `insert into pacs_backup.instances (sop_uid, study_uid, series_uid, patient_id, study_date, size, sha256, stored_size, local, offsite)
             values ($1, $2, $3, $4, $5, $6, $7, $8, true, false) on conflict (sop_uid) do nothing`,
            [i.sop, study.uid, i.series, i.patientId, i.studyDate, size, sha256, stored],
          );
          r.added++;
          await upload(name, i.sop);
        } catch (e) {
          r.failed++;
          if (errors.length < 5) errors.push((e as Error).message);
        } finally {
          await fs.promises.rm(tmp, { force: true });
        }
      });
    }

    // study ที่หายไปจาก PACS ทั้ง study
    const present = new Set(studies.map((s) => s.uid));
    const goneStudies = [...active.keys()].filter((s) => !present.has(s));
    if (goneStudies.length) r.markedDeleted += (await db.query("update pacs_backup.instances set deleted_at = now() where deleted_at is null and study_uid = any($1)", [goneStudies])).rowCount ?? 0;

    // ภาพที่ยังไม่ขึ้น Cloud (รอบก่อนเน็ตหลุด / เพิ่งตั้งค่า Cloud)
    if (s3Configured()) {
      const pending = await db.query<{ sop: string }>("select sop_uid as sop from pacs_backup.instances where local and not offsite order by added_at limit 5000");
      await pool(pending.rows, config.backup.pacs.concurrency, async ({ sop }) => {
        await upload(objectName(sop), sop);
      });
    }

    r.durationMs = Date.now() - started;
    const lastError = r.failed ? `สำรองไม่สำเร็จ ${r.failed} ภาพ: ${errors.join(" · ")}` : undefined;
    writePacsStatus({
      lastSuccessAt: new Date().toISOString(),
      ...(r.full ? { lastFullAt: new Date(started).toISOString() } : {}),
      lastError,
      lastAdded: r.added,
      lastFailed: r.failed,
      durationMs: r.durationMs,
      pacsStudies: r.studies,
      pacsInstances: r.instances,
      offsiteError: s3Configured() ? offsiteError : undefined,
    });
    if (lastError) void alert(lastError, "pacs", "สำรองภาพ X-ray มีปัญหา");
    if (offsiteError) void alert(`อัปโหลดภาพสำรองขึ้น Cloud ไม่สำเร็จ: ${offsiteError}\nภาพยังอยู่ในเครื่อง จะลองใหม่รอบถัดไป`, "pacs-offsite", "สำรองภาพ X-ray ขึ้น Cloud ไม่สำเร็จ");
    return r;
  } catch (e) {
    const msg = (e as Error).message;
    writePacsStatus({ lastError: msg, durationMs: Date.now() - started });
    void alert(`สำรองภาพ X-ray ไม่สำเร็จ: ${msg}`, "pacs", "สำรองภาพ X-ray มีปัญหา");
    throw e;
  } finally {
    await fs.promises.rm(tmpDir, { recursive: true, force: true });
  }
}

// ---------- ตรวจสอบ ----------

export interface PacsVerifyResult {
  catalog: number;
  localChecked: number;
  remoteChecked: number;
  remoteDownloaded: number;
  orphans: number;
  problems: { sop?: string; name: string; issue: string }[];
}

/**
 * ตรวจไฟล์สำรองภาพเทียบกับสารบัญ
 * - ในเครื่อง: ถอดรหัสทุกไฟล์ ตรวจ sha256 (quick = ดูแค่ว่ามีไฟล์ + ขนาดตรง)
 * - Cloud: ทุกภาพต้องมีไฟล์ขนาดตรง + สุ่มดาวน์โหลดมาถอดรหัสจริง cloudSample ไฟล์
 */
export async function verifyPacs({ quick = false, cloudSample = 0, log = () => undefined }: { quick?: boolean; cloudSample?: number; log?: (s: string) => void } = {}): Promise<PacsVerifyResult> {
  const { key } = loadKey();
  const rows = (await getPool().query<{ sop: string; sha: string; stored: string; local: boolean; offsite: boolean }>(
    "select sop_uid as sop, sha256 as sha, stored_size as stored, local, offsite from pacs_backup.instances order by sop_uid",
  )).rows;
  const out: PacsVerifyResult = { catalog: rows.length, localChecked: 0, remoteChecked: 0, remoteDownloaded: 0, orphans: 0, problems: [] };
  const bad = (sop: string | undefined, name: string, issue: string) => out.problems.push({ sop, name, issue });
  const names = new Set<string>();
  for (const row of rows) {
    const name = objectName(row.sop);
    names.add(name);
    if (!row.local) continue;
    const file = localPath(name);
    try {
      const st = await fs.promises.stat(file);
      if (st.size !== Number(row.stored)) throw new Error(`ขนาดไฟล์ไม่ตรง (${st.size} ≠ ${row.stored})`);
      if (!quick) {
        const { meta } = await readObject(file, key);
        if (meta.sop !== row.sop || meta.sha256 !== row.sha) throw new Error("เนื้อหาไม่ตรงกับสารบัญ");
      }
    } catch (e) {
      bad(row.sop, name, (e as NodeJS.ErrnoException).code === "ENOENT" ? "ไม่มีไฟล์ในเครื่อง" : (e as Error).message);
    }
    if (++out.localChecked % 500 === 0) log(`ตรวจในเครื่อง ${out.localChecked}/${rows.length}`);
  }
  // ไฟล์ในโฟลเดอร์ที่ไม่อยู่ในสารบัญ (ไม่ผิด แค่แจ้ง — เช่น หลังลบสารบัญ ให้ใช้ rebuild-catalog)
  const objDir = path.join(dir(), "objects");
  if (fs.existsSync(objDir)) for (const sub of await fs.promises.readdir(objDir)) for (const f of await fs.promises.readdir(path.join(objDir, sub))) if (f.endsWith(".dpk") && !names.has(`objects/${sub}/${f}`)) out.orphans++;

  if (s3Configured()) {
    const remote = new Map((await listObjects("pacs/objects/")).map((o) => [o.key.slice(config.backup.s3.prefix.length + "pacs/".length), o.size]));
    const offsite = rows.filter((x) => x.offsite);
    for (const row of offsite) {
      const name = objectName(row.sop);
      const size = remote.get(name);
      if (size === undefined) bad(row.sop, name, "ไม่มีไฟล์บน Cloud");
      else if (size !== Number(row.stored)) bad(row.sop, name, `ขนาดไฟล์บน Cloud ไม่ตรง (${size} ≠ ${row.stored})`);
      out.remoteChecked++;
    }
    const sample = [...offsite].sort(() => Math.random() - 0.5).slice(0, cloudSample);
    for (const row of sample) {
      const name = objectName(row.sop);
      const tmp = path.join(os.tmpdir(), `dbdente-verify-${crypto.randomBytes(6).toString("hex")}.dpk`);
      try {
        await getFile(remoteName(name), tmp);
        const { meta } = await readObject(tmp, key);
        if (meta.sop !== row.sop || meta.sha256 !== row.sha) throw new Error("เนื้อหาไม่ตรงกับสารบัญ");
        out.remoteDownloaded++;
      } catch (e) {
        bad(row.sop, name, `Cloud: ${(e as Error).message}`);
      } finally {
        await fs.promises.rm(tmp, { force: true });
      }
    }
  }
  return out;
}

// ---------- กู้คืน ----------

export interface RestoreFilter {
  all?: boolean;
  patientId?: string;
  studyUid?: string;
  /** --all ปกติข้ามภาพที่ถูกลบจาก PACS ไปแล้ว · เลือกคนไข้/study = รวมภาพที่ถูกลบเสมอ (เป็นเหตุผลหลักที่กู้) */
  includeDeleted?: boolean;
}

/** หาไฟล์ภาพ: ในเครื่องก่อน ไม่มีค่อยโหลดจาก Cloud (คืน path + ฟังก์ชันลบไฟล์ชั่วคราว) */
async function fetchObject(name: string): Promise<{ file: string; cleanup: () => Promise<void> }> {
  const local = localPath(name);
  if (fs.existsSync(local)) return { file: local, cleanup: async () => undefined };
  if (!s3Configured()) throw new Error("ไม่มีไฟล์ในเครื่อง และไม่ได้ตั้ง Cloud");
  const tmp = path.join(os.tmpdir(), `dbdente-restore-${crypto.randomBytes(6).toString("hex")}.dpk`);
  await getFile(remoteName(name), tmp);
  return { file: tmp, cleanup: () => fs.promises.rm(tmp, { force: true }) };
}

/**
 * ส่งภาพจากไฟล์สำรองกลับเข้า PACS (STOW) — ภาพที่ PACS มีอยู่แล้วข้าม
 * ต้องตั้ง DCM4CHEE_READ_ONLY=false เฉพาะตอนรันคำสั่งนี้ · ชี้ DCM4CHEE_RS_URL ไป PACS เครื่องใหม่ได้ (กู้ทั้งระบบ)
 */
export async function restorePacs(f: RestoreFilter, { dryRun = false, log = () => undefined }: { dryRun?: boolean; log?: (s: string) => void } = {}) {
  if (config.imageSource !== "dcm4chee" || !config.dcm4chee.rsUrl) throw new Error("ระบบนี้ไม่ได้ใช้ PACS (IMAGE_SOURCE ไม่ใช่ dcm4chee)");
  const pacs = new PacsReader();
  if (pacs.src.readOnly && !dryRun) throw new Error("PACS ตั้งเป็นอ่านอย่างเดียว — รันคำสั่งกู้คืนด้วย DCM4CHEE_READ_ONLY=false (เฉพาะคำสั่งนี้ ไม่ต้องแก้ .env)");
  const where: string[] = [];
  const args: string[] = [];
  if (f.patientId) where.push(`patient_id = $${args.push(f.patientId)}`);
  if (f.studyUid) where.push(`study_uid = $${args.push(f.studyUid)}`);
  if (!f.all && !where.length) throw new Error("ระบุ --all, --patient หรือ --study");
  if (f.all && !f.includeDeleted) where.push("deleted_at is null");
  const rows = (await getPool().query<{ sop: string; study: string; series: string; sha: string }>(
    `select sop_uid as sop, study_uid as study, series_uid as series, sha256 as sha from pacs_backup.instances ${where.length ? `where ${where.join(" and ")}` : ""} order by study_uid, series_uid, sop_uid`,
    args,
  )).rows;
  const totals = rows.length ? null : await catalogTotals();
  if (totals && totals.instances + totals.deleted === 0) throw new Error("สารบัญว่าง — ถ้าเป็นเครื่องใหม่ ให้รัน rebuild-catalog ก่อน");
  const { key } = loadKey();
  const res = { total: rows.length, restored: 0, skipped: 0, failed: 0, errors: [] as string[] };
  for (const row of rows) {
    try {
      const has = await pacs.src.find(row.sop);
      if (has) {
        res.skipped++;
        continue;
      }
      if (dryRun) {
        res.restored++;
        continue;
      }
      const { file, cleanup } = await fetchObject(objectName(row.sop));
      try {
        const { meta, body } = await readObject(file, key);
        if (meta.sop !== row.sop || meta.sha256 !== row.sha) throw new Error("ไฟล์สำรองไม่ตรงกับสารบัญ");
        await pacs.src.store(body);
        res.restored++;
      } finally {
        await cleanup();
      }
    } catch (e) {
      res.failed++;
      if (res.errors.length < 10) res.errors.push(`${row.sop}: ${(e as Error).message}`);
    }
    const done = res.restored + res.skipped + res.failed;
    if (done % 50 === 0) log(`${done}/${rows.length}`);
  }
  return res;
}

// ---------- สร้างสารบัญใหม่จากไฟล์สำรอง (เครื่องใหม่ / ฐานข้อมูลหาย) ----------

export async function rebuildCatalog({ from, log = () => undefined }: { from: "local" | "cloud"; log?: (s: string) => void }) {
  const { key } = loadKey();
  const db = getPool();
  const items: { name: string; size: number }[] = [];
  if (from === "local") {
    const objDir = path.join(dir(), "objects");
    if (fs.existsSync(objDir))
      for (const sub of await fs.promises.readdir(objDir))
        for (const f of await fs.promises.readdir(path.join(objDir, sub)))
          if (f.endsWith(".dpk")) items.push({ name: `objects/${sub}/${f}`, size: (await fs.promises.stat(path.join(objDir, sub, f))).size });
  } else {
    if (!s3Configured()) throw new Error("ยังไม่ได้ตั้ง Cloud Storage (BACKUP_S3_*)");
    for (const o of await listObjects("pacs/objects/")) if (o.key.endsWith(".dpk")) items.push({ name: o.key.slice(config.backup.s3.prefix.length + "pacs/".length), size: o.size });
  }
  const res = { found: items.length, added: 0, updated: 0, failed: 0 };
  await pool(items, 4, async (it) => {
    try {
      let head: Buffer;
      if (from === "local") {
        const fh = await fs.promises.open(localPath(it.name), "r");
        head = Buffer.alloc(Math.min(HEAD_MAX, it.size));
        await fh.read(head, 0, head.length, 0).finally(() => fh.close());
      } else head = await getRange(remoteName(it.name), 0, HEAD_MAX - 1);
      const { meta } = readObjectHead(head, key);
      if (objectName(meta.sop) !== it.name) throw new Error("ชื่อไฟล์ไม่ตรงกับเนื้อหา");
      const q = await db.query<{ inserted: boolean }>(
        `insert into pacs_backup.instances (sop_uid, study_uid, series_uid, patient_id, study_date, size, sha256, stored_size, local, offsite, added_at)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
         on conflict (sop_uid) do update set local = pacs_backup.instances.local or excluded.local, offsite = pacs_backup.instances.offsite or excluded.offsite
         returning (xmax = 0) as inserted`,
        [meta.sop, meta.study, meta.series, meta.patientId, meta.studyDate, meta.size, meta.sha256, it.size, from === "local", from === "cloud", meta.createdAt],
      );
      if (q.rows[0]?.inserted) res.added++;
      else res.updated++;
    } catch (e) {
      res.failed++;
      log(`✗ ${it.name}: ${(e as Error).message}`);
    }
  });
  return res;
}

// ---------- ตั้งเวลา ----------

export function startPacsBackupScheduler() {
  if (!pacsBackupActive()) return;
  const every = config.backup.pacs.intervalMin * 60_000;
  const tick = (delay: number) => {
    writePacsStatus({ nextRunAt: new Date(Date.now() + delay).toISOString() });
    setTimeout(() => {
      void runPacsBackup()
        .then((r) => {
          if (r.added || r.failed || r.markedDeleted) console.log(`[pacs-backup] +${r.added} ภาพ${r.failed ? ` · ✗ ${r.failed}` : ""}${r.markedDeleted ? ` · หายจาก PACS ${r.markedDeleted}` : ""} (${r.durationMs} ms)`);
        })
        .catch((e) => console.error(`[pacs-backup] ✗ ${(e as Error).message}`))
        .finally(() => tick(every));
    }, delay).unref();
  };
  tick(90_000); // รอบแรกหลังเปิดระบบ 1.5 นาที (ให้ PACS พร้อมก่อน)
  console.log(`[pacs-backup] สำรองภาพใหม่ทุก ${config.backup.pacs.intervalMin} นาที → ${dir()}${s3Configured() ? " + Cloud" : ""}`);
}

/**
 * รับไฟล์จาก Local Bridge แล้วส่งเข้า PACS (ทำที่เซิร์ฟเวอร์ — แก้กติกาที่นี่ที่เดียว ไม่ต้องอัปเดตโปรแกรมทุกคลินิก)
 *
 * 1. ไฟล์ที่ Bridge ส่งมาเก็บไว้ที่ data/bridge-staging/<clinic>/<fileId> ก่อน (ส่ง PACS ไม่ได้ก็ไม่หาย)
 * 2. จับคู่ผู้ป่วยอัตโนมัติ — เฉพาะกรณีที่มั่นใจ (ผิดคนอันตรายกว่าไม่จับคู่):
 *    PatientID ในไฟล์ = HN / {รหัสคลินิก}-{HN} / PatientID เดิมใน PACS · ไฟล์ภาพ: มี HN ในชื่อไฟล์ เช่น HN000123_PA.jpg
 *    ถ้าวันเกิดในไฟล์ไม่ตรงกับในระบบ → ไม่จับคู่
 *    ไม่เข้าเงื่อนไข → "รอจับคู่" ให้เจ้าหน้าที่เลือกผู้ป่วยในหน้าเว็บ
 * 3. ภาพ JPG/PNG/TIFF → DICOM Secondary Capture · เขียนข้อมูลผู้ป่วยลงไฟล์ → STOW เข้า PACS
 * 4. PACS ล่ม/เน็ตหลุด → ส่งซ้ำอัตโนมัติ (1, 2, 5, 10, 30, 60 นาที แล้วทุกชั่วโมง ไม่เกิน 24 ครั้ง)
 */
import fs from "node:fs";
import path from "node:path";
import { config } from "./config.js";
import { dicomPatientId, type BridgeFile, type Clinic, type Patient } from "./domain.js";
import { detectKind, imageToDicom } from "./imaging/convert.js";
import { assignPatient, parseMeta, renderThumbnail } from "./imaging/dicom.js";
import { PacsUnavailableError, ReadOnlyError, type ImageSource } from "./imaging/index.js";
import { and, eq, inArray, isNull, lt, lte, or } from "drizzle-orm";
import { bridgeFiles as filesTable } from "./db/schema.js";
import { audit, currentClinicId, getDb, save, StoreError, system, withClinic } from "./store.js";
import dicomParser from "dicom-parser";

const BACKOFF_MIN = [1, 2, 5, 10, 30, 60];
const MAX_ATTEMPTS = 24;
const KEEP_SENT_DAYS = 7;

export const stagingDir = (clinicId: string) => path.join(config.dataDir, "bridge-staging", clinicId);
export const stagingPath = (f: Pick<BridgeFile, "clinicId" | "id">) => path.join(stagingDir(f.clinicId), f.id);

let images: ImageSource;
export function initBridgeIngest(src: ImageSource) {
  images = src;
  setInterval(() => void retryDue(), 30_000).unref();
  setInterval(() => void cleanupStaging(), 60 * 60_000).unref();
  void retryDue();
}

// ---------- จับคู่ผู้ป่วย ----------

interface Hints {
  patientId?: string;
  name?: string;
  birthDate?: string; // YYYY-MM-DD
  modality?: string;
}

/** ข้อความตาม Specific Character Set ของไฟล์ (เครื่องในไทยใช้ UTF-8 หรือ TIS-620 บ่อย) */
function decoderFor(charset: string) {
  const cs = charset.toUpperCase();
  try {
    if (cs.includes("ISO_IR 192")) return new TextDecoder("utf-8");
    if (cs.includes("ISO_IR 166") || cs.includes("TIS")) return new TextDecoder("windows-874");
  } catch {
    /* ไม่มี ICU */
  }
  return new TextDecoder("latin1");
}

function dicomHints(buf: Buffer): Hints {
  const ds = dicomParser.parseDicom(new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength), { untilTag: "x7fe00010" });
  const s = (tag: string) => (ds.string(tag) ?? "").trim() || undefined;
  const dec = decoderFor(s("x00080005") ?? "");
  const text = (tag: string) => {
    const el = ds.elements[tag];
    if (!el?.length) return undefined;
    return dec.decode(buf.subarray(el.dataOffset, el.dataOffset + el.length)).replace(/\0/g, "").trim() || undefined;
  };
  const dob = s("x00100030");
  return {
    patientId: s("x00100020"),
    name: text("x00100010")?.replace(/\^+/g, " ").trim(),
    birthDate: dob && /^\d{8}$/.test(dob) ? `${dob.slice(0, 4)}-${dob.slice(4, 6)}-${dob.slice(6, 8)}` : undefined,
    modality: s("x00080060"),
  };
}

const norm = (s: string) => s.trim().toUpperCase();

/** คืนผู้ป่วยเมื่อมั่นใจ 1 คนเท่านั้น */
export function autoMatch(clinic: Clinic, fileName: string, h: Hints): { patient?: Patient; hint: string } {
  const patients = getDb().patients.filter((p) => p.clinicId === clinic.id);
  const hint = [h.name, h.patientId && `ID: ${h.patientId}`].filter(Boolean).join(" ") || "ไม่มีข้อมูลผู้ป่วยในไฟล์";
  const ids = new Set<string>();
  if (h.patientId) ids.add(norm(h.patientId));
  const fromName = fileName.match(/(?:^|[^a-z0-9])(hn\d{3,})(?![0-9])/i)?.[1];
  if (fromName) ids.add(norm(fromName));
  if (!ids.size) return { hint };
  const found = patients.filter((p) => [p.hn, dicomPatientId(clinic, p), p.pacsPatientId].some((x) => x && ids.has(norm(x))));
  if (found.length !== 1) return { hint: found.length > 1 ? `${hint} (ตรงกับผู้ป่วยหลายคน)` : hint };
  const p = found[0];
  if (h.birthDate && h.birthDate !== p.birthDate) return { hint: `${hint} (วันเกิดในไฟล์ไม่ตรงกับ ${p.hn})` };
  return { patient: p, hint };
}

// ---------- ประมวลผลไฟล์ ----------

const inFlight = new Set<string>();

function transient(e: unknown) {
  return e instanceof PacsUnavailableError || e instanceof StoreError || (e instanceof Error && /fetch failed|ECONN|ETIMEDOUT|EAI_AGAIN|STOW-RS failed 5\d\d/.test(e.message));
}

/**
 * ประมวลผล 1 ไฟล์: จับคู่ (ถ้ายังไม่จับคู่) → แปลง → ส่งเข้า PACS
 * byUserId = เจ้าหน้าที่ที่จับคู่/สั่งส่งซ้ำ (ไม่มี = ระบบทำเอง)
 */
export async function processFile(f: BridgeFile, byUserId?: string): Promise<void> {
  if (inFlight.has(f.id)) return;
  inFlight.add(f.id);
  try {
    // ทำในบริบทของคลินิกเจ้าของไฟล์ (คำขอที่เรียกอาจตอบไปแล้ว — ถือข้อมูลคลินิกไว้จนส่งเสร็จ)
    const go = () => {
      const cur = getDb().bridgeFiles.find((x) => x.id === f.id);
      return cur ? run(cur, byUserId) : undefined;
    };
    await (currentClinicId() === f.clinicId ? go() : withClinic(f.clinicId, go));
  } finally {
    inFlight.delete(f.id);
  }
}

async function run(f: BridgeFile, byUserId?: string) {
  const db = getDb();
  const clinic = db.clinics.find((c) => c.id === f.clinicId)!;
  const now = () => new Date().toISOString();
  let raw: Buffer;
  try {
    raw = await fs.promises.readFile(stagingPath(f));
  } catch {
    Object.assign(f, { status: "failed", error: "ไม่พบไฟล์ต้นฉบับบนเซิร์ฟเวอร์ — ให้ส่งไฟล์จากเครื่องอีกครั้ง", updatedAt: now(), nextAttemptAt: undefined });
    return void (await save());
  }

  const kind = detectKind(raw);
  if (kind === "unknown") {
    Object.assign(f, { status: "failed", error: "ไม่ใช่ไฟล์ภาพที่รองรับ (DICOM, JPG, PNG, TIFF)", updatedAt: now() });
    return void (await save());
  }
  f.kind = kind === "dicom" ? "dicom" : "image";

  // 1) จับคู่ผู้ป่วย
  if (!f.patientId) {
    let hints: Hints = {};
    try {
      if (kind === "dicom") hints = dicomHints(raw);
    } catch {
      Object.assign(f, { status: "failed", error: "อ่านไฟล์ DICOM ไม่ได้ (ไฟล์เสียหรือไม่สมบูรณ์)", updatedAt: now() });
      return void (await save());
    }
    if (hints.modality && f.modality === "OT") f.modality = hints.modality.slice(0, 10);
    const m = autoMatch(clinic, f.fileName, hints);
    f.patientHint = m.hint.slice(0, 100);
    if (!m.patient) {
      Object.assign(f, { status: "unmatched", updatedAt: now(), nextAttemptAt: undefined, error: undefined });
      return void (await save());
    }
    f.patientId = m.patient.id;
  }
  const p = db.patients.find((x) => x.id === f.patientId && x.clinicId === f.clinicId);
  if (!p) {
    Object.assign(f, { status: "unmatched", patientId: undefined, updatedAt: now() });
    return void (await save());
  }

  // 2) แปลง + ใส่ข้อมูลผู้ป่วย + ส่งเข้า PACS
  const pid = dicomPatientId(clinic, p);
  try {
    if (images.readOnly) throw new ReadOnlyError();
    const day = f.receivedAt.slice(0, 10);
    const dicom =
      kind === "dicom"
        ? raw
        : imageToDicom(raw, kind, {
            sha256: f.sha256 ?? f.id,
            studyKey: `${f.clinicId}:${p.id}:${day}:${f.bridgeId}`,
            modality: f.modality || "OT",
            description: `Bridge: ${f.fileName}`,
            at: new Date(f.receivedAt),
          });
    const out = assignPatient(dicom, { patientId: pid, name: p.fullName, issuer: clinic.code, birthDate: p.birthDate, sex: p.sex });
    const sop = parseMeta(out).sopInstanceUid;
    const existing = await images.find(sop);
    if (existing && existing.patientId !== pid) throw Object.assign(new Error("ภาพนี้อยู่ใน PACS เป็นของผู้ป่วยรายอื่นแล้ว (SOP Instance UID ซ้ำ)"), { permanent: true });
    const meta = await images.store(out);
    f.attempts += 1;
    Object.assign(f, { status: "sent", sopInstanceUid: meta.sopInstanceUid, error: undefined, nextAttemptAt: undefined, updatedAt: now() });
    await save();
    audit({ userId: byUserId ?? `bridge:${f.bridgeId}`, clinicId: f.clinicId, action: "UPLOAD_IMAGE", patientId: p.id, target: `${meta.sopInstanceUid} (bridge:${f.id})` });
  } catch (e) {
    f.attempts += 1;
    const msg = e instanceof Error ? e.message : String(e);
    if (transient(e) && f.attempts < MAX_ATTEMPTS) {
      const wait = BACKOFF_MIN[Math.min(f.attempts - 1, BACKOFF_MIN.length - 1)];
      Object.assign(f, { status: "retry", error: msg.slice(0, 300), nextAttemptAt: new Date(Date.now() + wait * 60_000).toISOString(), updatedAt: now() });
    } else {
      Object.assign(f, { status: "failed", error: msg.slice(0, 300), nextAttemptAt: undefined, updatedAt: now() });
    }
    await save().catch(() => undefined);
  }
}

/** ส่งซ้ำไฟล์ที่ถึงเวลา (ทำทีละไฟล์ ไม่ให้ PACS โดนรุม) */
let retrying = false;
async function retryDue() {
  if (retrying) return;
  retrying = true;
  try {
    const now = new Date().toISOString();
    const isDue = (f: BridgeFile) => (f.status === "retry" && (!f.nextAttemptAt || f.nextAttemptAt <= now)) || f.status === "matched";
    // หาคลินิกที่มีไฟล์ถึงเวลา (งานระบบ ดูข้ามคลินิก) แล้วทำทีละคลินิกในบริบทของคลินิกนั้น
    const clinics = await system()
      .selectDistinct({ clinicId: filesTable.clinicId })
      .from(filesTable)
      .where(or(and(eq(filesTable.status, "retry"), or(isNull(filesTable.nextAttemptAt), lte(filesTable.nextAttemptAt, now))), eq(filesTable.status, "matched")));
    for (const { clinicId } of clinics) {
      await withClinic(clinicId, async () => {
        for (const f of getDb().bridgeFiles.filter(isDue)) await processFile(f);
      });
    }
  } catch (e) {
    console.error("[bridge] retry:", (e as Error).message);
  } finally {
    retrying = false;
  }
}

/** ลบไฟล์พักที่ส่งเข้า PACS แล้วเกิน 7 วัน */
async function cleanupStaging() {
  const cutoff = new Date(Date.now() - KEEP_SENT_DAYS * 864e5).toISOString();
  const old = await system()
    .select({ id: filesTable.id, clinicId: filesTable.clinicId })
    .from(filesTable)
    .where(and(inArray(filesTable.status, ["sent"]), lt(filesTable.updatedAt, cutoff)))
    .catch(() => []);
  for (const f of old) await fs.promises.rm(stagingPath(f), { force: true }).catch(() => undefined);
}

/** ภาพตัวอย่างของไฟล์ที่รอจับคู่ (ให้เจ้าหน้าที่ดูก่อนเลือกผู้ป่วย) */
export async function previewOf(f: BridgeFile): Promise<{ type: string; body: Buffer } | null> {
  const raw = await fs.promises.readFile(stagingPath(f)).catch(() => null);
  if (!raw) return null;
  const kind = detectKind(raw);
  if (kind === "jpeg") return { type: "image/jpeg", body: raw };
  if (kind === "png") return { type: "image/png", body: raw };
  try {
    const dicom = kind === "dicom" ? raw : kind === "tiff" ? imageToDicom(raw, kind, { sha256: "preview", studyKey: "preview", modality: "OT", description: "", at: new Date() }) : null;
    const png = dicom && renderThumbnail(dicom, 512);
    return png ? { type: "image/png", body: png } : null;
  } catch {
    return null;
  }
}

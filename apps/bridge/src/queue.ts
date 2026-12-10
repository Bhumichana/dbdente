/**
 * คิวส่งไฟล์แบบเก็บบนดิสก์: ทุกไฟล์ที่รับมาถูกคัดลอกเข้าคิวก่อน แล้วค่อยส่ง
 * ปิดเครื่อง / เน็ตหลุด / เซิร์ฟเวอร์ล่ม → ไฟล์รออยู่ในคิว ส่งต่อเองเมื่อกลับมา (หน่วงเวลาเพิ่มขึ้นเรื่อย ๆ สูงสุด 15 นาที)
 * ส่งทีละไฟล์ตามลำดับเวลาที่รับ
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { ApiError, isPermanent, postJson, upload } from "./api.js";
import { dirs, writeJson } from "./home.js";
import { log } from "./log.js";

export interface QueueItem {
  id: string;
  fileName: string;
  source: "folder" | "dicom";
  modality: string;
  sha256: string;
  size: number;
  /** ที่มาของไฟล์ (โฟลเดอร์/เครื่อง DICOM) */
  origin: string;
  queuedAt: string;
  attempts: number;
  nextAt: number;
  lastError?: string;
}

const dataPath = (id: string) => path.join(dirs.queue, `${id}.bin`);
const metaPath = (id: string) => path.join(dirs.queue, `${id}.json`);
const BACKOFF_S = [5, 15, 30, 60, 120, 300, 600, 900];

export const stats = { sentToday: 0, lastSentAt: undefined as string | undefined, day: "" };
/** true = token ใช้ไม่ได้ (เครื่องถูกปิด/จับคู่เครื่องอื่นแทน) — หยุดส่งจนกว่าจะจับคู่ใหม่ */
export let unauthorized = false;
export const setUnauthorized = (v: boolean) => (unauthorized = v);

async function hashFile(file: string) {
  const h = crypto.createHash("sha256");
  await pipeline(fs.createReadStream(file), h);
  return h.digest("hex");
}

/**
 * เพิ่มไฟล์เข้าคิว
 * move = ย้ายไฟล์ (ไฟล์ชั่วคราวจาก DICOM) · ไม่ใช่ move = คัดลอก (ไม่แตะไฟล์ต้นทางของโปรแกรมเครื่อง X-ray)
 */
export async function enqueue(src: string, m: { fileName: string; source: QueueItem["source"]; modality: string; origin: string; move?: boolean }) {
  const id = `${Date.now().toString(36)}-${crypto.randomBytes(4).toString("hex")}`;
  const dest = dataPath(id);
  if (m.move) await fs.promises.rename(src, dest);
  else await fs.promises.copyFile(src, dest);
  const item: QueueItem = {
    id,
    fileName: m.fileName,
    source: m.source,
    modality: m.modality,
    origin: m.origin,
    sha256: await hashFile(dest),
    size: (await fs.promises.stat(dest)).size,
    queuedAt: new Date().toISOString(),
    attempts: 0,
    nextAt: 0,
  };
  writeJson(metaPath(id), item);
  log.info(`รับไฟล์ ${m.fileName} (${(item.size / 1024).toFixed(0)} KB) จาก ${m.origin}`);
  kick();
  return item;
}

export function list(): QueueItem[] {
  const items: QueueItem[] = [];
  for (const f of fs.readdirSync(dirs.queue)) {
    if (!f.endsWith(".json")) continue;
    try {
      const it = JSON.parse(fs.readFileSync(path.join(dirs.queue, f), "utf8")) as QueueItem;
      if (fs.existsSync(dataPath(it.id))) items.push(it);
    } catch {
      /* ไฟล์ meta เสีย ข้าม */
    }
  }
  return items.sort((a, b) => a.queuedAt.localeCompare(b.queuedAt));
}

const done = (it: QueueItem) => {
  fs.rmSync(dataPath(it.id), { force: true });
  fs.rmSync(metaPath(it.id), { force: true });
};

function reject(it: QueueItem, reason: string) {
  log.error(`เซิร์ฟเวอร์ไม่รับ ${it.fileName}: ${reason} (เก็บไว้ที่โฟลเดอร์ rejected)`);
  fs.renameSync(dataPath(it.id), path.join(dirs.rejected, `${it.id}-${it.fileName.replace(/[\\/:*?"<>|]/g, "_")}`));
  writeJson(path.join(dirs.rejected, `${it.id}.json`), { ...it, lastError: reason });
  fs.rmSync(metaPath(it.id), { force: true });
}

async function sendOne(it: QueueItem) {
  try {
    const known = await postJson<{ exists: boolean }>("/api/bridge/device/check", { sha256: it.sha256 });
    if (!known.exists) {
      const r = await upload(dataPath(it.id), it);
      log.info(`ส่งแล้ว ${it.fileName} → ${r.status === "sent" ? "เข้า PACS แล้ว" : r.status === "unmatched" ? "รอเจ้าหน้าที่จับคู่ผู้ป่วย" : r.status}`);
    } else log.info(`ข้าม ${it.fileName} (เซิร์ฟเวอร์มีไฟล์นี้แล้ว)`);
    done(it);
    const today = new Date().toDateString();
    if (stats.day !== today) Object.assign(stats, { day: today, sentToday: 0 });
    stats.sentToday++;
    stats.lastSentAt = new Date().toISOString();
    setUnauthorized(false);
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) {
      setUnauthorized(true);
      log.error("เซิร์ฟเวอร์ไม่รู้จักเครื่องนี้ (ถูกปิดหรือจับคู่เครื่องอื่นแทน) — จับคู่ใหม่ด้วยรหัส 6 หลักจากหน้าเว็บ");
      return;
    }
    if (isPermanent(e)) return reject(it, (e as Error).message);
    it.attempts++;
    it.lastError = (e as Error).message;
    it.nextAt = Date.now() + BACKOFF_S[Math.min(it.attempts - 1, BACKOFF_S.length - 1)] * 1000;
    writeJson(metaPath(it.id), it);
    log.warn(`ส่ง ${it.fileName} ไม่สำเร็จ (ครั้งที่ ${it.attempts}): ${it.lastError} — จะลองใหม่`);
  }
}

let running = false;
let timer: NodeJS.Timeout | undefined;

/** ส่งไฟล์ที่ถึงเวลาจนหมดคิว */
export function kick() {
  if (running) return;
  running = true;
  void (async () => {
    try {
      for (;;) {
        if (unauthorized) break;
        const next = list().find((it) => it.nextAt <= Date.now());
        if (!next) break;
        await sendOne(next);
      }
    } finally {
      running = false;
    }
  })();
}

export function startQueue() {
  timer ??= setInterval(kick, 5_000);
  kick();
}

/**
 * เฝ้าโฟลเดอร์ที่โปรแกรมเครื่อง X-ray export ไฟล์ออกมา
 * - ใช้วิธีสแกนทุก 3 วินาที (เชื่อถือได้กว่า fs.watch บน Windows และไดรฟ์เครือข่าย) รวมโฟลเดอร์ย่อย 4 ชั้น
 * - ส่งเมื่อไฟล์เขียนเสร็จแล้ว (ขนาด/เวลาแก้ไขไม่เปลี่ยน 2 รอบติดกัน) · คัดลอกเข้าคิว ไม่ย้าย/ไม่ลบไฟล์ต้นทาง
 * - ส่งเฉพาะไฟล์ที่เกิดหลังเพิ่มโฟลเดอร์ (ไม่ส่งภาพเก่าทั้งหมดทีเดียว) และจำไฟล์ที่ส่งแล้ว (state.json)
 */
import fs from "node:fs";
import path from "node:path";
import { HOME, writeJson, type RemoteConfig } from "./home.js";
import { log } from "./log.js";
import { enqueue } from "./queue.js";

const EXT = new Set([".dcm", ".dicom", ".dic", ".jpg", ".jpeg", ".png", ".tif", ".tiff", ""]);
const SKIP = /^(~\$|\.|thumbs\.db$|desktop\.ini$)|\.(tmp|part|crdownload|lock)$/i;
const MAX_DEPTH = 4;
const SCAN_MS = 3_000;
const STATE = path.join(HOME, "state.json");

interface State {
  /** โฟลเดอร์ → เวลาที่เริ่มเฝ้า (ms) */
  folders: Record<string, number>;
  /** path ไฟล์ → "ขนาด:เวลาแก้ไข" ที่ส่งเข้าคิวแล้ว */
  sent: Record<string, string>;
}

let state: State = { folders: {}, sent: {} };
try {
  state = { folders: {}, sent: {}, ...JSON.parse(fs.readFileSync(STATE, "utf8")) };
} catch {
  /* ครั้งแรก */
}
const saveState = () => writeJson(STATE, state);

export interface FolderStatus {
  kind: "folder";
  target: string;
  ok: boolean;
  error?: string;
  lastFileAt?: string;
}

let folders: RemoteConfig["watchFolders"] = [];
const status = new Map<string, FolderStatus>();
/** ไฟล์ที่เห็นรอบก่อน (ยังรอให้เขียนเสร็จ) */
const pending = new Map<string, string>();
let timer: NodeJS.Timeout | undefined;
let scanning = false;

const key = (p: string) => path.resolve(p).toLowerCase();

export function setFolders(next: RemoteConfig["watchFolders"]) {
  const before = folders.map((f) => f.path).join("|");
  folders = next;
  const now = Date.now();
  for (const f of next) if (!state.folders[key(f.path)]) state.folders[key(f.path)] = now;
  for (const k of Object.keys(state.folders)) if (!next.some((f) => key(f.path) === k)) delete state.folders[k];
  for (const k of [...status.keys()]) if (!next.some((f) => key(f.path) === k)) status.delete(k);
  saveState();
  if (before !== next.map((f) => f.path).join("|")) {
    log.info(next.length ? `เฝ้าโฟลเดอร์: ${next.map((f) => f.path).join(", ")}` : "ไม่ได้ตั้งโฟลเดอร์ที่จะเฝ้า");
    void scan(); // รายงานสถานะโฟลเดอร์ได้ทันที ไม่ต้องรอรอบถัดไป
  }
  timer ??= setInterval(() => void scan(), SCAN_MS);
}

/** สแกนทันที (ใช้ตอนเริ่มทำงาน ก่อน heartbeat แรก) */
export const scanNow = () => scan();

export const folderStatus = () => folders.map((f) => status.get(key(f.path)) ?? { kind: "folder" as const, target: f.path, ok: false, error: "ยังไม่ได้สแกน" });

async function walk(dir: string, depth: number, out: string[]) {
  const entries = await fs.promises.readdir(dir, { withFileTypes: true });
  for (const e of entries) {
    if (SKIP.test(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory() && depth < MAX_DEPTH) await walk(p, depth + 1, out).catch(() => undefined);
    else if (e.isFile() && EXT.has(path.extname(e.name).toLowerCase())) out.push(p);
  }
}

/** ไฟล์ไม่มีนามสกุล: รับเฉพาะ DICOM (มี "DICM" ที่ byte 128) */
async function isDicom(file: string) {
  const fh = await fs.promises.open(file, "r");
  try {
    const b = Buffer.alloc(4);
    await fh.read(b, 0, 4, 128);
    return b.toString("latin1") === "DICM";
  } finally {
    await fh.close();
  }
}

let current: Promise<void> | undefined;
function scan(): Promise<void> {
  return (current ??= doScan().finally(() => (current = undefined)));
}

async function doScan() {
  if (scanning) return;
  scanning = true;
  try {
    for (const f of folders) {
      const k = key(f.path);
      const st: FolderStatus = status.get(k) ?? { kind: "folder", target: f.path, ok: true };
      status.set(k, st);
      const files: string[] = [];
      try {
        await walk(f.path, 0, files);
        if (!st.ok) log.info(`เข้าถึงโฟลเดอร์ได้แล้ว: ${f.path}`);
        Object.assign(st, { ok: true, error: undefined });
      } catch (e) {
        const msg = (e as NodeJS.ErrnoException).code === "ENOENT" ? "ไม่พบโฟลเดอร์" : (e as Error).message;
        if (st.ok) log.warn(`เข้าถึงโฟลเดอร์ ${f.path} ไม่ได้: ${msg}`);
        Object.assign(st, { ok: false, error: msg });
        continue;
      }
      const since = (state.folders[k] ?? Date.now()) - 60_000;
      for (const file of files) {
        let s: fs.Stats;
        try {
          s = await fs.promises.stat(file);
        } catch {
          continue;
        }
        if (s.mtimeMs < since || s.size === 0) continue;
        const sig = `${s.size}:${Math.floor(s.mtimeMs)}`;
        const fk = key(file);
        if (state.sent[fk] === sig) continue;
        // ยังเขียนไม่เสร็จ: รอให้ขนาด/เวลาไม่เปลี่ยนก่อน
        if (pending.get(fk) !== sig || Date.now() - s.mtimeMs < 2_000) {
          pending.set(fk, sig);
          continue;
        }
        pending.delete(fk);
        try {
          if (!path.extname(file) && !(await isDicom(file))) {
            state.sent[fk] = sig; // ไม่ใช่ไฟล์ภาพ ข้ามถาวร
            continue;
          }
          await enqueue(file, { fileName: path.basename(file), source: "folder", modality: f.modality, origin: f.path });
          state.sent[fk] = sig;
          st.lastFileAt = new Date().toISOString();
          saveState();
        } catch (e) {
          // ไฟล์ถูกโปรแกรมอื่นล็อกอยู่ → ลองรอบหน้า
          log.warn(`อ่าน ${file} ไม่ได้: ${(e as Error).message}`);
        }
      }
    }
    // ไม่ให้ state โตไม่สิ้นสุด: เก็บแค่ 20,000 ไฟล์ล่าสุด
    const sent = Object.entries(state.sent);
    if (sent.length > 20_000) {
      state.sent = Object.fromEntries(sent.slice(-15_000));
      saveState();
    }
  } finally {
    scanning = false;
  }
}

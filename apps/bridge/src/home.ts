/**
 * ที่เก็บข้อมูลของ Bridge บนเครื่องคลินิก
 *   Windows: C:\ProgramData\DBDente Bridge\   (ตั้ง BRIDGE_HOME เพื่อใช้ที่อื่น เช่น ตอนพัฒนา)
 *   config.json  token + การตั้งค่าที่ได้จากเซิร์ฟเวอร์
 *   queue\       ไฟล์ที่รอส่ง (ไฟล์ + .json) — ปิดเครื่อง/เน็ตหลุดก็ไม่หาย
 *   rejected\    ไฟล์ที่เซิร์ฟเวอร์ไม่รับ (เก็บไว้ให้ทีมตรวจ)
 *   state.json   ไฟล์ในโฟลเดอร์ที่ส่งไปแล้ว
 *   logs\        บันทึกการทำงาน
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const VERSION = "1.0.0";

export const HOME =
  process.env.BRIDGE_HOME ||
  (process.platform === "win32" ? path.join(process.env.ProgramData || "C:\\ProgramData", "DBDente Bridge") : path.join(os.homedir(), ".dbdente-bridge"));

export const dirs = {
  queue: path.join(HOME, "queue"),
  rejected: path.join(HOME, "rejected"),
  logs: path.join(HOME, "logs"),
  tmp: path.join(HOME, "tmp"),
};
for (const d of [HOME, ...Object.values(dirs)]) fs.mkdirSync(d, { recursive: true });

export interface RemoteConfig {
  watchFolders: { path: string; modality: string }[];
  dicom: { enabled: boolean; aeTitle: string; port: number };
}

export interface LocalConfig {
  apiUrl: string;
  token?: string;
  bridgeId?: string;
  name?: string;
  clinicName?: string;
  remote?: RemoteConfig;
}

/** เซิร์ฟเวอร์ค่าเริ่มต้น (ใส่ตอน build exe ด้วย BRIDGE_DEFAULT_API) */
declare const __DEFAULT_API__: string | undefined;
const DEFAULT_API = (typeof __DEFAULT_API__ !== "undefined" && __DEFAULT_API__) || process.env.BRIDGE_API_URL || "http://localhost:4000";

const CONFIG = path.join(HOME, "config.json");

export function loadConfig(): LocalConfig {
  try {
    return { apiUrl: DEFAULT_API, ...JSON.parse(fs.readFileSync(CONFIG, "utf8")) };
  } catch {
    return { apiUrl: DEFAULT_API };
  }
}

/** เขียนแบบ atomic (ไฟดับกลางทางไฟล์ไม่เสีย) */
export function writeJson(file: string, data: unknown) {
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, file);
}

export function saveConfig(c: LocalConfig) {
  writeJson(CONFIG, c);
}

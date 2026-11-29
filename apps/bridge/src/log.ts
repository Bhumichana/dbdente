import fs from "node:fs";
import path from "node:path";
import { dirs } from "./home.js";

const FILE = path.join(dirs.logs, "bridge.log");
const MAX = 5 * 1024 * 1024;

/** เหตุการณ์ล่าสุด (แสดงในหน้าสถานะ) */
export const recent: { at: string; level: "info" | "warn" | "error"; msg: string }[] = [];
export let lastError: string | undefined;

function write(level: "info" | "warn" | "error", msg: string) {
  const at = new Date().toISOString();
  const line = `${at} ${level.toUpperCase().padEnd(5)} ${msg}`;
  (level === "error" ? console.error : console.log)(line);
  recent.unshift({ at, level, msg });
  recent.length = Math.min(recent.length, 100);
  if (level === "error") lastError = msg;
  try {
    if (fs.existsSync(FILE) && fs.statSync(FILE).size > MAX) fs.renameSync(FILE, `${FILE}.1`);
    fs.appendFileSync(FILE, line + "\n");
  } catch {
    /* เขียน log ไม่ได้ไม่ควรทำให้โปรแกรมหยุด */
  }
}

export const log = {
  info: (m: string) => write("info", m),
  warn: (m: string) => write("warn", m),
  error: (m: string) => write("error", m),
  clearError: () => (lastError = undefined),
};

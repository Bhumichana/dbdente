/** เรียก DBDenté API (ยืนยันตัวด้วย token ประจำเครื่อง) */
import fs from "node:fs";
import { Readable } from "node:stream";
import { loadConfig } from "./home.js";

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

/** 401 = token ใช้ไม่ได้ (เครื่องถูกปิด/จับคู่ใหม่) · 4xx อื่น = ข้อมูลผิด ส่งซ้ำไม่ช่วย */
export const isPermanent = (e: unknown) => e instanceof ApiError && e.status >= 400 && e.status < 500 && ![401, 408, 429].includes(e.status);

async function request<T>(path: string, init: RequestInit & { duplex?: "half" }, timeoutMs = 30_000): Promise<T> {
  const c = loadConfig();
  const res = await fetch(`${c.apiUrl.replace(/\/+$/, "")}${path}`, {
    ...init,
    headers: { ...(c.token ? { Authorization: `Bridge ${c.token}` } : {}), ...(init.headers as Record<string, string>) },
    signal: AbortSignal.timeout(timeoutMs),
  });
  const body = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new ApiError(res.status, body.error || `HTTP ${res.status}`);
  return body as T;
}

export const postJson = <T>(path: string, body: unknown) =>
  request<T>(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

export interface UploadMeta {
  fileName: string;
  sha256: string;
  source: "folder" | "dicom";
  modality: string;
  size: number;
}

/** ส่งไฟล์แบบ stream (ไฟล์ใหญ่อย่าง CBCT ไม่ต้องโหลดทั้งไฟล์เข้าหน่วยความจำ) */
export function upload(file: string, m: UploadMeta) {
  const timeout = Math.max(120_000, (m.size / (256 * 1024)) * 1000); // เผื่อเน็ตช้า ~256 KB/s
  return request<{ id: string; status: string; duplicate?: boolean }>(
    "/api/bridge/device/upload",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/octet-stream",
        "Content-Length": String(m.size),
        "X-File-Name": encodeURIComponent(m.fileName),
        "X-Sha256": m.sha256,
        "X-Source": m.source,
        "X-Modality": m.modality,
      },
      body: Readable.toWeb(fs.createReadStream(file)) as ReadableStream,
      duplex: "half",
    },
    timeout,
  );
}

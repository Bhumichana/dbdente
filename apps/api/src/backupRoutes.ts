/** สถานะการสำรองข้อมูล (เจ้าของคลินิกดูได้ · สั่งสำรองทันทีได้ ไม่เกิน 1 ครั้ง / 30 นาที) */
import type { Express } from "express";
import { requireRole, type AuthedRequest } from "./auth.js";
import { backupRunning, loadKey, readStatus, runBackup, s3Configured } from "./backup/index.js";
import { config } from "./config.js";
import { rateLimit } from "./security.js";

export function registerBackupRoutes(app: Express) {
  const owner = requireRole("owner");

  app.get("/api/backup/status", owner, (_req, res) => {
    const s = readStatus();
    const ageH = s.lastSuccessAt ? (Date.now() - Date.parse(s.lastSuccessAt)) / 3600_000 : Infinity;
    res.json({
      enabled: config.backup.enabled,
      running: backupRunning(),
      time: config.backup.time,
      retention: "รายวัน 7 · รายสัปดาห์ 4 · รายเดือน 12",
      lastSuccessAt: s.lastSuccessAt,
      lastAttemptAt: s.lastAttemptAt,
      lastError: s.lastAttemptAt && s.lastError && (!s.lastSuccessAt || s.lastAttemptAt > s.lastSuccessAt) ? s.lastError : undefined,
      lastSize: s.lastSize,
      nextRunAt: s.nextRunAt,
      localCount: s.localCount,
      offsite: { configured: s3Configured(), lastUploadAt: s.offsite.lastUploadAt, lastError: s.offsite.lastError, count: s.remoteCount },
      keyInsecure: loadKey().insecure,
      /** ok = สำรองสำเร็จภายใน 26 ชม. และขึ้น Cloud แล้ว (ถ้าตั้งไว้) */
      healthy: ageH < 26 && (!s3Configured() || !s.offsite.lastError),
    });
  });

  app.post("/api/backup/run", owner, (req: AuthedRequest, res) => {
    if (!config.backup.enabled) return void res.status(409).json({ error: "ระบบสำรองข้อมูลปิดอยู่" });
    if (!backupRunning() && !rateLimit("backup-run", 1, 30 * 60_000)) return void res.status(429).json({ error: "สำรองไปเมื่อไม่นานนี้ — ลองใหม่ใน 30 นาที" });
    void runBackup("manual").catch(() => undefined);
    res.status(202).json({ ok: true });
  });
}

"use client";

import { CircleAlert, CircleCheck, CloudUpload, DatabaseBackup, HardDrive, ScanLine } from "lucide-react";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Alert } from "@/components/ui/feedback";
import { toast } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";

interface Status {
  enabled: boolean;
  running: boolean;
  time: string;
  retention: string;
  lastSuccessAt?: string;
  lastAttemptAt?: string;
  lastError?: string;
  lastSize?: number;
  nextRunAt?: string;
  localCount?: number;
  offsite: { configured: boolean; lastUploadAt?: string; lastError?: string; count?: number };
  keyInsecure: boolean;
  healthy: boolean;
  pacs: PacsStatus;
}

type PacsStatus =
  | { active: false }
  | {
      active: true;
      running: boolean;
      intervalMin: number;
      lastSuccessAt?: string;
      nextRunAt?: string;
      lastError?: string;
      pacsInstances?: number;
      backedUp: number;
      deleted: number;
      storedBytes: number;
      pendingOffsite?: number;
      offsiteError?: string;
      healthy: boolean;
    };

const size = (n: number) => (n >= 1024 ** 3 ? `${(n / 1024 ** 3).toFixed(1)} GB` : `${(n / 1024 ** 2).toFixed(1)} MB`);
const every = (min: number) => (min % 60 === 0 ? (min === 60 ? "ทุกชั่วโมง" : `ทุก ${min / 60} ชั่วโมง`) : `ทุก ${min} นาที`);
const num = (n: number) => n.toLocaleString("th-TH");

const when = (iso?: string) => (iso ? new Date(iso).toLocaleString("th-TH", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Bangkok" }) : "—");

function Row({ ok, icon, label, children }: { ok: boolean; icon: ReactNode; label: string; children: ReactNode }) {
  return (
    <div className="flex items-start gap-3 py-2">
      <span className={cn("mt-0.5 [&_svg]:size-5", ok ? "text-teal-600" : "text-warning")}>{icon}</span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-ink-800">{label}</p>
        <div className="text-sm text-ink-600">{children}</div>
      </div>
    </div>
  );
}

function PacsRow({ p }: { p: Extract<PacsStatus, { active: true }> }) {
  const missing = p.pacsInstances !== undefined ? Math.max(0, p.pacsInstances - p.backedUp) : 0;
  return (
    <Row ok={p.healthy} icon={p.healthy ? <ScanLine /> : <CircleAlert />} label={`ภาพ X-ray ใน PACS · สำรองภาพใหม่${every(p.intervalMin)}`}>
      {p.running ? "กำลังสำรองภาพใหม่…" : `สำเร็จล่าสุด ${when(p.lastSuccessAt)}`} · {num(p.backedUp)} ภาพ ({size(p.storedBytes)})
      {missing > 0 && ` · ยังไม่ได้สำรอง ${num(missing)} ภาพ`}
      {p.pendingOffsite ? ` · รอขึ้น Cloud ${num(p.pendingOffsite)} ภาพ` : ""}
      {p.deleted > 0 && <p>ภาพที่ถูกลบออกจาก PACS แล้ว {num(p.deleted)} ภาพ — ยังเก็บสำเนาไว้ กู้คืนได้</p>}
      {p.lastError && <p className="text-danger">{p.lastError}</p>}
      {p.offsiteError && <p className="text-danger">อัปโหลดขึ้น Cloud ไม่สำเร็จ: {p.offsiteError}</p>}
    </Row>
  );
}

/** สถานะการสำรองข้อมูล (ดูอย่างเดียว + สั่งสำรองทันที) — การตั้งค่า/กู้คืนเป็นงานของทีม DBD */
export function BackupCard() {
  const [s, setS] = useState<Status | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(
    () =>
      api<Status>("/api/backup/status")
        .then(setS)
        .catch((e) => setError(e.message)),
    [],
  );
  useEffect(() => {
    load();
  }, [load]);
  const pacsRunning = Boolean(s?.pacs.active && s.pacs.running);
  useEffect(() => {
    if (!s?.running && !pacsRunning) return;
    const t = setInterval(load, 3000);
    return () => clearInterval(t);
  }, [s?.running, pacsRunning, load]);

  if (error) return <Alert>{error}</Alert>;
  if (!s) return null;
  return (
    <Card>
      <CardHeader
        title={
          <span className="flex items-center gap-2">
            <DatabaseBackup className="size-5 text-teal-600" />
            การสำรองข้อมูล
          </span>
        }
        description={`อัตโนมัติทุกวัน ${s.time} น. · เข้ารหัสก่อนเก็บ · เก็บย้อนหลัง ${s.retention}`}
        actions={
          s.enabled && (
            <Button
              size="sm"
              variant="secondary"
              disabled={s.running}
              onClick={async () => {
                try {
                  await api("/api/backup/run", { method: "POST" });
                  toast("เริ่มสำรองข้อมูลแล้ว");
                  setS({ ...s, running: true });
                } catch (e) {
                  toast((e as Error).message, "error");
                }
              }}
            >
              {s.running ? "กำลังสำรอง…" : "สำรองตอนนี้"}
            </Button>
          )
        }
      />
      <div className="divide-y divide-ink-100 px-4 py-1">
        {!s.enabled ? (
          <Row ok={false} icon={<CircleAlert />} label="ปิดอยู่">
            ระบบสำรองข้อมูลอัตโนมัติถูกปิด — ติดต่อทีม DBD
          </Row>
        ) : (
          <>
            <Row ok={s.healthy} icon={s.healthy ? <CircleCheck /> : <CircleAlert />} label={s.healthy ? "สำรองข้อมูลเรียบร้อย" : "ต้องตรวจสอบ"}>
              สำเร็จล่าสุด {when(s.lastSuccessAt)}
              {s.lastSize ? ` · ${(s.lastSize / 1024 / 1024).toFixed(1)} MB` : ""} · รอบถัดไป {when(s.nextRunAt)}
              {s.lastError && <p className="text-danger">ครั้งล่าสุดไม่สำเร็จ ({when(s.lastAttemptAt)}): {s.lastError}</p>}
            </Row>
            <Row ok icon={<HardDrive />} label="ในเครื่อง">
              {s.localCount ?? 0} ชุด
            </Row>
            <Row ok={s.offsite.configured && !s.offsite.lastError} icon={<CloudUpload />} label="Cloud Storage (นอกสถานที่)">
              {!s.offsite.configured
                ? "ยังไม่ได้ตั้งค่า — ถ้าเครื่องเสียหรือโดนแรนซัมแวร์ ข้อมูลอาจหายทั้งหมด"
                : s.offsite.lastError
                  ? <span className="text-danger">อัปโหลดล่าสุดไม่สำเร็จ: {s.offsite.lastError}</span>
                  : `${s.offsite.count ?? 0} ชุด · อัปโหลดล่าสุด ${when(s.offsite.lastUploadAt)}`}
            </Row>
            {s.pacs.active && <PacsRow p={s.pacs} />}
            {s.keyInsecure && (
              <Row ok={false} icon={<CircleAlert />} label="กุญแจเข้ารหัสเก็บอยู่ในเครื่องเดียวกับข้อมูล">
                ใช้ได้เฉพาะระบบทดลอง — ระบบจริงต้องตั้ง BACKUP_KEY และเก็บสำเนากุญแจไว้นอกเครื่อง
              </Row>
            )}
          </>
        )}
      </div>
      <p className="border-t border-ink-100 px-4 py-2.5 text-xs text-ink-500">
        {s.pacs.active ? "ภาพ X-ray สำรองทีละภาพและเก็บถาวร รวมภาพที่ถูกลบจาก PACS" : "ระบบนี้ไม่ได้เชื่อม PACS"} · การกู้คืนข้อมูลทำโดยทีม DBD (ติดต่อเมื่อข้อมูลหายหรือผิดพลาด)
      </p>
    </Card>
  );
}

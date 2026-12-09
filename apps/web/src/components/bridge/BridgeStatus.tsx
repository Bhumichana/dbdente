"use client";

import { Cable, CircleAlert, CircleCheck, Download, FileWarning, History, ImageUp, KeyRound, Link2, Plus, RefreshCw, ScanSearch, Settings2, Trash2 } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { PatientPicker, type PickedPatient } from "@/components/patient/PatientPicker";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Alert, Skeleton } from "@/components/ui/feedback";
import { PageHero } from "@/components/ui/page-hero";
import { StatCard } from "@/components/ui/stat-card";
import { Field, Input, Select } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";
import { api, ApiError, downloadFile, fetchBlobUrl } from "@/lib/api";
import { cn } from "@/lib/cn";
import { thaiDate } from "@/lib/format";
import { BRIDGE_FILE, BRIDGE_MODALITY, type Bridge, type BridgeConfig, type BridgeFile } from "@/lib/types";

type Data = { bridges: Bridge[]; files: BridgeFile[]; installer: boolean; pacsReadOnly: boolean };

const ago = (iso: string | undefined, now: number) => {
  if (!iso) return "ไม่เคยติดต่อ";
  const m = Math.floor((now - Date.parse(iso)) / 60000);
  return m < 1 ? "เมื่อสักครู่" : m < 60 ? `${m} นาทีที่แล้ว` : m < 1440 ? `${Math.floor(m / 60)} ชม. ที่แล้ว` : thaiDate(iso, { day: "numeric", month: "short" });
};
const errMsg = (e: unknown) => (e instanceof Error ? e.message : "ไม่สำเร็จ");

/**
 * Local Bridge: โปรแกรมบนเครื่องในคลินิกที่รับภาพจากเครื่อง X-ray แล้วส่งขึ้นระบบ
 * เพิ่มเครื่อง (รหัสจับคู่) · ตั้งโฟลเดอร์/DICOM จากที่นี่ · จับคู่ไฟล์ที่ระบุผู้ป่วยไม่ได้ · สั่งส่งซ้ำ (รีเฟรชทุก 15 วินาที)
 */
export function BridgeStatus() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [matching, setMatching] = useState<BridgeFile | null>(null);
  const [editing, setEditing] = useState<Bridge | null>(null);
  const [adding, setAdding] = useState(false);
  const [pairing, setPairing] = useState<{ bridge: Pick<Bridge, "name">; code: string; expiresAt: string } | null>(null);
  const load = useCallback(
    () =>
      api<Data>("/api/bridge")
        .then((d) => {
          setData(d);
          setNow(Date.now());
          setError(null);
        })
        .catch((e) => setError(errMsg(e))),
    [],
  );
  useEffect(() => {
    load();
    const t = setInterval(load, 15_000);
    return () => clearInterval(t);
  }, [load]);

  async function retry(f: BridgeFile) {
    try {
      const r = await api<BridgeFile>(`/api/bridge/files/${f.id}/retry`, { method: "POST" });
      toast(r.status === "sent" ? "ส่งเข้า PACS แล้ว" : `ยังส่งไม่ได้: ${r.error ?? "ลองอีกครั้งภายหลัง"}`, r.status === "sent" ? "success" : "error");
      load();
    } catch (e) {
      toast(errMsg(e), "error");
    }
  }

  async function newCode(b: Bridge) {
    try {
      const r = await api<{ pairingCode: string; expiresAt: string }>(`/api/bridge/devices/${b.id}/pairing-code`, { method: "POST" });
      setPairing({ bridge: b, code: r.pairingCode, expiresAt: r.expiresAt });
      load();
    } catch (e) {
      toast(errMsg(e), "error");
    }
  }

  if (error && !data) return <Alert className="m-6">{error}</Alert>;
  if (!data) return <Skeleton className="m-6 h-64" />;
  const unmatched = data.files.filter((f) => f.status === "unmatched");
  const failed = data.files.filter((f) => f.status === "failed");
  const retrying = data.files.filter((f) => f.status === "retry" || f.status === "matched");
  const recent = data.files.filter((f) => f.status === "sent").slice(0, 20);
  const bridges = data.bridges.filter((b) => b.active !== false);

  const online = bridges.filter((b) => b.paired && b.online).length;
  const sent24 = bridges.reduce((n, b) => n + (b.sentToday ?? 0), 0);

  return (
    <div>
      <PageHero
        title="ภาพรังสี (PACS)"
        actions={
          <>
            {data.installer && (
              <Button
                variant="secondary"
                size="lg"
                className="rounded-xl"
                onClick={() => downloadFile("/api/bridge/installer", "dbdente-bridge.exe").catch((e) => toast(errMsg(e), "error"))}
              >
                <Download />
                ดาวน์โหลดโปรแกรม
              </Button>
            )}
            <Button size="lg" className="rounded-xl bg-gradient-to-r from-navy-500 to-navy-700 shadow-md shadow-navy-600/25 hover:brightness-110" onClick={() => setAdding(true)}>
              <Plus />
              เพิ่มเครื่อง
            </Button>
          </>
        }
      >
        <span className="text-ink-700">Local Bridge รับภาพจากเครื่อง X-ray ในคลินิก แล้วส่งเข้าระบบอัตโนมัติ</span>
      </PageHero>
    <div className="mx-auto grid max-w-5xl gap-5 p-4 sm:p-6">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          icon={Cable}
          tone={bridges.length === 0 ? "gray" : online === bridges.length ? "green" : "amber"}
          label="เครื่องออนไลน์"
          value={`${online}/${bridges.length}`}
          unit="เครื่อง"
          note={bridges.length === 0 ? "ยังไม่มีเครื่อง" : online < bridges.length ? "มีเครื่องออฟไลน์" : "ทำงานปกติ"}
        />
        <StatCard icon={ImageUp} tone="blue" label="ส่งแล้ว 24 ชม." value={sent24} unit="ไฟล์" />
        <StatCard icon={ScanSearch} tone={unmatched.length ? "amber" : "gray"} label="รอจับคู่ผู้ป่วย" value={unmatched.length} unit="ไฟล์" />
        <StatCard
          icon={FileWarning}
          tone={failed.length ? "red" : retrying.length ? "amber" : "gray"}
          label="ยังไม่เข้า PACS"
          value={failed.length + retrying.length}
          unit="ไฟล์"
          note={failed.length ? `ส่งไม่สำเร็จ ${failed.length}` : retrying.length ? "รอส่งซ้ำอัตโนมัติ" : "ไม่มี"}
        />
      </div>

      {data.pacsReadOnly && (
        <Alert tone="warning">
          ระบบตั้ง PACS เป็นโหมดอ่านอย่างเดียว — จับคู่ผู้ป่วยได้ แต่ภาพจะยังไม่ถูกส่งเข้า PACS (ขึ้น “ส่งไม่สำเร็จ”) และยังไม่แสดงในแฟ้มผู้ป่วย
          · ติดต่อทีม DBD ให้เปิดสิทธิ์เขียน PACS แล้วกด “ส่งซ้ำ”
        </Alert>
      )}

      {bridges.length === 0 && (
        <Alert tone="info">ยังไม่มีเครื่อง — กด “เพิ่มเครื่อง” แล้วติดตั้งโปรแกรมบนคอมพิวเตอร์ที่ต่อกับเครื่อง X-ray (ใช้รหัสจับคู่ 6 หลัก)</Alert>
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        {bridges.map((b) => (
          <BridgeCard key={b.id} b={b} now={now} onEdit={() => setEditing(b)} onPair={() => newCode(b)} />
        ))}
      </div>

      <Card>
        <CardHeader
          title={
            <span className="flex items-center gap-2">
              <ScanSearch className="size-5 text-warning" />
              รอจับคู่ผู้ป่วย
              <span className="rounded-full bg-warning-soft px-2.5 text-sm font-semibold text-warning tabular-nums">{unmatched.length}</span>
            </span>
          }
          description="ระบบจับคู่เองเมื่อไฟล์มี HN ที่ตรงกับผู้ป่วยคนเดียว (PatientID ในไฟล์ หรือชื่อไฟล์ เช่น HN000123_PA.jpg) — นอกนั้นรอให้เลือกผู้ป่วยที่นี่"
        />
        {unmatched.length === 0 ? (
          <p className="px-4 py-4 text-sm text-ink-400">ไม่มีไฟล์รอจับคู่</p>
        ) : (
          <ul className="divide-y divide-navy-50">
            {unmatched.map((f) => (
              <li key={f.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                <Preview file={f} className="size-14" />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-mono text-sm">{f.fileName}</p>
                  <p className="text-xs text-ink-500">
                    {f.bridgeName} · {BRIDGE_MODALITY[f.modality] ?? f.modality} · รับเมื่อ {ago(f.receivedAt, now)}
                    {f.patientHint && <> · ข้อมูลในไฟล์: “{f.patientHint}”</>}
                  </p>
                </div>
                <Button size="sm" onClick={() => setMatching(f)}>
                  <Link2 />
                  จับคู่กับผู้ป่วย
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {(failed.length > 0 || retrying.length > 0) && (
        <Card className={failed.length ? "border-danger/40" : undefined}>
          <CardHeader
            title={
              <span className="flex items-center gap-2">
                <FileWarning className={cn("size-5", failed.length ? "text-danger" : "text-navy-600")} />
                ยังไม่เข้า PACS
                <span className={cn("rounded-full px-2.5 text-sm font-semibold tabular-nums", failed.length ? "bg-danger-soft text-danger" : "bg-navy-50 text-navy-700")}>
                  {failed.length + retrying.length}
                </span>
              </span>
            }
            description="“รอส่งซ้ำอัตโนมัติ” = PACS หรือเครือข่ายขัดข้องชั่วคราว ระบบส่งซ้ำเอง · “ส่งไม่สำเร็จ” = ต้องตรวจสอบ"
          />
          <ul className="divide-y divide-navy-50">
            {[...failed, ...retrying].map((f) => (
              <li key={f.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className="flex items-center gap-2">
                    <span className="truncate font-mono text-sm">{f.fileName}</span>
                    <Badge tone={BRIDGE_FILE[f.status].tone}>{BRIDGE_FILE[f.status].label}</Badge>
                  </p>
                  {f.error && <p className={cn("text-xs", f.status === "failed" ? "text-danger" : "text-ink-600")}>{f.error}</p>}
                  <p className="text-xs text-ink-500">
                    {f.patient ? `${f.patient.fullName} (${f.patient.hn})` : "ยังไม่ระบุผู้ป่วย"} · ลองแล้ว {f.attempts} ครั้ง
                    {f.nextAttemptAt && <> · ลองใหม่ {thaiDate(f.nextAttemptAt, { hour: "2-digit", minute: "2-digit" })}</>}
                  </p>
                </div>
                <Button size="sm" variant="secondary" onClick={() => retry(f)}>
                  <RefreshCw />
                  ส่งซ้ำตอนนี้
                </Button>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card>
        <CardHeader
          title={
            <span className="flex items-center gap-2">
              <History className="size-5 text-success" />
              ส่งเข้า PACS ล่าสุด
            </span>
          }
        />
        {recent.length === 0 ? (
          <p className="px-4 py-4 text-sm text-ink-400">ยังไม่มี</p>
        ) : (
          <ul className="divide-y divide-navy-50">
            {recent.map((f) => (
              <li key={f.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-sm">
                <span className="min-w-0 flex-1 truncate font-mono">{f.fileName}</span>
                {f.patient && (
                  <Link href={`/patients/${f.patient.id}?tab=chart`} className="font-medium text-navy-700 hover:underline">
                    {f.patient.fullName}
                  </Link>
                )}
                <Badge tone={BRIDGE_FILE[f.status].tone}>{BRIDGE_FILE[f.status].label}</Badge>
                <span className="w-28 text-right text-xs text-ink-400">{ago(f.updatedAt, now)}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Dialog open={!!matching} onOpenChange={(o) => !o && setMatching(null)}>
        {matching && (
          <MatchDialog
            file={matching}
            onDone={() => {
              setMatching(null);
              load();
            }}
          />
        )}
      </Dialog>

      <Dialog open={adding} onOpenChange={setAdding}>
        {adding && (
          <AddDialog
            onDone={(r) => {
              setAdding(false);
              setPairing(r);
              load();
            }}
          />
        )}
      </Dialog>

      <Dialog open={!!pairing} onOpenChange={(o) => !o && setPairing(null)}>
        {pairing && <PairingDialog {...pairing} canDownload={data.installer} onClose={() => setPairing(null)} />}
      </Dialog>

      <Dialog open={!!editing} onOpenChange={(o) => !o && setEditing(null)}>
        {editing && (
          <ConfigDialog
            bridge={editing}
            onDone={() => {
              setEditing(null);
              load();
            }}
          />
        )}
      </Dialog>
    </div>
    </div>
  );
}

function BridgeCard({ b, now, onEdit, onPair }: { b: Bridge; now: number; onEdit: () => void; onPair: () => void }) {
  const noInputs = b.config.watchFolders.length === 0 && !b.config.dicom.enabled;
  return (
    <Card className="grid gap-2 p-4">
      <div className="flex items-center gap-2">
        <span className={cn("flex size-10 shrink-0 items-center justify-center rounded-xl", b.paired && b.online ? "bg-success-soft text-success" : "bg-navy-50 text-navy-600")}>
          <Cable className="size-5" />
        </span>
        <b className="min-w-0 flex-1 truncate text-navy-950">{b.name}</b>
        {b.paired ? (
          <span className={cn("flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-sm font-medium", b.online ? "bg-success-soft text-success" : "bg-ink-100 text-ink-500")}>
            <span className={cn("size-2 rounded-full", b.online ? "animate-pulse bg-success" : "bg-ink-400")} />
            {b.online ? "ออนไลน์" : "ออฟไลน์"}
          </span>
        ) : (
          <Badge tone="warning">ยังไม่ได้จับคู่เครื่อง</Badge>
        )}
      </div>
      {b.device && <p className="text-sm text-ink-600">{b.device}</p>}
      {b.paired && (
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-500">
          {b.hostname && <span>คอมพิวเตอร์ {b.hostname}</span>}
          <span>ติดต่อล่าสุด {ago(b.lastSeenAt, now)}</span>
          {b.version && <span>เวอร์ชัน {b.version}</span>}
          <span>
            ส่งแล้ว 24 ชม. <span className="font-mono">{b.sentToday}</span>
          </span>
          {!!b.queue && (
            <span className="text-warning">
              ค้างในเครื่อง <span className="font-mono">{b.queue}</span> ไฟล์
            </span>
          )}
        </div>
      )}
      {b.paired && (b.inputs?.length ?? 0) > 0 && (
        <ul className="grid gap-1 text-xs">
          {b.inputs!.map((i) => (
            <li key={`${i.kind}:${i.target}`} className="flex items-start gap-1.5">
              {i.ok ? <CircleCheck className="mt-px size-3.5 shrink-0 text-success" /> : <CircleAlert className="mt-px size-3.5 shrink-0 text-danger" />}
              <span className="min-w-0 break-all text-ink-600">
                {i.kind === "dicom" ? "DICOM " : ""}
                <span className="font-mono">{i.target}</span>
                {!i.ok && <span className="text-danger"> — {i.error ?? "ใช้ไม่ได้"}</span>}
                {i.ok && i.lastFileAt && <span className="text-ink-400"> · ไฟล์ล่าสุด {ago(i.lastFileAt, now)}</span>}
              </span>
            </li>
          ))}
        </ul>
      )}
      {!b.paired && <Alert tone="info">ติดตั้งโปรแกรมบนเครื่องคอมพิวเตอร์ แล้วใส่รหัสจับคู่ 6 หลัก (กด “รหัสจับคู่” เพื่อดูรหัสใหม่)</Alert>}
      {b.paired && !b.online && <Alert tone="warning">ตรวจว่าเครื่องคอมพิวเตอร์ที่ติดตั้ง Bridge เปิดอยู่และต่ออินเทอร์เน็ต</Alert>}
      {b.paired && b.online && noInputs && <Alert tone="warning">ยังไม่ได้ตั้งช่องทางรับภาพ — กด “ตั้งค่า” เพื่อเพิ่มโฟลเดอร์หรือเปิดรับ DICOM</Alert>}
      {b.paired && b.lastError && <p className="text-xs text-danger">ข้อผิดพลาดล่าสุดในเครื่อง: {b.lastError}</p>}
      <div className="flex flex-wrap gap-2 pt-1">
        <Button size="sm" variant="secondary" onClick={onEdit}>
          <Settings2 />
          ตั้งค่า
        </Button>
        <Button size="sm" variant="ghost" onClick={onPair}>
          <KeyRound />
          {b.paired ? "จับคู่เครื่องใหม่" : "รหัสจับคู่"}
        </Button>
      </div>
    </Card>
  );
}

/** ภาพตัวอย่างของไฟล์ (โหลดผ่าน API พร้อม token) */
function Preview({ file, className }: { file: BridgeFile; className?: string }) {
  const [url, setUrl] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    let u: string | null = null;
    let alive = true;
    fetchBlobUrl(`/api/bridge/files/${file.id}/preview`)
      .then((x) => (alive ? setUrl((u = x)) : URL.revokeObjectURL(x)))
      .catch(() => alive && setUrl(null));
    return () => {
      alive = false;
      if (u) URL.revokeObjectURL(u);
    };
  }, [file.id]);
  return (
    <div className={cn("flex shrink-0 items-center justify-center overflow-hidden rounded-md bg-viewer text-[10px] text-ink-400", className)}>
      {/* eslint-disable-next-line @next/next/no-img-element -- blob URL ของภาพผู้ป่วย */}
      {url ? <img src={url} alt={`ตัวอย่าง ${file.fileName}`} className="size-full object-contain" /> : url === null ? "ไม่มีตัวอย่าง" : null}
    </div>
  );
}

function MatchDialog({ file, onDone }: { file: BridgeFile; onDone: () => void }) {
  const [patient, setPatient] = useState<PickedPatient | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <DialogContent title="จับคู่ไฟล์กับผู้ป่วย" description={`${file.fileName}${file.patientHint ? ` · ข้อมูลในไฟล์: ${file.patientHint}` : ""}`} className="max-w-xl">
      <form
        className="grid gap-4 overflow-y-auto p-5"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError(null);
          try {
            const r = await api<BridgeFile>(`/api/bridge/files/${file.id}/match`, { method: "POST", body: JSON.stringify({ patientId: patient?.id }) });
            toast(r.status === "sent" ? `ส่งเข้า PACS ของ ${patient?.fullName} แล้ว` : `จับคู่แล้ว แต่ยังส่งไม่ได้: ${r.error ?? "ระบบจะส่งซ้ำเอง"}`, r.status === "sent" ? "success" : "error");
            onDone();
          } catch (err) {
            setError(errMsg(err));
          } finally {
            setBusy(false);
          }
        }}
      >
        <Preview file={file} className="h-64 w-full" />
        <Field label="ผู้ป่วย">{(p) => <PatientPicker id={p.id} value={patient} onChange={setPatient} />}</Field>
        <p className="text-xs text-ink-500">ตรวจภาพ ชื่อ และวันที่ถ่ายให้ตรงก่อนยืนยัน — ภาพจะถูกบันทึกในแฟ้มของผู้ป่วยรายนี้และส่งเข้า PACS ทันที</p>
        {error && <Alert>{error}</Alert>}
        <div className="flex justify-end">
          <Button type="submit" disabled={!patient || busy}>
            {busy ? "กำลังส่ง…" : "ยืนยันจับคู่"}
          </Button>
        </div>
      </form>
    </DialogContent>
  );
}

function AddDialog({ onDone }: { onDone: (r: { bridge: Bridge; code: string; expiresAt: string }) => void }) {
  const [name, setName] = useState("");
  const [device, setDevice] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <DialogContent title="เพิ่มเครื่อง Local Bridge" description="1 เครื่อง = คอมพิวเตอร์ 1 เครื่องที่ต่อกับเครื่อง X-ray">
      <form
        className="grid gap-4 p-5"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError(null);
          try {
            const r = await api<{ bridge: Bridge; pairingCode: string; expiresAt: string }>("/api/bridge/devices", { method: "POST", body: JSON.stringify({ name, device }) });
            onDone({ bridge: r.bridge, code: r.pairingCode, expiresAt: r.expiresAt });
          } catch (err) {
            setError(errMsg(err));
          } finally {
            setBusy(false);
          }
        }}
      >
        <Field label="ชื่อเครื่อง" hint="เช่น ห้อง X-ray 1 หรือ ห้อง Panoramic">
          {(p) => <Input {...p} value={name} onChange={(e) => setName(e.target.value)} autoFocus />}
        </Field>
        <Field label="เครื่อง X-ray ที่ต่ออยู่ (ไม่บังคับ)" hint="เช่น Vatech EzSensor, Carestream CS 8100">
          {(p) => <Input {...p} value={device} onChange={(e) => setDevice(e.target.value)} />}
        </Field>
        {error && <Alert>{error}</Alert>}
        <div className="flex justify-end">
          <Button type="submit" disabled={busy || name.trim().length < 2}>
            {busy ? "กำลังสร้าง…" : "สร้างรหัสจับคู่"}
          </Button>
        </div>
      </form>
    </DialogContent>
  );
}

function PairingDialog({ bridge, code, expiresAt, canDownload, onClose }: { bridge: Pick<Bridge, "name">; code: string; expiresAt: string; canDownload: boolean; onClose: () => void }) {
  return (
    <DialogContent title={`รหัสจับคู่: ${bridge.name}`} description={`ใช้ได้ครั้งเดียว ภายใน ${thaiDate(expiresAt, { hour: "2-digit", minute: "2-digit" })} น.`}>
      <div className="grid gap-4 p-5">
        <p className="rounded-xl bg-navy-50 py-4 text-center font-mono text-4xl font-semibold tracking-[0.35em] text-navy-800 select-all">{code}</p>
        <ol className="list-decimal space-y-1.5 pl-5 text-sm text-ink-700">
          <li>
            บนคอมพิวเตอร์ที่ต่อกับเครื่อง X-ray {canDownload ? "ดาวน์โหลดโปรแกรมจากปุ่ม “ดาวน์โหลดโปรแกรม” ในหน้านี้" : "เปิดไฟล์ dbdente-bridge.exe ที่ได้จากทีม DBD"}
          </li>
          <li>
            คลิกขวาที่ไฟล์ → <b>Run as administrator</b>
          </li>
          <li>ใส่รหัส 6 หลักด้านบน — โปรแกรมจะติดตั้งให้ทำงานเองทุกครั้งที่เปิดเครื่อง</li>
          <li>กลับมาที่หน้านี้ กด “ตั้งค่า” เพื่อเลือกโฟลเดอร์ที่โปรแกรมเครื่อง X-ray export ไฟล์ หรือเปิดรับ DICOM</li>
        </ol>
        <p className="text-xs text-ink-500">ย้ายไปเครื่องใหม่: กด “จับคู่เครื่องใหม่” เพื่อรับรหัสใหม่ — เครื่องเดิมจะใช้ไม่ได้เมื่อเครื่องใหม่จับคู่สำเร็จ</p>
        <div className="flex justify-end">
          <Button onClick={onClose}>เสร็จแล้ว</Button>
        </div>
      </div>
    </DialogContent>
  );
}

function ConfigDialog({ bridge, onDone }: { bridge: Bridge; onDone: () => void }) {
  const [name, setName] = useState(bridge.name);
  const [device, setDevice] = useState(bridge.device);
  const [cfg, setCfg] = useState<BridgeConfig>(() => structuredClone(bridge.config));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ message: string; field?: string } | null>(null);
  const setFolder = (i: number, patch: Partial<BridgeConfig["watchFolders"][number]>) =>
    setCfg({ ...cfg, watchFolders: cfg.watchFolders.map((f, k) => (k === i ? { ...f, ...patch } : f)) });

  async function save(active?: false) {
    setBusy(true);
    setError(null);
    try {
      await api(`/api/bridge/devices/${bridge.id}`, { method: "PUT", body: JSON.stringify({ name, device, config: cfg, active }) });
      toast(active === false ? "ปิดใช้งานเครื่องแล้ว" : "บันทึกแล้ว — เครื่องจะใช้ค่าใหม่ภายใน 30 วินาที");
      onDone();
    } catch (e) {
      setError({ message: errMsg(e), field: e instanceof ApiError && typeof e.body.field === "string" ? e.body.field : undefined });
    } finally {
      setBusy(false);
    }
  }

  return (
    <DialogContent title={`ตั้งค่า: ${bridge.name}`} description="ตั้งจากที่นี่ได้เลย ไม่ต้องไปที่เครื่องคอมพิวเตอร์" className="max-w-2xl">
      <form
        className="grid min-h-0 gap-5 overflow-y-auto p-5"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="ชื่อเครื่อง">{(p) => <Input {...p} value={name} onChange={(e) => setName(e.target.value)} />}</Field>
          <Field label="เครื่อง X-ray">{(p) => <Input {...p} value={device} onChange={(e) => setDevice(e.target.value)} />}</Field>
        </div>

        <section className="grid gap-2">
          <h3 className="font-medium text-ink-800">โฟลเดอร์ที่โปรแกรมเครื่อง X-ray export ไฟล์</h3>
          <p className="text-xs text-ink-500">
            รับ DICOM, JPG, PNG, TIFF (รวมโฟลเดอร์ย่อย) · ส่งเฉพาะไฟล์ใหม่หลังเพิ่มโฟลเดอร์ · ไม่ลบหรือย้ายไฟล์ต้นฉบับ · ตั้งชื่อไฟล์ให้มี HN (เช่น HN000123_PA.jpg) ระบบจะจับคู่ผู้ป่วยให้เอง
          </p>
          {cfg.watchFolders.map((f, i) => (
            <div key={i} className="flex flex-wrap gap-2">
              <Input
                className="min-w-56 flex-1 font-mono"
                value={f.path}
                placeholder="C:\EzDent-i\Export"
                aria-label={`โฟลเดอร์ที่ ${i + 1}`}
                onChange={(e) => setFolder(i, { path: e.target.value })}
              />
              <Select className="w-48" value={f.modality} aria-label="ชนิดภาพ" onChange={(e) => setFolder(i, { modality: e.target.value })}>
                {Object.entries(BRIDGE_MODALITY).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </Select>
              <Button
                variant="ghost"
                size="icon"
                aria-label={`ลบโฟลเดอร์ ${f.path}`}
                onClick={() => setCfg({ ...cfg, watchFolders: cfg.watchFolders.filter((_, k) => k !== i) })}
              >
                <Trash2 />
              </Button>
            </div>
          ))}
          {error?.field === "watchFolders" && <p className="text-xs text-danger">{error.message}</p>}
          <Button
            variant="secondary"
            size="sm"
            className="justify-self-start"
            disabled={cfg.watchFolders.length >= 10}
            onClick={() => setCfg({ ...cfg, watchFolders: [...cfg.watchFolders, { path: "", modality: "IO" }] })}
          >
            <Plus />
            เพิ่มโฟลเดอร์
          </Button>
        </section>

        <section className="grid gap-3">
          <label className="flex items-start gap-3">
            <input
              type="checkbox"
              className="mt-1 size-4 accent-navy-700"
              checked={cfg.dicom.enabled}
              onChange={(e) => setCfg({ ...cfg, dicom: { ...cfg.dicom, enabled: e.target.checked } })}
            />
            <span>
              <span className="block font-medium text-ink-800">รับ DICOM ทางเครือข่าย (C-STORE)</span>
              <span className="text-xs text-ink-500">สำหรับเครื่อง Panoramic / CBCT ที่ตั้ง “ส่งเข้า PACS” ได้</span>
            </span>
          </label>
          {cfg.dicom.enabled && (
            <div className="grid gap-3 pl-7 sm:grid-cols-2">
              <Field label="AE Title" error={error?.field === "aeTitle" ? error.message : null}>
                {(p) => <Input {...p} className="font-mono" value={cfg.dicom.aeTitle} onChange={(e) => setCfg({ ...cfg, dicom: { ...cfg.dicom, aeTitle: e.target.value.toUpperCase() } })} />}
              </Field>
              <Field label="พอร์ต" error={error?.field === "port" ? error.message : null}>
                {(p) => <Input {...p} className="font-mono" inputMode="numeric" value={cfg.dicom.port} onChange={(e) => setCfg({ ...cfg, dicom: { ...cfg.dicom, port: Number(e.target.value.replace(/\D/g, "")) || 0 } })} />}
              </Field>
              <p className="text-xs text-ink-500 sm:col-span-2">
                ตั้งปลายทางในเครื่อง X-ray: AE Title <b className="font-mono">{cfg.dicom.aeTitle}</b> · IP ของคอมพิวเตอร์ {bridge.hostname ? <b className="font-mono">{bridge.hostname}</b> : "ที่ติดตั้ง Bridge"} · พอร์ต{" "}
                <b className="font-mono">{cfg.dicom.port}</b> (อาจต้องอนุญาตพอร์ตนี้ใน Windows Firewall)
              </p>
            </div>
          )}
        </section>

        {error && !error.field && <Alert>{error.message}</Alert>}
        <div className="flex flex-wrap justify-between gap-2 border-t border-ink-100 pt-4">
          <Button variant="ghost" className="text-danger" disabled={busy} onClick={() => void save(false)}>
            ปิดใช้งานเครื่องนี้
          </Button>
          <Button type="submit" disabled={busy || name.trim().length < 2}>
            {busy ? "กำลังบันทึก…" : "บันทึก"}
          </Button>
        </div>
      </form>
    </DialogContent>
  );
}

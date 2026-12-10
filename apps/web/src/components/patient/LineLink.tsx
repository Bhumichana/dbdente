"use client";

import { MessageCircle, RefreshCw, Send, Unlink } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Alert, Skeleton } from "@/components/ui/feedback";
import { toast } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { useSocketEvent } from "@/lib/realtime";
import type { Patient, Role } from "@/lib/types";

type LinkCode = { code: string; expiresAt: string; url: string; qrSvg: string; basicId: string; displayName?: string };

const LINE_GREEN = "bg-[#06c755]";
const fmtDate = (iso: string) => new Date(iso).toLocaleDateString("th-TH", { day: "numeric", month: "short", year: "numeric" });

/** ป้าย LINE ที่หัวแฟ้ม: ผูกแล้ว (เขียว) / ปุ่มผูก — กดเปิดหน้าต่าง QR หรือจัดการการผูก */
export function LineLink({ patient, role, onChange }: { patient: Patient; role?: Role; onChange: (p: Partial<Patient>) => void }) {
  const [open, setOpen] = useState(false);
  const canManage = role === "owner" || role === "receptionist" || role === "assistant";
  const linked = !!patient.lineUserId;
  if (!linked && !canManage) return null;

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <button
        type="button"
        disabled={!canManage}
        onClick={() => setOpen(true)}
        className={
          linked
            ? "flex items-center gap-1 rounded-full bg-[#06c755]/12 px-2 py-px text-xs font-medium text-[#05a648] ring-1 ring-[#06c755]/30 enabled:hover:bg-[#06c755]/20"
            : "flex items-center gap-1 rounded-full bg-white px-2 py-px text-xs font-medium text-ink-600 ring-1 ring-ink-200 hover:text-navy-700 hover:ring-navy-300"
        }
        title={linked ? `ผูก LINE แล้ว${patient.lineLinkedAt ? ` เมื่อ ${fmtDate(patient.lineLinkedAt)}` : ""}` : "ผูก LINE เพื่อรับแจ้งเตือนนัด"}
      >
        <MessageCircle className="size-3.5" />
        {linked ? "LINE" : "ผูก LINE"}
      </button>
      {open && (
        <DialogContent title={linked ? "LINE ของผู้ป่วย" : "ผูก LINE รับแจ้งเตือนนัด"} description={patient.fullName}>
          {linked ? <Linked patient={patient} role={role} onUnlinked={() => (onChange({ lineUserId: undefined, lineLinkedAt: undefined }), setOpen(false))} /> : <LinkQr patient={patient} onLinked={(p) => (onChange(p), setOpen(false))} />}
        </DialogContent>
      )}
    </Dialog>
  );
}

function LinkQr({ patient, onLinked }: { patient: Patient; onLinked: (p: Partial<Patient>) => void }) {
  const [link, setLink] = useState<LinkCode | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    let live = true;
    api<LinkCode>(`/api/patients/${patient.id}/line/link`, { method: "POST" })
      .then((l) => live && setLink(l))
      .catch((e: Error) => live && setErr(e.message));
    return () => {
      live = false;
    };
  }, [patient.id, nonce]);
  const request = () => {
    setErr(null);
    setLink(null);
    setNonce((n) => n + 1);
  };
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const check = useCallback(
    () =>
      api<Patient>(`/api/patients/${patient.id}`).then((p) => {
        if (p.lineUserId) {
          toast("ผูก LINE สำเร็จ");
          onLinked({ lineUserId: p.lineUserId, lineLinkedAt: p.lineLinkedAt });
        }
      }),
    [patient.id, onLinked],
  );
  useSocketEvent<{ patientId: string }>("line:changed", (e) => e.patientId === patient.id && void check(), check);

  if (err) return <Alert className="m-5 mt-3">{err}</Alert>;
  if (!link) return <Skeleton className="m-5 mt-3 h-72" />;
  const left = Math.max(0, Math.floor((Date.parse(link.expiresAt) - now) / 1000));
  const expired = left === 0;

  return (
    <div className="grid gap-4 overflow-y-auto px-5 pt-3 pb-5">
      <div className="mx-auto grid justify-items-center gap-2">
        <div className={`size-60 rounded-2xl [&_svg]:size-full border border-ink-200 bg-white p-2 ${expired ? "opacity-20" : ""}`} aria-label="QR ผูก LINE" dangerouslySetInnerHTML={{ __html: link.qrSvg }} />
        <p className="text-sm text-ink-600">
          รหัส <span className="font-mono text-lg font-semibold tracking-[0.2em] text-navy-800">{link.code}</span>
        </p>
        <p className={`text-xs tabular-nums ${left < 120 ? "text-danger" : "text-ink-500"}`}>
          {expired ? "รหัสหมดอายุแล้ว" : `หมดอายุใน ${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")} นาที`}
        </p>
      </div>
      <ol className="grid list-decimal gap-1 rounded-xl bg-navy-50/60 py-3 pr-4 pl-8 text-sm text-ink-700">
        <li>ให้ผู้ป่วยสแกน QR ด้วยกล้องมือถือหรือ LINE</li>
        <li>
          เพิ่มเพื่อน <b>{link.displayName ?? link.basicId}</b> (ถ้ายังไม่ได้เพิ่ม)
        </li>
        <li>กด “ส่ง” ข้อความที่เตรียมไว้ — หน้าต่างนี้จะปิดเองเมื่อผูกสำเร็จ</li>
      </ol>
      <p className="text-xs text-ink-500">
        ไม่สะดวกสแกน: ให้ผู้ป่วยแอด <span className="font-mono">{link.basicId}</span> แล้วพิมพ์รหัส 6 หลักนี้ส่งในแชท · การผูกนับเป็นความยินยอมรับข้อความจากคลินิก
      </p>
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={request}>
          <RefreshCw className="size-4" />
          ขอรหัสใหม่
        </Button>
      </div>
    </div>
  );
}

function Linked({ patient, role, onUnlinked }: { patient: Patient; role?: Role; onUnlinked: () => void }) {
  const [busy, setBusy] = useState(false);
  return (
    <div className="grid gap-4 px-5 pt-3 pb-5">
      <div className="flex items-center gap-3 rounded-xl border border-[#06c755]/30 bg-[#06c755]/8 p-3">
        <span className={`flex size-10 items-center justify-center rounded-full text-white ${LINE_GREEN}`}>
          <MessageCircle className="size-5" />
        </span>
        <div className="text-sm">
          <p className="font-medium text-ink-900">ผูก LINE แล้ว</p>
          <p className="text-ink-500">{patient.lineLinkedAt ? `ตั้งแต่ ${fmtDate(patient.lineLinkedAt)}` : ""} · รับข้อความนัดหมายและใบเสร็จตามที่คลินิกตั้งไว้</p>
        </div>
      </div>
      <p className="text-xs text-ink-500">ผู้ป่วยยกเลิกเองได้โดยพิมพ์ “ยกเลิก” ในแชท หรือบล็อก OA</p>
      <div className="flex flex-wrap justify-end gap-2">
        <Button
          variant="ghost"
          className="text-danger hover:bg-danger-soft"
          disabled={busy}
          onClick={async () => {
            if (!confirm("ยกเลิกการผูก LINE ของผู้ป่วยรายนี้? — จะไม่ส่งข้อความถึงผู้ป่วยอีก")) return;
            setBusy(true);
            try {
              await api(`/api/patients/${patient.id}/line`, { method: "DELETE" });
              toast("ยกเลิกการผูก LINE แล้ว");
              onUnlinked();
            } catch (e) {
              toast((e as Error).message, "error");
            } finally {
              setBusy(false);
            }
          }}
        >
          <Unlink className="size-4" />
          ยกเลิกการผูก
        </Button>
        {(role === "owner" || role === "receptionist") && (
          <Button
            variant="secondary"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await api(`/api/patients/${patient.id}/line/test`, { method: "POST" });
                toast("ส่งข้อความทดสอบแล้ว");
              } catch (e) {
                toast((e as Error).message, "error");
              } finally {
                setBusy(false);
              }
            }}
          >
            <Send className="size-4" />
            ส่งข้อความทดสอบ
          </Button>
        )}
      </div>
    </div>
  );
}

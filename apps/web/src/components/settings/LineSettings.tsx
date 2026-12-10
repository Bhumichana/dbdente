"use client";

import { BellRing, Copy, Link2, MessageCircle, Send, Unplug } from "lucide-react";
import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Alert, Skeleton } from "@/components/ui/feedback";
import { Field, Input } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";
import { api } from "@/lib/api";

type Notify = { reminder: boolean; confirm: boolean; change: boolean; receipt: boolean };
export type LineSettingsData = {
  connected: boolean;
  webhookUrl: string;
  basicId?: string;
  displayName?: string;
  pictureUrl?: string;
  reminderTime: string;
  notify: Notify;
  linkedPatients: number;
  updatedAt?: string;
};

const OPTIONS: { key: keyof Notify; label: string; hint: string }[] = [
  { key: "reminder", label: "เตือนก่อนวันนัด", hint: "ส่งวันก่อนนัด ตามเวลาที่ตั้งด้านล่าง" },
  { key: "confirm", label: "ยืนยันเมื่อสร้างนัด", hint: "ส่งทันทีที่ลงนัด (นัดพรุ่งนี้จะนับเป็นการเตือนแล้ว)" },
  { key: "change", label: "แจ้งเมื่อเลื่อน/ยกเลิกนัด", hint: "เฉพาะเมื่อวันหรือเวลาเปลี่ยน" },
  { key: "receipt", label: "ส่งใบเสร็จหลังชำระเงิน", hint: "ลิงก์เปิดดูใบเสร็จได้โดยไม่ต้องเข้าระบบ" },
];

/** LINE OA ของคลินิก: เชื่อม channel · เลือกข้อความที่ส่ง · เวลาเตือนนัด */
export function LineSettings() {
  const [data, setData] = useState<LineSettingsData | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [cred, setCred] = useState({ secret: "", token: "" });
  const [editCred, setEditCred] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<LineSettingsData>("/api/settings/line")
      .then(setData)
      .catch((e) => setErr(e.message));
  }, []);

  async function put(body: Record<string, unknown>, okMsg: string) {
    setBusy(true);
    setErr(null);
    try {
      const d = await api<LineSettingsData>("/api/settings/line", { method: "PUT", body: JSON.stringify(body) });
      setData(d);
      setCred({ secret: "", token: "" });
      setEditCred(false);
      toast(okMsg);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (!data) return err ? <Alert>{err}</Alert> : <Skeleton className="h-64" />;
  const showCred = !data.connected || editCred;

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_380px]">
      <div className="grid content-start gap-5">
        <Card>
          <CardHeader
            icon={MessageCircle}
            title="เชื่อม LINE Official Account"
            description="ใช้ OA ของคลินิกเอง · ข้อความส่งในชื่อคลินิก และนับโควตาของ OA นั้น"
            actions={
              data.connected ? <Badge tone="success">เชื่อมแล้ว</Badge> : <Badge tone="warning">ยังไม่เชื่อม</Badge>
            }
          />
          <div className="grid gap-4 p-5">
            {data.connected && (
              <div className="flex flex-wrap items-center gap-3 rounded-xl border border-navy-100 bg-navy-50/40 p-3">
                {data.pictureUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={data.pictureUrl} alt="" className="size-11 rounded-full border border-white object-cover" />
                ) : (
                  <span className="flex size-11 items-center justify-center rounded-full bg-[#06c755] text-white">
                    <MessageCircle className="size-5" />
                  </span>
                )}
                <div className="min-w-0 flex-1">
                  <p className="font-medium text-ink-900">{data.displayName ?? "LINE OA"}</p>
                  <p className="font-mono text-sm text-ink-500">{data.basicId}</p>
                </div>
                <div className="text-right text-sm">
                  <span className="block text-lg font-semibold text-navy-800 tabular-nums">{data.linkedPatients.toLocaleString("th-TH")}</span>
                  <span className="text-ink-500">ผู้ป่วยที่ผูกแล้ว</span>
                </div>
              </div>
            )}

            {showCred ? (
              <form
                className="grid gap-3"
                noValidate
                onSubmit={(e) => {
                  e.preventDefault();
                  const body: Record<string, string> = {};
                  if (cred.secret.trim()) body.channelSecret = cred.secret.trim();
                  if (cred.token.trim()) body.accessToken = cred.token.trim();
                  void put(body, data.connected ? "อัปเดตการเชื่อมต่อแล้ว" : "เชื่อม LINE OA แล้ว");
                }}
              >
                <Field label="Channel secret" hint="LINE Developers → channel → Basic settings">
                  {(p) => <Input {...p} value={cred.secret} onChange={(e) => setCred({ ...cred, secret: e.target.value })} autoComplete="off" spellCheck={false} className="font-mono" placeholder={data.connected ? "เว้นว่าง = ใช้ค่าเดิม" : "32 ตัวอักษร"} />}
                </Field>
                <Field label="Channel access token (long-lived)" hint="LINE Developers → channel → Messaging API → Issue">
                  {(p) => <Input {...p} type="password" value={cred.token} onChange={(e) => setCred({ ...cred, token: e.target.value })} autoComplete="off" className="font-mono" placeholder={data.connected ? "เว้นว่าง = ใช้ค่าเดิม" : ""} />}
                </Field>
                <p className="text-xs text-ink-500">ระบบจะตรวจกับ LINE ก่อนบันทึก · token เก็บแบบเข้ารหัส และไม่แสดงกลับมาอีก</p>
                <div className="flex justify-end gap-2">
                  {data.connected && (
                    <Button type="button" variant="ghost" onClick={() => setEditCred(false)}>
                      ยกเลิก
                    </Button>
                  )}
                  <Button type="submit" disabled={busy || (!data.connected && (!cred.secret.trim() || !cred.token.trim())) || (data.connected && !cred.secret.trim() && !cred.token.trim())}>
                    <Link2 className="size-4" />
                    {busy ? "กำลังตรวจ…" : data.connected ? "บันทึก" : "เชื่อม LINE OA"}
                  </Button>
                </div>
              </form>
            ) : (
              <div className="flex flex-wrap justify-end gap-2">
                <Button
                  variant="ghost"
                  className="text-danger hover:bg-danger-soft"
                  disabled={busy}
                  onClick={async () => {
                    if (!confirm("ยกเลิกการเชื่อม LINE OA? — หยุดส่งข้อความทั้งหมด (ข้อมูลการผูกของผู้ป่วยยังอยู่ เชื่อม OA เดิมกลับมาได้)")) return;
                    try {
                      setData(await api<LineSettingsData>("/api/settings/line", { method: "DELETE" }));
                      toast("ยกเลิกการเชื่อมแล้ว");
                    } catch (e) {
                      setErr((e as Error).message);
                    }
                  }}
                >
                  <Unplug className="size-4" />
                  ยกเลิกการเชื่อม
                </Button>
                <Button variant="secondary" onClick={() => setEditCred(true)}>
                  เปลี่ยน secret / token
                </Button>
              </div>
            )}
            {err && <Alert>{err}</Alert>}
          </div>
        </Card>

        {data.connected && <NotifyCard data={data} busy={busy} onSave={(b) => put(b, "บันทึกการแจ้งเตือนแล้ว")} />}
      </div>

      <Card className="min-w-0 self-start">
        <CardHeader icon={Link2} title="ขั้นตอนตั้งค่าใน LINE" />
        <ol className="grid list-decimal gap-3 py-4 [&>li]:min-w-0 pr-5 pl-10 text-sm text-ink-700 marker:font-semibold marker:text-navy-700">
          <li>
            สร้าง/เปิด LINE OA ของคลินิก แล้วเปิดใช้ <b>Messaging API</b> ใน LINE Official Account Manager
          </li>
          <li>ที่ LINE Developers คัดลอก Channel secret และออก Channel access token มาวางทางซ้าย</li>
          <li>
            ตั้ง <b>Webhook URL</b> เป็นค่านี้ แล้วเปิด “Use webhook”
            <span className="mt-1.5 flex items-center gap-1 rounded-lg border border-ink-200 bg-ink-50 p-1.5 pl-2.5">
              <code className="min-w-0 flex-1 truncate font-mono text-xs" title={data.webhookUrl}>
                {data.webhookUrl}
              </code>
              <Button
                size="sm"
                variant="ghost"
                aria-label="คัดลอก Webhook URL"
                onClick={() => navigator.clipboard.writeText(data.webhookUrl).then(() => toast("คัดลอกแล้ว"))}
              >
                <Copy className="size-4" />
              </Button>
            </span>
          </li>
          <li>ใน OA Manager ปิด “ข้อความตอบกลับอัตโนมัติ” ที่ไม่ต้องการ (แชทกับผู้ป่วยยังใช้ได้ตามปกติ)</li>
          <li>ผูกผู้ป่วยที่แฟ้มผู้ป่วย → ปุ่ม “ผูก LINE” → ให้ผู้ป่วยสแกน QR แล้วกดส่งข้อความ</li>
        </ol>
        <p className="border-t border-navy-50 px-5 py-3 text-xs text-ink-500">
          การผูกบัญชีนับเป็นความยินยอมรับข้อความ · ผู้ป่วยพิมพ์ “ยกเลิก” หรือบล็อก OA เพื่อหยุดรับได้ทุกเมื่อ
        </p>
      </Card>
    </div>
  );
}

function NotifyCard({ data, busy, onSave }: { data: LineSettingsData; busy: boolean; onSave: (b: Record<string, unknown>) => void }) {
  const [notify, setNotify] = useState(data.notify);
  const [time, setTime] = useState(data.reminderTime);
  const [sending, setSending] = useState(false);
  const dirty = JSON.stringify(notify) !== JSON.stringify(data.notify) || time !== data.reminderTime;
  const timeOk = /^\d{2}:\d{2}$/.test(time) && time >= "06:00" && time < "20:00";

  return (
    <Card>
      <CardHeader icon={BellRing} title="ข้อความที่ส่งถึงผู้ป่วย" description="ส่งเฉพาะผู้ป่วยที่ผูก LINE แล้ว" />
      <div className="grid gap-4 p-5">
        <div className="grid gap-2 sm:grid-cols-2">
          {OPTIONS.map((o) => (
            <label key={o.key} className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-ink-200 p-3 has-checked:border-navy-300 has-checked:bg-navy-50/50">
              <input type="checkbox" className="mt-0.5 size-4 accent-navy-700" checked={notify[o.key]} onChange={(e) => setNotify({ ...notify, [o.key]: e.target.checked })} />
              <span className="text-sm">
                <span className="font-medium text-ink-900">{o.label}</span>
                <span className="block text-xs text-ink-500">{o.hint}</span>
              </span>
            </label>
          ))}
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <Field label="เวลาส่งเตือนนัด (วันก่อนนัด)" hint="06:00–19:55 · หลัง 20:00 ไม่ส่ง" error={timeOk ? null : "ต้องอยู่ระหว่าง 06:00–19:55"} className="w-56">
            {(p) => <Input {...p} type="time" step={300} value={time} disabled={!notify.reminder} onChange={(e) => setTime(e.target.value)} className="font-mono" />}
          </Field>
          <div className="ml-auto flex flex-wrap gap-2 pb-6">
            <Button
              variant="secondary"
              disabled={sending || dirty || !data.notify.reminder}
              title="ส่งเตือนนัดของวันพรุ่งนี้ที่ยังไม่ได้เตือน ทันที"
              onClick={async () => {
                setSending(true);
                try {
                  const r = await api<{ sent: number; failed: number }>("/api/settings/line/remind-now", { method: "POST" });
                  toast(r.sent || r.failed ? `ส่งเตือนนัดพรุ่งนี้ ${r.sent} ราย${r.failed ? ` · ไม่สำเร็จ ${r.failed}` : ""}` : "ไม่มีนัดพรุ่งนี้ที่ต้องเตือน", r.failed ? "error" : "success");
                } catch (e) {
                  toast((e as Error).message, "error");
                } finally {
                  setSending(false);
                }
              }}
            >
              <Send className="size-4" />
              {sending ? "กำลังส่ง…" : "ส่งเตือนพรุ่งนี้ตอนนี้"}
            </Button>
            <Button disabled={busy || !dirty || !timeOk} onClick={() => onSave({ notify, reminderTime: time })}>
              บันทึก
            </Button>
          </div>
        </div>
      </div>
    </Card>
  );
}

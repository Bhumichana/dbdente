"use client";

import { CreditCard, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Alert } from "@/components/ui/feedback";
import { Input, Select } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import type { Branch, EdcTerminal } from "@/lib/types";
import type { SetData } from "./SettingsPage";

/** แถวในฟอร์ม: ค่าธรรมเนียมเป็นข้อความ % ("1.60") */
type Row = { id?: string; branchId: string; name: string; bank: string; tid: string; credit: string; debit: string; active: boolean };
const toRow = (t: EdcTerminal): Row => ({
  id: t.id,
  branchId: t.branchId ?? "",
  name: t.name,
  bank: t.bank,
  tid: t.tid ?? "",
  credit: (t.mdrCredit / 100).toFixed(2),
  debit: (t.mdrDebit / 100).toFixed(2),
  active: t.active !== false,
});
const pct = (v: string) => {
  const n = Number(v);
  return v.trim() !== "" && Number.isFinite(n) && n >= 0 && n <= 10 ? Math.round(n * 100) : null;
};

/** เครื่องรูดบัตร (EDC): ชื่อ ธนาคาร ค่าธรรมเนียม — ใช้ตอนรับชำระด้วยบัตรและกระทบยอดตอนปิดยอด */
export function EdcSettings({ terminals, branches, setData }: { terminals: EdcTerminal[]; branches: Branch[]; setData: SetData }) {
  const multi = branches.length > 1;
  const mainId = branches.find((b) => b.main)?.id ?? "";
  const [rows, setRows] = useState<Row[]>(() => terminals.map(toRow));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const dirty = JSON.stringify(rows) !== JSON.stringify(terminals.map(toRow));
  const bad = rows.some((r) => r.name.trim().length < 2 || !r.bank.trim() || pct(r.credit) === null || pct(r.debit) === null);
  const set = (i: number, patch: Partial<Row>) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  async function save() {
    setBusy(true);
    setErr(null);
    try {
      const body = rows.map((r) => ({ id: r.id, branchId: r.branchId || mainId, name: r.name, bank: r.bank, tid: r.tid, mdrCredit: pct(r.credit), mdrDebit: pct(r.debit), active: r.active }));
      const out = await api<EdcTerminal[]>("/api/settings/edc", { method: "PUT", body: JSON.stringify({ terminals: body }) });
      setData((d) => d && { ...d, clinic: { ...d.clinic, edcTerminals: out } });
      setRows(out.map(toRow));
      toast("บันทึกเครื่อง EDC แล้ว");
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="lg:col-span-2">
      <CardHeader
        title={
          <span className="flex items-center gap-2">
            <CreditCard className="size-5 text-navy-600" />
            เครื่องรูดบัตร (EDC)
          </span>
        }
        description="ตอนรับชำระด้วยบัตรจะให้เลือกเครื่อง และกรอกเลขท้าย/รหัสอนุมัติจากสลิป · ปิดยอดจะเทียบกับสลิป settlement ของแต่ละเครื่อง · ค่าธรรมเนียมดูจากสัญญากับธนาคาร"
      />
      <div className="grid gap-3 p-4">
        {rows.length === 0 && <p className="text-sm text-ink-500">ยังไม่ได้เพิ่มเครื่อง — รับบัตรได้โดยไม่ต้องเลือกเครื่อง (ไม่คิดค่าธรรมเนียม)</p>}
        {rows.map((r, i) => (
          <div key={r.id ?? `new${i}`} className={cn(
              "grid items-end gap-2 rounded-lg border border-ink-200 p-3",
              multi
                ? "sm:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,0.9fr)_90px_90px_auto]"
                : "sm:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,0.9fr)_90px_90px_auto]",
            )}
          >
            {multi && (
              <label className="grid gap-1 text-xs text-ink-600">
                สาขา
                <Select value={r.branchId || mainId} onChange={(e) => set(i, { branchId: e.target.value })}>
                  {branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </Select>
              </label>
            )}
            <label className="grid gap-1 text-xs text-ink-600">
              ชื่อเครื่อง
              <Input value={r.name} maxLength={60} placeholder="เช่น KBank เคาน์เตอร์" onChange={(e) => set(i, { name: e.target.value })} aria-invalid={r.name.trim().length < 2 || undefined} />
            </label>
            <label className="grid gap-1 text-xs text-ink-600">
              ธนาคาร
              <Input value={r.bank} maxLength={40} placeholder="เช่น กสิกรไทย" onChange={(e) => set(i, { bank: e.target.value })} aria-invalid={!r.bank.trim() || undefined} />
            </label>
            <label className="grid gap-1 text-xs text-ink-600">
              Terminal ID
              <Input value={r.tid} maxLength={20} placeholder="(ถ้ามี)" className="font-mono" onChange={(e) => set(i, { tid: e.target.value })} />
            </label>
            <label className="grid gap-1 text-xs text-ink-600">
              เครดิต %
              <Input value={r.credit} inputMode="decimal" className="text-right font-mono" onChange={(e) => set(i, { credit: e.target.value })} aria-invalid={pct(r.credit) === null || undefined} />
            </label>
            <label className="grid gap-1 text-xs text-ink-600">
              เดบิต %
              <Input value={r.debit} inputMode="decimal" className="text-right font-mono" onChange={(e) => set(i, { debit: e.target.value })} aria-invalid={pct(r.debit) === null || undefined} />
            </label>
            <div className="flex items-center gap-2 pb-1.5">
              <label className="flex items-center gap-1.5 text-xs">
                <input type="checkbox" className="size-4 accent-navy-700" checked={r.active} onChange={(e) => set(i, { active: e.target.checked })} />
                ใช้งาน
              </label>
              <Button size="sm" variant="ghost" aria-label={`ลบ ${r.name || "เครื่องนี้"}`} onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}>
                <Trash2 />
              </Button>
            </div>
          </div>
        ))}
        <p className="text-xs text-ink-500">ลบเครื่องที่เคยมีรายการรูดแล้ว ระบบจะเก็บไว้แบบปิดใช้งาน เพื่อให้ใบเสร็จเก่ายังอ้างอิงได้</p>
        {err && <Alert>{err}</Alert>}
        <div className="flex justify-between gap-2">
          <Button
            variant="secondary"
            size="sm"
            disabled={rows.length >= 20}
            onClick={() => setRows((rs) => [...rs, { branchId: "", name: "", bank: "", tid: "", credit: "1.60", debit: "0.55", active: true }])}
          >
            <Plus />
            เพิ่มเครื่อง
          </Button>
          <Button disabled={busy || !dirty || bad} onClick={save}>
            {busy ? "กำลังบันทึก…" : "บันทึกเครื่อง EDC"}
          </Button>
        </div>
      </div>
    </Card>
  );
}

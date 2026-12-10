"use client";

import { BadgeCheck, CalendarClock, CheckCheck, ClipboardList, FilePenLine, FileText, Printer, Sparkles, Stethoscope, Tablet, Trash2, Undo2, Wallet, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { MoneyInput, ProcedurePicker, TeethInput } from "@/components/billing/inputs";
import { CreatePlanDialog, DepositDialog } from "@/components/finance/PlanParts";
import { Badge } from "@/components/ui/badge";
import { Button, buttonClass } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { StatCard } from "@/components/ui/stat-card";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Alert, EmptyState, Skeleton } from "@/components/ui/feedback";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";
import { api, ApiError } from "@/lib/api";
import { useClinicRefs } from "@/lib/clinic";
import { cn } from "@/lib/cn";
import { thaiDate, todayTH } from "@/lib/format";
import { baht } from "@/lib/money";
import { useSocketEvent } from "@/lib/realtime";
import {
  SIGNER_RELATION,
  TREATMENT_STATUS,
  type ProcedureItem,
  type Role,
  type TreatmentPlan,
  type TreatmentPlanItem,
} from "@/lib/types";

const lineTotal = (i: Pick<TreatmentPlanItem, "qty" | "unitPrice" | "discount">) => i.qty * i.unitPrice - i.discount;
const byVisit = (items: TreatmentPlanItem[]) => {
  const groups = new Map<number, TreatmentPlanItem[]>();
  for (const i of [...items].sort((a, b) => a.visit - b.visit)) groups.set(i.visit, [...(groups.get(i.visit) ?? []), i]);
  return [...groups.entries()];
};
const errMsg = (e: unknown) => (e as ApiError).message || "ทำรายการไม่สำเร็จ";

/** แท็บแผนการรักษาในแฟ้มผู้ป่วย */
export function TreatmentPlans({ patientId, role, onChartChanged }: { patientId: string; role: Role; onChartChanged: () => void }) {
  const doctor = role === "owner" || role === "dentist";
  const [plans, setPlans] = useState<TreatmentPlan[] | null>(null);
  const [procedures, setProcedures] = useState<ProcedureItem[]>([]);
  const [busy, setBusy] = useState(false);
  const [showHistory, setShowHistory] = useState(false);

  const load = useCallback(() => {
    api<TreatmentPlan[]>(`/api/patients/${patientId}/treatment-plans`).then(setPlans);
  }, [patientId]);
  useEffect(() => {
    load();
    api<ProcedureItem[]>("/api/procedures").then(setProcedures);
  }, [load]);
  useSocketEvent<{ patientId: string; chart?: boolean }>(
    "treatment:changed",
    (e) => {
      if (e.patientId !== patientId) return;
      load();
      if (e.chart) onChartChanged();
    },
    load,
  );

  async function create() {
    setBusy(true);
    try {
      const p = await api<TreatmentPlan>(`/api/patients/${patientId}/treatment-plans`, { method: "POST", body: JSON.stringify({ fromChart: true }) });
      toast(p.items.length ? `สร้าง ${p.quoteNo} จากผังฟัน ${p.items.length} รายการ` : `สร้าง ${p.quoteNo} แล้ว — เพิ่มหัตถการได้เลย`);
      load();
    } catch (e) {
      toast(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  if (!plans) return <Skeleton className="m-6 h-48" />;
  const active = plans.filter((p) => p.status === "draft" || p.status === "accepted");
  const history = plans.filter((p) => p.status === "completed" || p.status === "cancelled");
  // ตัวเลขงาน/เงินนับเฉพาะแผนที่ผู้ป่วยตกลงแล้ว (ร่างยังเปลี่ยนได้)
  const accepted = active.filter((p) => p.status === "accepted");
  const sum = (f: (p: TreatmentPlan) => number) => accepted.reduce((s, p) => s + f(p), 0);
  const drafts = active.length - accepted.length;
  const itemCount = sum((p) => p.items.length);
  const paidSum = sum((p) => p.paidTotal);

  return (
    <div className="mx-auto grid w-full max-w-5xl gap-4 p-4 sm:p-6">
      <div className="flex flex-wrap items-center gap-3">
        <span className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-navy-100 text-navy-700">
          <ClipboardList className="size-6" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-lg font-bold text-navy-950">แผนการรักษาและใบเสนอราคา</h2>
          <p className="text-sm text-ink-500">วางแผนเป็นครั้ง ๆ · ผู้ป่วยเซ็นรับบนแท็บเล็ต · กด “ทำเสร็จ” แล้วรายการเข้าบิลของวันนั้นเอง</p>
        </div>
        {doctor && (
          <Button onClick={create} disabled={busy}>
            <Sparkles />
            สร้างแผนจากผังฟัน
          </Button>
        )}
      </div>

      {active.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-3">
          <StatCard
            compact
            icon={FileText}
            tone="blue"
            label="แผนที่ใช้อยู่"
            value={active.length}
            unit="แผน"
            note={drafts ? `${drafts} แผนรอผู้ป่วยตกลง` : "ผู้ป่วยตกลงครบทุกแผน"}
          />
          <StatCard
            compact
            icon={Stethoscope}
            tone={accepted.length ? "violet" : "gray"}
            label="ทำแล้ว (แผนที่ตกลงแล้ว)"
            value={accepted.length ? `${sum((p) => p.doneCount)}/${itemCount}` : "—"}
            unit={accepted.length ? "รายการ" : undefined}
            note={accepted.length ? `฿${baht(sum((p) => p.doneTotal))} จาก ฿${baht(sum((p) => p.total))}` : "ยังไม่มีแผนที่ผู้ป่วยตกลง"}
          />
          <StatCard
            compact
            icon={BadgeCheck}
            tone={paidSum > 0 ? "green" : "gray"}
            label="ชำระตามแผนแล้ว"
            value={baht(paidSum)}
            unit="บาท"
            note={accepted.length ? `คงเหลือ ฿${baht(Math.max(0, sum((p) => p.total) - paidSum))}` : "—"}
          />
        </div>
      )}

      {active.length === 0 && (
        <EmptyState icon={<ClipboardList />} title="ยังไม่มีแผนการรักษาที่ใช้อยู่">
          {doctor
            ? "ระบายซี่ที่ต้องรักษาเป็นสี “วางแผน” ในผังฟัน แล้วกด “สร้างแผนจากผังฟัน” — ระบบดึงรายการและราคาให้ แก้ไขต่อได้"
            : "ทันตแพทย์เป็นผู้สร้างแผนการรักษา"}
        </EmptyState>
      )}

      {active.map((p) =>
        p.status === "draft" && doctor ? (
          <DraftEditor key={`${p.id}-${p.updatedAt}`} plan={p} procedures={procedures} role={role} onChanged={load} />
        ) : (
          <PlanCard key={p.id} plan={p} role={role} onChanged={load} />
        ),
      )}

      {history.length > 0 && (
        <section className="grid gap-2">
          <button onClick={() => setShowHistory((s) => !s)} className="justify-self-start text-sm font-medium text-navy-700 hover:underline">
            {showHistory ? "ซ่อน" : "ดู"}แผนที่จบแล้ว / ยกเลิก ({history.length})
          </button>
          {showHistory && history.map((p) => <PlanCard key={p.id} plan={p} role={role} onChanged={load} />)}
        </section>
      )}
    </div>
  );
}

function PlanHeader({ plan, children }: { plan: TreatmentPlan; children?: React.ReactNode }) {
  const s = TREATMENT_STATUS[plan.status];
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-navy-50 px-5 py-3.5">
      <span className="rounded-full bg-navy-50 px-2.5 py-px text-xs font-medium text-navy-700 tabular-nums ring-1 ring-navy-100">{plan.quoteNo}</span>
      <b className="text-navy-950">{plan.title}</b>
      <Badge tone={s.tone}>{s.label}</Badge>
      {plan.expired && <Badge tone="danger">ใบเสนอราคาหมดอายุ</Badge>}
      {plan.replacesQuoteNo && <span className="text-xs text-ink-500">ฉบับแก้ไขของ {plan.replacesQuoteNo}</span>}
      <span className="text-sm text-ink-500">{plan.dentistName}</span>
      <span className="flex-1" />
      {children}
    </div>
  );
}

/** แผนร่าง (ทันตแพทย์/เจ้าของ): แก้รายการ ราคา ครั้งที่ แล้วบันทึก */
function DraftEditor({ plan, procedures, role, onChanged }: { plan: TreatmentPlan; procedures: ProcedureItem[]; role: Role; onChanged: () => void }) {
  const { dentists } = useClinicRefs();
  const [head, setHead] = useState({ title: plan.title, dentistId: plan.dentistId, validUntil: plan.validUntil, note: plan.note ?? "" });
  const [items, setItems] = useState<TreatmentPlanItem[]>(plan.items);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const original = JSON.stringify([{ title: plan.title, dentistId: plan.dentistId, validUntil: plan.validUntil, note: plan.note ?? "" }, plan.items]);
  const dirty = JSON.stringify([head, items]) !== original;
  const total = items.reduce((s, i) => s + lineTotal(i), 0);
  const lastVisit = Math.max(1, ...items.map((i) => i.visit));
  const set = (id: string, patch: Partial<TreatmentPlanItem>) => setItems((list) => list.map((i) => (i.id === id ? { ...i, ...patch } : i)));

  function add(p: ProcedureItem) {
    setItems((l) => [...l, { id: crypto.randomUUID(), procedureId: p.id, name: p.name, teeth: [], visit: lastVisit, qty: 1, unitPrice: p.price, discount: 0, status: "planned" }]);
  }

  async function fromChart() {
    try {
      const sug = await api<TreatmentPlanItem[]>(`/api/patients/${plan.patientId}/treatment-plans/suggestions`);
      const have = new Set(items.flatMap((i) => i.teeth));
      const fresh = sug.filter((s) => !s.teeth.some((t) => have.has(t)));
      if (!fresh.length) return toast("ไม่มีซี่ที่วางแผนไว้ในผังฟันเพิ่ม");
      setItems((l) => [...l, ...fresh]);
      toast(`เพิ่ม ${fresh.length} รายการจากผังฟัน`);
    } catch (e) {
      toast(errMsg(e));
    }
  }

  async function save() {
    setBusy(true);
    setError(null);
    try {
      await api(`/api/treatment-plans/${plan.id}`, {
        method: "PUT",
        body: JSON.stringify({ ...head, items: items.map(({ id, procedureId, name, teeth, visit, qty, unitPrice, discount }) => ({ id, procedureId, name, teeth, visit, qty, unitPrice, discount })) }),
      });
      toast(`บันทึก ${plan.quoteNo} แล้ว`);
      onChanged();
    } catch (e) {
      setError(errMsg(e));
      setBusy(false);
    }
  }

  return (
    <Card className="overflow-visible">
      <PlanHeader plan={plan}>
        <span className="text-xs text-ink-500">แก้ไขได้จนกว่าผู้ป่วยจะเซ็นรับ</span>
      </PlanHeader>
      <div className="grid gap-3 p-4">
        <div className="grid gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1.3fr)_minmax(0,1fr)]">
          <Field label="ชื่อแผน">{(p) => <Input {...p} value={head.title} maxLength={120} onChange={(e) => setHead({ ...head, title: e.target.value })} />}</Field>
          <Field label="ทันตแพทย์เจ้าของแผน">
            {(p) => (
              <Select {...p} value={head.dentistId} onChange={(e) => setHead({ ...head, dentistId: e.target.value })}>
                {!dentists.some((d) => d.id === head.dentistId) && <option value={head.dentistId}>{plan.dentistName ?? "—"}</option>}
                {dentists.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="ยืนราคาถึง">{(p) => <Input {...p} type="date" min={todayTH()} value={head.validUntil} onChange={(e) => setHead({ ...head, validUntil: e.target.value })} />}</Field>
        </div>

        <div className="overflow-x-auto rounded-xl border border-ink-200">
          <table className="w-full min-w-[760px] text-sm">
            <thead className="bg-navy-50 text-left text-xs text-ink-500">
              <tr>
                <th className="w-24 px-3 py-2 font-medium">ครั้งที่</th>
                <th className="px-3 py-2 font-medium">รายการ</th>
                <th className="w-28 px-3 py-2 font-medium">ซี่</th>
                <th className="w-16 px-3 py-2 font-medium">จำนวน</th>
                <th className="w-28 px-3 py-2 text-right font-medium">ราคา/หน่วย</th>
                <th className="w-28 px-3 py-2 text-right font-medium">ส่วนลด</th>
                <th className="w-28 px-3 py-2 text-right font-medium">รวม</th>
                <th className="w-10" />
              </tr>
            </thead>
            <tbody className="divide-y divide-ink-100">
              {items.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-3 py-6 text-center text-ink-500">
                    ยังไม่มีรายการ — ค้นหัตถการด้านล่าง หรือดึงจากผังฟัน
                  </td>
                </tr>
              )}
              {byVisit(items).flatMap(([visit, list]) =>
                list.map((i) => (
                  <tr key={i.id} className={cn(list[0] === i && visit > 1 && "border-t-2 border-t-navy-100")}>
                    <td className="px-3 py-1.5">
                      <Select aria-label="ครั้งที่" value={i.visit} onChange={(e) => set(i.id, { visit: Number(e.target.value) })} className="h-9">
                        {Array.from({ length: Math.min(30, lastVisit + 1) }, (_, k) => k + 1).map((n) => (
                          <option key={n} value={n}>
                            {n}
                          </option>
                        ))}
                      </Select>
                    </td>
                    <td className="px-3 py-1.5">
                      <Input aria-label="ชื่อรายการ" value={i.name} maxLength={200} onChange={(e) => set(i.id, { name: e.target.value })} className="h-9" />
                    </td>
                    <td className="px-3 py-1.5">
                      <TeethInput aria-label="ซี่" value={i.teeth} onValue={(teeth) => set(i.id, { teeth })} className="h-9" />
                    </td>
                    <td className="px-3 py-1.5">
                      <Input
                        aria-label="จำนวน"
                        inputMode="numeric"
                        value={i.qty}
                        onChange={(e) => set(i.id, { qty: Math.max(1, Math.min(99, Number(e.target.value.replace(/\D/g, "")) || 1)) })}
                        className="h-9 text-right font-mono"
                      />
                    </td>
                    <td className="px-3 py-1.5">
                      <MoneyInput aria-label="ราคาต่อหน่วย" value={i.unitPrice} onValue={(unitPrice) => set(i.id, { unitPrice })} className="h-9" />
                    </td>
                    <td className="px-3 py-1.5">
                      <MoneyInput
                        aria-label="ส่วนลด"
                        blankZero
                        value={i.discount}
                        onValue={(discount) => set(i.id, { discount })}
                        aria-invalid={i.discount > i.qty * i.unitPrice || undefined}
                        className="h-9"
                      />
                    </td>
                    <td className="px-3 py-1.5 text-right font-mono">{baht(lineTotal(i))}</td>
                    <td className="px-1 py-1.5">
                      <Button size="icon" variant="ghost" aria-label={`ลบ ${i.name}`} onClick={() => setItems((l) => l.filter((x) => x.id !== i.id))}>
                        <Trash2 />
                      </Button>
                    </td>
                  </tr>
                )),
              )}
            </tbody>
            <tfoot className="border-t border-ink-200 bg-ink-50">
              <tr>
                <td colSpan={6} className="px-3 py-2 text-right font-medium">
                  รวมทั้งแผน ({lastVisit} ครั้ง)
                </td>
                <td className="px-3 py-2 text-right font-mono text-base font-semibold">{baht(total)}</td>
                <td />
              </tr>
            </tfoot>
          </table>
        </div>

        <div className="flex flex-wrap gap-2">
          <ProcedurePicker procedures={procedures} onPick={add} />
          <Button variant="secondary" onClick={fromChart}>
            <Sparkles />
            ดึงจากผังฟัน
          </Button>
        </div>

        <Field label="หมายเหตุบนใบเสนอราคา" hint="เช่น ราคาอาจเปลี่ยนตามสภาพที่พบระหว่างรักษา">
          {(p) => <Textarea {...p} rows={2} maxLength={1000} value={head.note} onChange={(e) => setHead({ ...head, note: e.target.value })} />}
        </Field>

        {error && <Alert>{error}</Alert>}
        <div className="flex flex-wrap items-center gap-2 border-t border-ink-100 pt-3">
          <Button onClick={save} disabled={!dirty || busy}>
            {busy ? "กำลังบันทึก…" : "บันทึกแผน"}
          </Button>
          {dirty ? (
            <>
              <Button variant="ghost" onClick={() => (setHead({ title: plan.title, dentistId: plan.dentistId, validUntil: plan.validUntil, note: plan.note ?? "" }), setItems(plan.items))}>
                ยกเลิกการแก้ไข
              </Button>
              <span className="text-sm text-warning">บันทึกก่อนพิมพ์หรือส่งให้ผู้ป่วยเซ็น</span>
            </>
          ) : (
            <DraftActions plan={plan} role={role} onChanged={onChanged} />
          )}
        </div>
      </div>
    </Card>
  );
}

/** ปุ่มของแผนร่างที่บันทึกแล้ว: พิมพ์ · ส่งไปแท็บเล็ต · ยืนยันเซ็นกระดาษ · ยกเลิก */
function DraftActions({ plan, role, onChanged }: { plan: TreatmentPlan; role: Role; onChanged: () => void }) {
  const [dialog, setDialog] = useState<"paper" | "cancel" | null>(null);
  const ready = plan.items.length > 0 && !plan.expired;
  async function push() {
    try {
      await api(`/api/treatment-plans/${plan.id}/push`, { method: "POST" });
      toast("ส่งไปแท็บเล็ตแล้ว — ให้ผู้ป่วยอ่านและเซ็นที่เครื่อง");
    } catch (e) {
      toast(errMsg(e));
    }
  }
  return (
    <>
      <Link href={`/patients/${plan.patientId}/plans/${plan.id}`} className={buttonClass("secondary")}>
        <Printer />
        ใบเสนอราคา
      </Link>
      <Button variant="secondary" disabled={!ready} onClick={push}>
        <Tablet />
        ส่งให้ผู้ป่วยเซ็น (แท็บเล็ต)
      </Button>
      {role !== "assistant" && (
        <Button variant="ghost" disabled={!ready} onClick={() => setDialog("paper")}>
          <FilePenLine />
          เซ็นบนกระดาษแล้ว
        </Button>
      )}
      {(role === "owner" || role === "dentist") && (
        <Button variant="ghost" className="ml-auto text-danger hover:bg-danger-soft" onClick={() => setDialog("cancel")}>
          ยกเลิกแผน
        </Button>
      )}
      <Dialog open={dialog === "paper"} onOpenChange={(o) => !o && setDialog(null)}>
        {dialog === "paper" && <PaperAcceptDialog plan={plan} onDone={() => (setDialog(null), onChanged())} />}
      </Dialog>
      <Dialog open={dialog === "cancel"} onOpenChange={(o) => !o && setDialog(null)}>
        {dialog === "cancel" && <CancelDialog plan={plan} onDone={() => (setDialog(null), onChanged())} />}
      </Dialog>
    </>
  );
}

/** แผนที่เซ็นแล้ว / จบแล้ว (หรือแผนร่างสำหรับคนที่แก้ไม่ได้) */
function PlanCard({ plan, role, onChanged }: { plan: TreatmentPlan; role: Role; onChanged: () => void }) {
  const router = useRouter();
  const doctor = role === "owner" || role === "dentist";
  const front = role === "owner" || role === "receptionist";
  const working = plan.status === "accepted" && doctor;
  const [picked, setPicked] = useState<string[]>([]);
  // มีแผนผ่อนผูกอยู่ → ค่าตั้งต้นไม่ออกบิลรายการ (เก็บเงินผ่านงวดผ่อน)
  const [billChoice, setBillChoice] = useState<boolean | null>(null);
  const bill = billChoice ?? !plan.installment;
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState<"cancel" | "deposit" | "installment" | null>(null);
  const finance = front && (plan.status === "accepted" || plan.status === "completed");
  const unpaid = plan.total - plan.paidTotal;
  const afterFinance = (invoiceId?: string) => {
    setDialog(null);
    if (invoiceId) router.push(`/billing?id=${invoiceId}`);
    else onChanged();
  };
  const pct = plan.total ? Math.round((plan.doneTotal / plan.total) * 100) : 0;

  async function done() {
    setBusy(true);
    try {
      const r = await api<{ invoiceId?: string; chartTeeth: number[] }>(`/api/treatment-plans/${plan.id}/done`, {
        method: "POST",
        body: JSON.stringify({ itemIds: picked, bill }),
      });
      toast(
        [`บันทึกทำเสร็จ ${picked.length} รายการ`, r.chartTeeth.length ? `ผังฟันซี่ ${r.chartTeeth.join(", ")} → ทำเสร็จ` : "", r.invoiceId ? "เพิ่มในบิลวันนี้แล้ว" : ""]
          .filter(Boolean)
          .join(" · "),
      );
      setPicked([]);
      onChanged();
    } catch (e) {
      toast(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  async function undo(i: TreatmentPlanItem) {
    if (!confirm(`ย้อนสถานะ “${i.name}” เป็นยังไม่ทำ?${i.billing ? " (รายการจะถูกนำออกจากบิลที่ยังไม่ชำระ)" : ""}\nผังฟันไม่ถูกย้อนให้ — แก้ในผังฟันเองถ้าต้องการ`)) return;
    try {
      await api(`/api/treatment-plans/${plan.id}/undo`, { method: "POST", body: JSON.stringify({ itemId: i.id }) });
      onChanged();
    } catch (e) {
      toast(errMsg(e));
    }
  }

  async function revise() {
    try {
      const v = await api<TreatmentPlan>(`/api/treatment-plans/${plan.id}/revise`, { method: "POST" });
      toast(`สร้างฉบับแก้ไข ${v.quoteNo} — แก้แล้วให้ผู้ป่วยเซ็นใหม่ ฉบับเดิมจะถูกยกเลิกเมื่อเซ็นฉบับใหม่`);
      onChanged();
    } catch (e) {
      toast(errMsg(e));
    }
  }

  return (
    <Card className={cn(plan.status === "cancelled" && "opacity-75")}>
      <PlanHeader plan={plan}>
        <Link href={`/patients/${plan.patientId}/plans/${plan.id}`} className={buttonClass("ghost", "sm")}>
          <Printer />
          ใบเสนอราคา
        </Link>
      </PlanHeader>
      <div className="grid gap-3 p-4">
        {plan.status !== "draft" && plan.status !== "cancelled" && (
          <div className="grid gap-1">
            <div className="flex flex-wrap justify-between gap-2 text-sm">
              <span>
                ทำแล้ว <b className="text-navy-950">{plan.doneCount}/{plan.items.length}</b> รายการ · <span className="tabular-nums">฿{baht(plan.doneTotal)}</span> จาก{" "}
                <span className="tabular-nums">฿{baht(plan.total)}</span>
              </span>
              <span className="text-ink-500">
                ชำระแล้ว <span className="font-medium text-success tabular-nums">฿{baht(plan.paidTotal)}</span>
              </span>
            </div>
            <div className="h-2.5 overflow-hidden rounded-full bg-navy-50" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
              <div className="h-full rounded-full bg-gradient-to-r from-navy-400 to-navy-700" style={{ width: `${pct}%` }} />
            </div>
          </div>
        )}

        <div className="overflow-x-auto rounded-xl border border-navy-100">
          <table className="w-full min-w-[600px] text-sm">
            <tbody className="divide-y divide-navy-50">
              {byVisit(plan.items).map(([visit, list]) => (
                <VisitRows
                  key={visit}
                  visit={visit}
                  list={list}
                  selectable={working}
                  picked={picked}
                  onPick={(id, on) => setPicked((p) => (on ? [...p, id] : p.filter((x) => x !== id)))}
                  onUndo={doctor && plan.status !== "cancelled" ? undo : undefined}
                />
              ))}
            </tbody>
            <tfoot className="border-t border-navy-100 bg-navy-50/60">
              <tr>
                <td colSpan={working ? 4 : 3} className="px-3 py-2.5 text-right font-medium text-ink-700">
                  รวมทั้งแผน
                </td>
                <td className="px-3 py-2.5 text-right text-base font-bold text-navy-950 tabular-nums">{baht(plan.total)}</td>
              </tr>
            </tfoot>
          </table>
        </div>

        <p className="text-xs text-ink-500">
          {plan.acceptedAt && (
            <>
              ตกลงรับแผน {thaiDate(plan.acceptedAt, { dateStyle: "medium", timeStyle: "short" })} โดย {plan.signerName}
              {plan.acceptedVia === "paper" ? ` (เซ็นบนกระดาษ · ยืนยันโดย ${plan.acceptedByName})` : " (เซ็นบนแท็บเล็ต)"}
            </>
          )}
          {plan.status === "draft" && <>ยืนราคาถึง {thaiDate(plan.validUntil)}</>}
          {plan.status === "cancelled" && (
            <>
              ยกเลิก {plan.cancelledAt && thaiDate(plan.cancelledAt, { dateStyle: "medium" })}
              {plan.cancelledByName && ` โดย ${plan.cancelledByName}`}
              {plan.cancelReason && ` · ${plan.cancelReason}`}
            </>
          )}
          {plan.replacedBy && plan.status !== "cancelled" && <> · มีฉบับแก้ไข {plan.replacedBy} รอผู้ป่วยเซ็น</>}
        </p>

        {plan.status === "draft" && (
          <div className="flex flex-wrap gap-2 border-t border-ink-100 pt-3">
            <DraftActions plan={plan} role={role} onChanged={onChanged} />
          </div>
        )}

        {plan.installment && (
          <p className="flex flex-wrap items-center gap-2 rounded-xl bg-navy-50 px-3 py-2 text-sm text-navy-800 ring-1 ring-navy-100">
            <CalendarClock className="size-4" />
            ผ่อนชำระ: {plan.installment.title} · ฿{baht(plan.installment.total)} · {plan.installment.count} งวด
            {plan.installment.status === "completed" && <Badge tone="success">ผ่อนครบแล้ว</Badge>}
            {front && (
              <Link href={`/patients/${plan.patientId}?tab=billing`} className="ml-auto font-medium text-navy-700 hover:underline">
                ดูตารางงวด
              </Link>
            )}
          </p>
        )}

        {finance && (
          <div className="flex flex-wrap items-center gap-2 border-t border-ink-100 pt-3">
            <span className="text-sm text-ink-500">
              ยังไม่ชำระตามแผน <b className="text-ink-900 tabular-nums">฿{baht(unpaid)}</b>
            </span>
            <span className="flex-1" />
            <Button variant="secondary" size="sm" onClick={() => setDialog("deposit")}>
              <Wallet />
              รับมัดจำ
            </Button>
            {!plan.installment && unpaid > 0 && (
              <Button variant="secondary" size="sm" onClick={() => setDialog("installment")}>
                <CalendarClock />
                ผ่อนชำระตามแผนนี้
              </Button>
            )}
          </div>
        )}

        {working && (
          <div className="flex flex-wrap items-center gap-2 border-t border-ink-100 pt-3">
            <Button disabled={!picked.length || busy} onClick={done}>
              <CheckCheck />
              บันทึกว่าทำเสร็จวันนี้{picked.length ? ` (${picked.length})` : ""}
            </Button>
            <label className="flex items-center gap-2 text-sm text-ink-700">
              <input type="checkbox" className="size-4 accent-navy-700" checked={bill} onChange={(e) => setBillChoice(e.target.checked)} />
              ใส่ในบิลวันนี้
              {plan.installment && !bill && <span className="text-xs text-ink-500">(ผ่อนชำระอยู่)</span>}
            </label>
            <span className="flex-1" />
            {!plan.replacedBy && (
              <Button variant="ghost" onClick={revise}>
                <FilePenLine />
                สร้างฉบับแก้ไข
              </Button>
            )}
            <Button variant="ghost" className="text-danger hover:bg-danger-soft" onClick={() => setDialog("cancel")}>
              ยกเลิกแผน
            </Button>
          </div>
        )}
      </div>
      <Dialog open={dialog === "cancel"} onOpenChange={(o) => !o && setDialog(null)}>
        {dialog === "cancel" && <CancelDialog plan={plan} onDone={() => (setDialog(null), onChanged())} />}
      </Dialog>
      <Dialog open={dialog === "deposit"} onOpenChange={(o) => !o && setDialog(null)}>
        {dialog === "deposit" && <DepositDialog patientId={plan.patientId} defaultNote={`ตามแผน ${plan.quoteNo}`} onCreated={afterFinance} />}
      </Dialog>
      <Dialog open={dialog === "installment"} onOpenChange={(o) => !o && setDialog(null)}>
        {dialog === "installment" && plan.patient && (
          <CreatePlanDialog
            patient={{ id: plan.patient.id, hn: plan.patient.hn, fullName: plan.patient.fullName, allergies: [] }}
            prefill={{ treatmentPlanId: plan.id, quoteNo: plan.quoteNo, title: plan.title, total: unpaid, dentistId: plan.dentistId }}
            onCreated={afterFinance}
          />
        )}
      </Dialog>
    </Card>
  );
}

function VisitRows({
  visit,
  list,
  selectable,
  picked,
  onPick,
  onUndo,
}: {
  visit: number;
  list: TreatmentPlanItem[];
  selectable: boolean;
  picked: string[];
  onPick: (id: string, on: boolean) => void;
  onUndo?: (i: TreatmentPlanItem) => void;
}) {
  const sub = list.reduce((s, i) => s + lineTotal(i), 0);
  return (
    <>
      <tr className="bg-navy-50/60">
        <td colSpan={selectable ? 4 : 3} className="px-3 py-1.5 text-xs font-semibold text-navy-800">
          ครั้งที่ {visit}
        </td>
        <td className="px-3 py-1.5 text-right text-xs font-semibold text-navy-800 tabular-nums">{baht(sub)}</td>
      </tr>
      {list.map((i) => {
        const done = i.status === "done";
        return (
          <tr key={i.id} className={cn(done && "bg-success-soft/30")}>
            {selectable && (
              <td className="w-10 px-3 py-2">
                {!done && (
                  <input
                    type="checkbox"
                    aria-label={`เลือก ${i.name}`}
                    className="size-5 accent-navy-700"
                    checked={picked.includes(i.id)}
                    onChange={(e) => onPick(i.id, e.target.checked)}
                  />
                )}
              </td>
            )}
            <td className="px-3 py-2">
              <span className={cn(done && "text-ink-600")}>{i.name}</span>
              {i.teeth.length > 0 && <span className="ml-1.5 rounded-full bg-navy-50 px-1.5 py-px text-xs text-navy-700 tabular-nums">ซี่ {i.teeth.join(", ")}</span>}
              {i.qty > 1 && <span className="ml-1.5 text-xs text-ink-500">× {i.qty}</span>}
              {i.discount > 0 && <span className="ml-1.5 text-xs text-ink-500">(ลด {baht(i.discount)})</span>}
            </td>
            <td className="px-3 py-2 text-xs whitespace-nowrap">
              {done ? (
                <span className="flex flex-wrap items-center gap-1.5">
                  <Badge tone="success">ทำแล้ว {i.doneAt && thaiDate(i.doneAt, { day: "numeric", month: "short" })}</Badge>
                  {i.billing && <Badge tone={i.billing.status === "paid" ? "success" : "warning"}>{i.billing.status === "paid" ? `ชำระแล้ว ${i.billing.receiptNo ?? ""}` : "รอชำระ"}</Badge>}
                  {onUndo && i.billing?.status !== "paid" && (
                    <button onClick={() => onUndo(i)} className="inline-flex items-center gap-1 text-ink-500 hover:text-danger" aria-label={`ย้อน ${i.name}`}>
                      <Undo2 className="size-3.5" />
                    </button>
                  )}
                </span>
              ) : (
                <span className="text-ink-400">ยังไม่ทำ</span>
              )}
            </td>
            <td className="w-0" />
            <td className="w-32 px-3 py-2 text-right font-mono">{baht(lineTotal(i))}</td>
          </tr>
        );
      })}
    </>
  );
}

/** เจ้าหน้าที่ยืนยันว่าผู้ป่วยเซ็นใบเสนอราคาที่พิมพ์แล้ว (เก็บกระดาษไว้ในแฟ้ม) */
function PaperAcceptDialog({ plan, onDone }: { plan: TreatmentPlan; onDone: () => void }) {
  const [relation, setRelation] = useState<keyof typeof SIGNER_RELATION>("self");
  const [signerName, setSignerName] = useState("");
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <DialogContent title="ยืนยันว่าผู้ป่วยเซ็นบนกระดาษแล้ว" description={`${plan.quoteNo} · ฿${baht(plan.total)}`}>
      <form
        className="grid gap-3 p-5"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError(null);
          try {
            await api(`/api/treatment-plans/${plan.id}/accept`, {
              method: "POST",
              body: JSON.stringify({ via: "paper", agree, signerRelation: relation, signerName: relation === "self" ? undefined : signerName }),
            });
            toast(`${plan.quoteNo}: บันทึกว่าผู้ป่วยตกลงแผนแล้ว`);
            onDone();
          } catch (err) {
            setError(errMsg(err));
            setBusy(false);
          }
        }}
      >
        <Field label="ผู้ลงนาม">
          {(p) => (
            <Select {...p} value={relation} onChange={(e) => setRelation(e.target.value as keyof typeof SIGNER_RELATION)}>
              {Object.entries(SIGNER_RELATION).map(([k, v]) => (
                <option key={k} value={k}>
                  {k === "self" ? `${v} (${plan.patient?.fullName})` : v}
                </option>
              ))}
            </Select>
          )}
        </Field>
        {relation !== "self" && (
          <Field label="ชื่อ-นามสกุลผู้ลงนามแทน">{(p) => <Input {...p} required maxLength={100} value={signerName} onChange={(e) => setSignerName(e.target.value)} />}</Field>
        )}
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-0.5 size-4 accent-navy-700" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
          ผู้ป่วยเซ็นรับใบเสนอราคาฉบับพิมพ์ (เลขที่ {plan.quoteNo}) เรียบร้อยแล้ว และเก็บเอกสารไว้ในแฟ้ม
        </label>
        {error && <Alert>{error}</Alert>}
        <Button type="submit" disabled={busy || !agree || (relation !== "self" && signerName.trim().length < 2)}>
          ยืนยัน
        </Button>
      </form>
    </DialogContent>
  );
}

function CancelDialog({ plan, onDone }: { plan: TreatmentPlan; onDone: () => void }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const needReason = plan.status === "accepted";
  return (
    <DialogContent title={`ยกเลิก ${plan.quoteNo}`} description={needReason ? "แผนนี้ผู้ป่วยตกลงแล้ว — ระบุเหตุผล" : "แผนร่างนี้จะถูกยกเลิก"}>
      <form
        className="grid gap-3 p-5"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          try {
            await api(`/api/treatment-plans/${plan.id}/cancel`, { method: "POST", body: JSON.stringify({ reason }) });
            onDone();
          } catch (err) {
            setError(errMsg(err));
            setBusy(false);
          }
        }}
      >
        <Field label={needReason ? "เหตุผล" : "เหตุผล (ไม่บังคับ)"}>
          {(p) => <Input {...p} autoFocus maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="เช่น ผู้ป่วยขอเลื่อนการรักษา" />}
        </Field>
        {error && <Alert>{error}</Alert>}
        <Button type="submit" variant="danger" disabled={busy || (needReason && reason.trim().length < 3)}>
          <X />
          ยกเลิกแผน
        </Button>
      </form>
    </DialogContent>
  );
}

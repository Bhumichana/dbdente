"use client";

import { ArrowLeft, Banknote, CalendarCheck, CreditCard, Landmark, Printer, Receipt, Wallet } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button, buttonClass } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Alert, EmptyState, Skeleton } from "@/components/ui/feedback";
import { Field, Textarea } from "@/components/ui/input";
import { Table, TBody, TD, TH, THead } from "@/components/ui/table";
import { PageHero } from "@/components/ui/page-hero";
import { StatCard } from "@/components/ui/stat-card";
import { toast } from "@/components/ui/toast";
import { api, ApiError } from "@/lib/api";
import { cn } from "@/lib/cn";
import { thaiDate } from "@/lib/format";
import { baht } from "@/lib/money";
import { useSocketEvent } from "@/lib/realtime";
import { PAYMENT_METHOD, type CardSettlement, type DayClose as Close, type InvoiceSummary, type Payment, type PaymentMethod } from "@/lib/types";
import { MoneyInput } from "./inputs";

interface Summary {
  receiptCount: number;
  voidCount: number;
  total: number;
  byMethod: Record<PaymentMethod, number>;
  /** ยอดบัตรแยกตามเครื่อง EDC ที่ต้องกระทบกับสลิป settlement */
  cards: Omit<CardSettlement, "settled">[];
  since?: string;
  receipts: (InvoiceSummary & { payments: Payment[] })[];
  history: Close[];
}

const time = (iso: string) => thaiDate(iso, { hour: "2-digit", minute: "2-digit" });
const when = (iso: string) => thaiDate(iso, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** ปิดยอด (ปิดกะ): รวมใบเสร็จที่ยังไม่ปิด → นับเงินสดในลิ้นชัก → บันทึกส่วนต่าง */
export function DayClose() {
  const [s, setS] = useState<Summary | null>(null);
  const [float, setFloat] = useState(0);
  const [counted, setCounted] = useState(0);
  const [countedSet, setCountedSet] = useState(false);
  const [note, setNote] = useState("");
  /** ยอดจากสลิป settlement ต่อเครื่อง (key = terminalId, "" = ไม่ระบุเครื่อง) — ยังไม่กรอก = ไม่มี key */
  const [settled, setSettled] = useState<Record<string, number>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<Close | null>(null);

  const load = useCallback(() => api<Summary>("/api/billing/close").then(setS), []);
  useEffect(() => {
    load();
  }, [load]);
  useSocketEvent("billing:changed", load, load);

  if (!s) return <Skeleton className="m-6 h-96" />;

  const expected = float + s.byMethod.cash;
  const diff = counted - expected;
  const cardKey = (g: { terminalId?: string }) => g.terminalId ?? "";
  const cardsFilled = s.cards.every((g) => cardKey(g) in settled);
  const cardDiff = s.cards.reduce((t, g) => t + (settled[cardKey(g)] ?? g.expected) - g.expected, 0);
  const needNote = (countedSet && diff !== 0) || (cardsFilled && cardDiff !== 0);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      const c = await api<Close>("/api/billing/close", { method: "POST", body: JSON.stringify({ float, cashCounted: counted, cardSettled: settled, note }) });
      setDone(c);
      setCounted(0);
      setCountedSet(false);
      setNote("");
      setSettled({});
      toast("ปิดยอดเรียบร้อย");
      load();
    } catch (e) {
      setError((e as ApiError).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <PageHero
        title="ปิดยอดประจำวัน"
        actions={
          <>
            <Link href="/billing" className={buttonClass("secondary", "md", "rounded-xl")}>
              <ArrowLeft />
              รับชำระเงิน
            </Link>
            <Link href="/billing/cards" className={buttonClass("secondary", "md", "rounded-xl")}>
              <CreditCard />
              รายงานบัตร
            </Link>
            <Link href="/billing/sales-tax" className={buttonClass("secondary", "md", "rounded-xl")}>
              <Receipt />
              รายงานภาษีขาย
            </Link>
            <Button variant="secondary" className="rounded-xl" onClick={() => window.print()}>
              <Printer />
              พิมพ์สรุป
            </Button>
          </>
        }
      >
        <p className="max-w-3xl text-ink-700">
          ใบเสร็จที่ยังไม่ปิดยอด{s.since ? ` ตั้งแต่ปิดรอบก่อน (${when(s.since)})` : ""} · ปิดได้หลายรอบต่อวัน (เช่น ปิดกะเช้า/เย็น)
        </p>
      </PageHero>
    <div className="mx-auto grid max-w-5xl gap-5 p-4 sm:p-6 print:p-0">
      {/* หัวรายงานสำหรับพิมพ์ (แถบหัวบนจอซ่อนตอนพิมพ์) */}
      <div className="hidden print:block">
      <div>
        <h1 className="text-xl font-semibold text-ink-900">ปิดยอดประจำวัน</h1>
        <p className="text-sm text-ink-500">
          ใบเสร็จที่ยังไม่ปิดยอด{s.since ? ` ตั้งแต่ปิดรอบก่อน (${when(s.since)})` : ""} · ปิดได้หลายรอบต่อวัน (เช่น ปิดกะเช้า/เย็น)
        </p>
      </div>
      </div>

      {done && (
        <Alert tone={done.diff === 0 && !done.cardDiff ? "info" : "warning"}>
          ปิดยอดแล้ว {when(done.closedAt)} โดย {done.closedByName} · รวม ฿{baht(done.total)} ({done.receiptCount} ใบ) · เงินสดส่วนต่าง{" "}
          <span className="font-mono">{done.diff > 0 ? "+" : ""}{baht(done.diff)}</span>
          {done.cardDiff !== undefined && (
            <>
              {" "}
              · บัตรส่วนต่าง{" "}
              <span className="font-mono">
                {done.cardDiff > 0 ? "+" : ""}
                {baht(done.cardDiff)}
              </span>
            </>
          )}
        </Alert>
      )}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 print:grid-cols-4">
        <StatCard compact icon={Receipt} tone="blue" label="ใบเสร็จ" value={s.receiptCount} unit="ใบ" note={s.voidCount ? <span className="text-warning">ยกเลิก {s.voidCount} ใบ</span> : undefined} />
        <StatCard compact icon={Wallet} tone="violet" label="ยอดรวม" value={`฿${baht(s.total)}`} />
        <StatCard compact icon={Banknote} tone="green" label="เงินสด" value={`฿${baht(s.byMethod.cash)}`} />
        <StatCard compact
          icon={Landmark}
          tone="amber"
          label="โอน / บัตร"
          value={`฿${baht(s.byMethod.transfer + (s.byMethod.card ?? 0))}`}
          note={s.byMethod.card ? `บัตร ฿${baht(s.byMethod.card)}` : undefined}
        />
      </div>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start">
        {s.receipts.length ? (
          <Table>
            <THead>
              <tr>
                <TH>เวลา</TH>
                <TH>เลขที่</TH>
                <TH>ผู้ป่วย</TH>
                <TH>ช่องทาง</TH>
                <TH className="text-right">จำนวนเงิน</TH>
              </tr>
            </THead>
            <TBody>
              {s.receipts.map((r) => (
                <tr key={r.id} className={cn(r.status === "void" && "text-ink-400")}>
                  <TD className="font-mono">{r.paidAt && time(r.paidAt)}</TD>
                  <TD>
                    <Link href={`/billing/receipt/${r.id}`} className={cn("font-mono hover:underline", r.status === "void" && "line-through")}>
                      {r.receiptNo}
                    </Link>
                  </TD>
                  <TD className="max-w-48 truncate">{r.patient?.fullName}</TD>
                  <TD>
                    {r.status === "void" ? <Badge>ยกเลิก</Badge> : r.payments.map((p) => PAYMENT_METHOD[p.method].split(" ")[0]).join(" + ")}
                  </TD>
                  <TD num className={cn(r.status === "void" && "line-through")}>
                    {baht(r.total)}
                  </TD>
                </tr>
              ))}
            </TBody>
          </Table>
        ) : (
          <EmptyState icon={<CalendarCheck />} title="ไม่มีใบเสร็จที่รอปิดยอด">
            ใบเสร็จทุกใบถูกปิดยอดแล้ว
          </EmptyState>
        )}

        <Card className="grid gap-3 p-4 print:hidden">
          <h2 className="flex items-center gap-2 font-bold text-navy-950">
            <Banknote className="size-5 text-navy-600" />
            นับเงินสดในลิ้นชัก
          </h2>
          <Field label="เงินทอนตั้งต้น (ก่อนเปิดกะ)">
            {(p) => <MoneyInput {...p} value={float} blankZero placeholder="0.00" onValue={setFloat} />}
          </Field>
          <div className="flex justify-between text-sm">
            <span className="text-ink-600">เงินสดที่ควรมี</span>
            <span className="font-mono">{baht(expected)}</span>
          </div>
          <Field label="นับได้จริง">
            {(p) => (
              <MoneyInput
                {...p}
                value={counted}
                blankZero
                placeholder="0.00"
                onValue={(v) => {
                  setCounted(v);
                  setCountedSet(true);
                }}
              />
            )}
          </Field>
          {countedSet && (
            <div
              role="status"
              className={cn(
                "flex justify-between rounded-lg px-3 py-2 text-sm font-semibold",
                diff === 0 ? "bg-success-soft text-success" : "bg-warning-soft text-warning",
              )}
            >
              {diff === 0 ? "ยอดตรง" : diff > 0 ? "เงินเกิน" : "เงินขาด"}
              <span className="font-mono">
                {diff > 0 ? "+" : ""}
                {baht(diff)}
              </span>
            </div>
          )}
          {s.cards.length > 0 && (
            <div className="grid gap-2 border-t border-ink-100 pt-3">
              <h3 className="text-sm font-semibold text-ink-900">ยอดบัตรตามสลิป settlement</h3>
              <p className="text-xs text-ink-500">กดสรุปยอด (Settlement) ที่เครื่อง EDC แล้วกรอกยอดรวมจากสลิปของแต่ละเครื่อง</p>
              {s.cards.map((g) => {
                const k = cardKey(g);
                const d = k in settled ? settled[k] - g.expected : 0;
                return (
                  <div key={k} className="grid gap-1">
                    <Field label={`${g.name} · ระบบ ${g.count} รายการ ฿${baht(g.expected)}`}>
                      {(p) => (
                        <MoneyInput {...p} value={settled[k] ?? 0} blankZero placeholder="0.00" onValue={(v) => setSettled((x) => ({ ...x, [k]: v }))} />
                      )}
                    </Field>
                    {k in settled && (
                      <span className={cn("text-right text-xs font-medium", d === 0 ? "text-success" : "text-warning")}>
                        {d === 0 ? "ตรงกับระบบ" : `ต่าง ${d > 0 ? "+" : ""}${baht(d)}`}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          )}
          <Field label={needNote ? "หมายเหตุ (จำเป็นเมื่อยอดไม่ตรง)" : "หมายเหตุ"}>
            {(p) => <Textarea {...p} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />}
          </Field>
          {error && <Alert>{error}</Alert>}
          <Button
            size="lg"
            disabled={busy || !countedSet || !cardsFilled || !s.receipts.length || (needNote && !note.trim())}
            onClick={submit}
          >
            <CalendarCheck />
            ยืนยันปิดยอด
          </Button>
          <p className="text-xs text-ink-500">หลังปิดยอด ใบเสร็จในรอบนี้ยกเลิกไม่ได้</p>
        </Card>
      </div>

      {s.history.length > 0 && (
        <Card>
          <CardHeader title="ประวัติการปิดยอด" />
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-navy-50 text-left text-xs text-ink-500">
                <tr>
                  <th className="px-4 py-2 font-medium">ปิดเมื่อ</th>
                  <th className="px-4 py-2 font-medium">ผู้ปิด</th>
                  <th className="px-4 py-2 text-right font-medium">ใบ</th>
                  <th className="px-4 py-2 text-right font-medium">เงินสด</th>
                  <th className="px-4 py-2 text-right font-medium">โอน/บัตร</th>
                  <th className="px-4 py-2 text-right font-medium">รวม</th>
                  <th className="px-4 py-2 text-right font-medium">ส่วนต่าง</th>
                  <th className="px-4 py-2 font-medium">หมายเหตุ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ink-100">
                {s.history.map((c) => (
                  <tr key={c.id}>
                    <td className="px-4 py-2 whitespace-nowrap">{when(c.closedAt)}</td>
                    <td className="px-4 py-2">{c.closedByName}</td>
                    <td className="px-4 py-2 text-right font-mono">{c.receiptCount}</td>
                    <td className="px-4 py-2 text-right font-mono">{baht(c.byMethod.cash)}</td>
                    <td className="px-4 py-2 text-right font-mono">{baht(c.byMethod.transfer + (c.byMethod.card ?? 0))}</td>
                    <td className="px-4 py-2 text-right font-mono">{baht(c.total)}</td>
                    <td className={cn("px-4 py-2 text-right font-mono", (c.diff !== 0 || !!c.cardDiff) && "text-warning")}>
                      {c.diff > 0 ? "+" : ""}
                      {baht(c.diff)}
                      {!!c.cardDiff && (
                        <span className="block text-xs">
                          บัตร {c.cardDiff > 0 ? "+" : ""}
                          {baht(c.cardDiff)}
                        </span>
                      )}
                    </td>
                    <td className="max-w-56 truncate px-4 py-2 text-ink-600">{c.note ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
    </div>
  );
}


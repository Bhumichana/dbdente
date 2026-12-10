"use client";

import { FileText, HandCoins, Printer } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button, buttonClass } from "@/components/ui/button";
import { PrintToolbar } from "@/components/ui/print-toolbar";
import { Alert, Skeleton } from "@/components/ui/feedback";
import { api, ApiError } from "@/lib/api";
import { thaiDate } from "@/lib/format";
import { baht } from "@/lib/money";
import { DF_PAY_METHOD, formatAccountNo, formatPromptPay, type DfPayout, WHT_FORM } from "@/lib/types";

/** ใบสรุปค่ามือหมอรายเดือน (รอบที่ปิดแล้ว) — พิมพ์ให้ทันตแพทย์เซ็นรับ */
export function DfSlip() {
  const { id } = useParams<{ id: string }>();
  const [p, setP] = useState<DfPayout | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<DfPayout>(`/api/df/payouts/${id}`).then(setP, (e: ApiError) => setError(e.message));
  }, [id]);

  if (error) return <Alert className="m-6">{error}</Alert>;
  if (!p) return <Skeleton className="m-6 h-[600px] max-w-3xl" />;

  const month = thaiDate(`${p.month}-01`, { month: "long", year: "numeric" });
  const deduct = p.materialCost + p.labCost;
  const topUpDays = p.days.filter((d) => d.topUp > 0);

  return (
    <div className="mx-auto grid max-w-3xl gap-4 p-4 sm:p-6 print:max-w-none print:p-0">
      <PrintToolbar
        backHref="/df"
        backLabel="ค่ามือหมอ"
        icon={HandCoins}
        title="ใบสรุปค่ามือหมอ (DF)"
        sub={`${p.name} · ประจำเดือน${month}`}
        badges={p.status === "paid" ? <Badge tone="success">จ่ายแล้ว</Badge> : <Badge tone="warning">ปิดรอบ · รอจ่าย</Badge>}
      >
        {p.status === "paid" && p.whtCert && (
          <Link href={`/df/payouts/${p.id}/wht`} className={buttonClass("secondary")}>
            <FileText />
            หนังสือรับรอง 50 ทวิ
          </Link>
        )}
        <Button onClick={() => window.print()}>
          <Printer />
          พิมพ์ / บันทึก PDF
        </Button>
      </PrintToolbar>

      <article className="rounded-xl border border-ink-200 bg-white p-6 text-sm text-ink-900 sm:p-8 print:rounded-none print:border-0 print:p-0">
        <header className="flex flex-wrap items-start justify-between gap-4 border-b border-ink-200 pb-4">
          <div>
            <h1 className="text-base font-semibold">{p.clinic?.name}</h1>
            {p.clinic?.address && <p className="max-w-sm text-ink-600">{p.clinic.address}</p>}
            {p.clinic?.phone && <p className="text-ink-600">โทร {p.clinic.phone}</p>}
          </div>
          <div className="ml-auto text-right">
            <p className="text-lg font-semibold">ใบสรุปค่ามือหมอ (DF)</p>
            <p className="text-ink-600">ประจำเดือน{month}</p>
            <p className="text-xs text-ink-500">
              ปิดรอบ {thaiDate(p.closedAt.slice(0, 10))}
              {p.closedByName ? ` โดย ${p.closedByName}` : ""}
            </p>
          </div>
        </header>

        <section className="grid gap-1 border-b border-ink-200 py-4">
          <p>
            ทันตแพทย์: <b>{p.name}</b>
          </p>
          <p className="text-ink-600">
            กฎ: ค่าเริ่มต้น {p.rule.defaultPercent}%
            {Object.entries(p.rule.byCategory).map(([k, v]) => ` · ${k} ${v}%`)}
            {p.rule.dailyMinimum > 0 && ` · ประกันขั้นต่ำวันละ ฿${baht(p.rule.dailyMinimum)}`}
          </p>
        </section>

        <table className="mt-4 w-full">
          <thead className="border-b border-ink-300 text-left text-xs text-ink-500">
            <tr>
              <th className="py-1.5 pr-2 font-medium">วันที่</th>
              <th className="py-1.5 pr-2 font-medium">ใบเสร็จ / รายการ</th>
              <th className="py-1.5 pr-2 text-right font-medium">สุทธิ</th>
              <th className="py-1.5 pr-2 text-right font-medium">หัก</th>
              <th className="py-1.5 pr-2 text-right font-medium">%</th>
              <th className="py-1.5 text-right font-medium">DF</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-ink-100">
            {p.lines?.map((l) => (
              <tr key={l.itemId} className="break-inside-avoid">
                <td className="py-1.5 pr-2 whitespace-nowrap">{thaiDate(l.date, { day: "numeric", month: "short" })}</td>
                <td className="py-1.5 pr-2">
                  {l.name}
                  <span className="block text-xs text-ink-500">
                    <span className="font-mono">{l.receiptNo}</span> · {l.patientName}
                  </span>
                </td>
                <td className="py-1.5 pr-2 text-right font-mono">{baht(l.net)}</td>
                <td className="py-1.5 pr-2 text-right font-mono text-ink-500">{l.materialCost + l.labCost ? `−${baht(l.materialCost + l.labCost)}` : "—"}</td>
                <td className="py-1.5 pr-2 text-right font-mono">{l.percent}</td>
                <td className="py-1.5 text-right font-mono">{baht(l.df)}</td>
              </tr>
            ))}
            {topUpDays.map((d) => (
              <tr key={d.date}>
                <td className="py-1.5 pr-2 whitespace-nowrap">{thaiDate(d.date, { day: "numeric", month: "short" })}</td>
                <td className="py-1.5 pr-2" colSpan={4}>
                  ประกันรายได้ขั้นต่ำ (จ่ายเพิ่ม)
                </td>
                <td className="py-1.5 text-right font-mono">{baht(d.topUp)}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <dl className="mt-4 ml-auto grid max-w-xs grid-cols-[1fr_auto] gap-x-6 gap-y-1 border-t border-ink-300 pt-3">
          <dt className="text-ink-600">รายได้จากเคส</dt>
          <dd className="text-right font-mono">{baht(p.revenue)}</dd>
          <dt className="text-ink-600">หักค่าวัสดุ + ค่าแล็บ</dt>
          <dd className="text-right font-mono">{deduct ? `−${baht(deduct)}` : "0.00"}</dd>
          <dt className="text-ink-600">DF ตาม %</dt>
          <dd className="text-right font-mono">{baht(p.df)}</dd>
          <dt className="text-ink-600">ประกันขั้นต่ำ (จ่ายเพิ่ม)</dt>
          <dd className="text-right font-mono">{baht(p.topUp)}</dd>
          {p.wht?.amount ? (
            <>
              <dt className="font-medium">รวมค่ามือหมอ</dt>
              <dd className="text-right font-mono">{baht(p.total)}</dd>
              <dt className="text-ink-600">
                หักภาษี ณ ที่จ่าย {p.wht.rate / 100}% ({WHT_FORM[p.wht.form]})
              </dt>
              <dd className="text-right font-mono">−{baht(p.wht.amount)}</dd>
              <dt className="font-semibold">จ่ายสุทธิ</dt>
              <dd className="text-right font-mono text-base font-semibold">฿{baht(p.total - p.wht.amount)}</dd>
            </>
          ) : (
            <>
              <dt className="font-semibold">รวมจ่าย</dt>
              <dd className="text-right font-mono text-base font-semibold">฿{baht(p.total)}</dd>
            </>
          )}
        </dl>

        <section className="mt-6 border-t border-ink-200 pt-4 text-ink-700">
          {p.status === "paid" ? (
            <p>
              จ่ายแล้วเมื่อ {thaiDate(p.paidAt!)} · {DF_PAY_METHOD[p.payMethod!]}
              {p.payRef ? ` · อ้างอิง ${p.payRef}` : ""}
              {p.note ? ` · ${p.note}` : ""}
              {p.paidTo && (
                <span className="block text-ink-600">
                  โอนเข้า{" "}
                  {p.paidTo.accountNo
                    ? `${p.paidTo.bank} ${formatAccountNo(p.paidTo.accountNo)} (${p.paidTo.accountName})`
                    : p.paidTo.promptpay && `พร้อมเพย์ ${formatPromptPay(p.paidTo.promptpay)}`}
                </span>
              )}
            </p>
          ) : (
            <p className="text-ink-500">ยังไม่ได้บันทึกจ่าย</p>
          )}
          <div className="mt-12 grid grid-cols-2 gap-10 text-center text-xs text-ink-500">
            <div className="border-t border-ink-300 pt-1">ผู้จ่าย ({p.paidByName ?? "เจ้าของคลินิก"})</div>
            <div className="border-t border-ink-300 pt-1">ผู้รับเงิน ({p.name})</div>
          </div>
        </section>
      </article>
    </div>
  );
}
